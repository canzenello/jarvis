import { IDraftEmailPayload } from './emailAutomation';
import { PowerAction } from './systemAndFiles';

export interface IPendingConfirmation {
    id: string;
    kind: 'email' | 'command' | 'power' | 'process';
    summary: string;
    draft?: IDraftEmailPayload | undefined;
    command?: string | undefined;
    cwd?: string | undefined;
    powerAction?: PowerAction | undefined;
    processTarget?: string | number | undefined;
    createdAt: number;
}

export type NewPendingConfirmation = Omit<IPendingConfirmation, 'id' | 'createdAt'> & {
    createdAt?: number | undefined;
};

export const DEFAULT_CONFIRMATION_TTL_MS = 5 * 60 * 1000;
export const MAX_PENDING_CONFIRMATIONS = 20;
export const EMPTY_MODEL_FALLBACK_REPLY = "I didn't get a complete response from the model, Sir — please try again.";

/**
 * FIFO/LIFO ID-keyed queue for pending destructive or external actions so
 * concurrent or back-to-back confirmations never silently overwrite each other.
 */
export class PendingConfirmationQueue {
    private readonly items = new Map<string, IPendingConfirmation>();
    private seq = 0;

    constructor(
        private readonly ttlMs: number = DEFAULT_CONFIRMATION_TTL_MS,
        private readonly maxItems: number = MAX_PENDING_CONFIRMATIONS
    ) {}

    prune(now = Date.now()): void {
        for (const [id, item] of this.items.entries()) {
            if (now - item.createdAt > this.ttlMs) {
                this.items.delete(id);
            }
        }
    }

    stage(input: NewPendingConfirmation, now = Date.now()): IPendingConfirmation {
        this.prune(now);
        this.seq += 1;
        const id = `conf_${now}_${this.seq}_${Math.random().toString(36).slice(2, 6)}`;
        const entry: IPendingConfirmation = {
            ...input,
            id,
            createdAt: input.createdAt ?? now
        };
        this.items.set(id, entry);
        while (this.items.size > this.maxItems) {
            const oldestKey = this.items.keys().next().value;
            if (!oldestKey) break;
            this.items.delete(oldestKey);
        }
        return entry;
    }

    getById(id: string, now = Date.now()): IPendingConfirmation | null {
        this.prune(now);
        return this.items.get(id) ?? null;
    }

    getLatest(now = Date.now()): IPendingConfirmation | null {
        this.prune(now);
        let latest: IPendingConfirmation | null = null;
        for (const item of this.items.values()) {
            latest = item;
        }
        return latest;
    }

    /**
     * When `id` is provided, consumes strictly that confirmation (returning null if
     * missing/expired so an old UI card can never approve a newer unrelated action).
     * When `id` is omitted, consumes the most recently staged confirmation.
     */
    consume(id?: string, now = Date.now()): IPendingConfirmation | null {
        this.prune(now);
        if (id && id.trim()) {
            const key = id.trim();
            const found = this.items.get(key) ?? null;
            if (found) this.items.delete(key);
            return found;
        }
        const latest = this.getLatest(now);
        if (!latest) return null;
        this.items.delete(latest.id);
        return latest;
    }

    removeMatchingEmail(to: string, subject?: string, now = Date.now()): void {
        this.prune(now);
        const normTo = to.trim().toLowerCase();
        const normSubj = subject?.trim().toLowerCase();
        for (const [id, item] of this.items.entries()) {
            if (item.kind !== 'email' || !item.draft) continue;
            if (item.draft.to.trim().toLowerCase() !== normTo) continue;
            if (normSubj && item.draft.subject.trim().toLowerCase() !== normSubj) continue;
            this.items.delete(id);
        }
    }

    list(now = Date.now()): IPendingConfirmation[] {
        this.prune(now);
        return Array.from(this.items.values());
    }

    count(now = Date.now()): number {
        this.prune(now);
        return this.items.size;
    }

    hasPending(now = Date.now()): boolean {
        return this.count(now) > 0;
    }

    clear(): void {
        this.items.clear();
    }
}

export function stripPrivateThought(content: string): string {
    return content
        .replace(/<THINKING>[\s\S]*?<\/THINKING>/gi, '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        // Gemma 4 special tokens: <|tool_call>, <tool_call|>, <|"|>, etc.
        .replace(/<\|"\|>/g, '"')
        .replace(/<\|'\|>/g, "'")
        .replace(/<\|?tool_call\|?>[\s\S]*?<\/?\|?tool_call\|?>/gi, '')
        .replace(/<TOOL_CALL>[\s\S]*?<\/TOOL_CALL>/gi, '')
        .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '')
        .replace(/call:[a-zA-Z0-9_]+\s*\{[\s\S]*?\}/gi, '')
        .replace(/<function\s*=\s*[\w-]+>[\s\S]*?<\/function>/gi, '')
        // Remove stray Gemma special tokens like <|tool_call|>, <|end_of_turn|> etc.
        .replace(/<\|[a-zA-Z0-9_|]+\|?>/g, '')
        .trim();
}

export function hasUsableAssistantText(message: any): boolean {
    if (typeof message?.content !== 'string') return false;
    return stripPrivateThought(message.content).trim().length > 0;
}

export function isRunawayReasoning(finishReason: any, message: any): boolean {
    const hasToolCalls = Array.isArray(message?.tool_calls) && message.tool_calls.length > 0;
    return finishReason === 'length' && !hasToolCalls && !hasUsableAssistantText(message);
}

export function isEmptyModelResponse(message: any): boolean {
    const hasToolCalls = Array.isArray(message?.tool_calls) && message.tool_calls.length > 0;
    return !hasToolCalls && !hasUsableAssistantText(message);
}

/**
 * Always surface non-empty tool output instead of masking short results behind
 * a generic "Executed <tool> successfully, Sir." message.
 */
export function resolveSynthesisFallbackText(
    displayContent: string,
    executedOutputs: Array<{ name: string; result: string }>
): string {
    const trimmedDisplay = displayContent.trim();
    if (trimmedDisplay) return trimmedDisplay;

    const combinedResult = executedOutputs
        .map(o => (typeof o.result === 'string' ? o.result.trim() : ''))
        .filter(Boolean)
        .join('\n\n');

    if (combinedResult) return combinedResult;

    const names = executedOutputs.map(o => o.name).filter(Boolean).join(', ');
    return names ? `Executed ${names} successfully, Sir.` : 'Operational, Sir.';
}

const ACTION_INTENT_PATTERN = /\b(play|pause|resume|skip|next|previous|open|launch|start|close|kill|stop|mute|unmute|set|change|switch|send|draft|reply|check|read|triage|search|find|lookup|look up|list|show|add|create|delete|remove|cancel|remind|schedule|run|execute|capture|screenshot|click|type|scroll|focus|turn on|turn off)\b/i;

export function isLikelyActionRequest(userInput: string, activeGroupsCount: number): boolean {
    if (activeGroupsCount > 0) return true;
    return ACTION_INTENT_PATTERN.test(userInput);
}

const EXCLUDED_APP_FOLLOWUP_KEYS = new Set([
    'chrome', 'firefox', 'edge', 'browser', 'spotify', 'cmd', 'powershell', 'cal'
]);

/**
 * Extracts a target desktop app name mentioned in an instruction or a clarifying
 * assistant prompt (e.g. "can you navigate stremio for me" or "what would you
 * like me to open in Stremio?") so short follow-ups like "home alone" route to
 * UI automation inside that app instead of falling back to web_search.
 */
export function detectTargetDesktopApp(text: string, knownAppKeys: string[]): string | null {
    const lower = String(text || '').toLowerCase();
    if (!lower.trim()) return null;

    const candidates = Array.from(new Set(
        knownAppKeys
            .map(k => k.toLowerCase().trim())
            .filter(k => k.length >= 3 && !EXCLUDED_APP_FOLLOWUP_KEYS.has(k))
    )).sort((a, b) => b.length - a.length);

    for (const app of candidates) {
        const escaped = app.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}\\b`, 'i').test(lower)) {
            return /^(?:streamio|streami|stremi|stremo)$/i.test(app) ? 'stremio' : app;
        }
    }
    if (/\b(?:streami|stremi|stremo)\b/i.test(lower)) {
        return 'stremio';
    }

    const navMatch = lower.match(/\b(?:navigate|control|inside|open\s+(?:in|something\s+in))\s+([a-z0-9_-]{3,24})\b/i);
    if (navMatch && navMatch[1] && !/^(?:the|this|that|for|my|me|web|page|site|browser|tab|link)$/i.test(navMatch[1])) {
        return navMatch[1].toLowerCase();
    }
    return null;
}
