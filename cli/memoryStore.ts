import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';

export interface IActionMemoryEntry {
    id: string;
    capturedFromInput: string;
    toolName: string;
    args: any;
    outcome: string;
    timestamp: string;
}

export interface ILearnedSkill {
    id: string;
    name: string;
    description: string;
    steps: Array<{ tool: string; args: any }>;
    createdAt: string;
}

export interface ILearnedRule {
    id: string;
    rule: string;
    category: string;
    createdAt: string;
}

export interface IFavoritePlaylist {
    id: string;
    name: string;
    genre: string;
    savedAt: string;
}

export interface ISuggestedSong {
    title: string;
    artist?: string | undefined;
    uri?: string | undefined;
    addedAt: string;
}

export interface IUserProfile {
    name?: string | undefined;
    preferences?: Record<string, any> | undefined;
    favorite_playlists?: IFavoritePlaylist[] | undefined;
    suggested_songs?: ISuggestedSong[] | undefined;
    notes?: string[] | undefined;
    updatedAt?: string | undefined;
}

const BASE_DIR = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
export const ACTION_MEMORY_FILE = path.join(BASE_DIR, 'jarvis_action_memory.json');
export const SKILLS_FILE = path.join(BASE_DIR, 'jarvis_skills.json');
export const RULES_FILE = path.join(BASE_DIR, 'jarvis_rules.json');
export const USER_PROFILE_FILE = path.join(BASE_DIR, 'jarvis_user_profile.json');

/** Tolerant JSON parser that handles control characters and markdown fences. */
export function safeJsonParse(rawText: string): any {
    try {
        return JSON.parse(rawText);
    } catch {}

    const sanitized = rawText.replace(/[\u0000-\u001F\u007F-\u009F]/g, (match) => {
        switch (match) {
            case '\n': return '\\n';
            case '\r': return '\\r';
            case '\t': return '\\t';
            case '\b': return '\\b';
            case '\f': return '\\f';
            default: {
                const code = match.charCodeAt(0).toString(16).padStart(4, '0');
                return `\\u${code}`;
            }
        }
    });

    try {
        return JSON.parse(sanitized);
    } catch {}

    const jsonMatch = sanitized.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (jsonMatch) {
        try {
            return JSON.parse(jsonMatch[0]);
        } catch {}
    }

    return null;
}

export function loadActionMemories(): IActionMemoryEntry[] {
    try {
        if (!fs.existsSync(ACTION_MEMORY_FILE)) return [];
        const data = fs.readFileSync(ACTION_MEMORY_FILE, 'utf8');
        const parsed = safeJsonParse(data);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function saveActionMemories(memories: IActionMemoryEntry[]): void {
    fs.writeFileSync(ACTION_MEMORY_FILE, JSON.stringify(memories, null, 2), 'utf8');
}

export function loadSkills(): ILearnedSkill[] {
    try {
        if (!fs.existsSync(SKILLS_FILE)) return [];
        const data = fs.readFileSync(SKILLS_FILE, 'utf8');
        const parsed = safeJsonParse(data);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function saveSkills(skills: ILearnedSkill[]): void {
    fs.writeFileSync(SKILLS_FILE, JSON.stringify(skills, null, 2), 'utf8');
}

export function loadRules(): ILearnedRule[] {
    try {
        if (!fs.existsSync(RULES_FILE)) return [];
        const data = fs.readFileSync(RULES_FILE, 'utf8');
        const parsed = safeJsonParse(data);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function saveRules(rules: ILearnedRule[]): void {
    fs.writeFileSync(RULES_FILE, JSON.stringify(rules, null, 2), 'utf8');
}

export function loadUserProfile(): IUserProfile {
    try {
        if (!fs.existsSync(USER_PROFILE_FILE)) return {};
        const data = fs.readFileSync(USER_PROFILE_FILE, 'utf8');
        return safeJsonParse(data) || {};
    } catch {
        return {};
    }
}

export function saveUserProfile(profile: IUserProfile): void {
    fs.writeFileSync(USER_PROFILE_FILE, JSON.stringify(profile, null, 2), 'utf8');
}

export function parseSongSuggestions(raw: string): string[] {
    return raw
        .split(/[,;\n]+|\s+\band\b\s+/i)
        .map(s => s.replace(/^["'\-\d.\s]+|["'\s]+$/g, '').trim())
        .filter(s => s.length > 1);
}

export function addSuggestedSongsToProfile(
    entries: Array<{ title: string; artist?: string | undefined; uri?: string | undefined }>
): number {
    if (entries.length === 0) return 0;
    const profile = loadUserProfile();
    if (!profile.suggested_songs) profile.suggested_songs = [];
    let added = 0;
    for (const item of entries) {
        const cleanTitle = item.title.trim();
        if (!cleanTitle) continue;
        const exists = profile.suggested_songs.some(s =>
            (item.uri && s.uri === item.uri) ||
            s.title.toLowerCase() === cleanTitle.toLowerCase()
        );
        if (!exists) {
            profile.suggested_songs.push({
                title: cleanTitle,
                ...(item.artist ? { artist: item.artist } : {}),
                ...(item.uri ? { uri: item.uri } : {}),
                addedAt: new Date().toISOString()
            });
            added++;
        }
    }
    if (added > 0) {
        profile.updatedAt = new Date().toISOString();
        saveUserProfile(profile);
    }
    return added;
}

/** Extract implicit user facts (name, current project, stated preferences) into profile/memory. */
export function extractImplicitLearnings(userInput: string, actionMemories: IActionMemoryEntry[]): void {
    const text = userInput.trim();
    if (text.length < 5 || text.length > 300) return;

    // 1. User Name detection ("my name is X", "call me X", "I'm X")
    const nameMatch = text.match(/\b(?:my name is|call me|i am|i'm)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/i);
    if (nameMatch && !/^(?:sorry|busy|here|there|ready|trying|wondering|asking|looking|watching|coding|working|fine|good|okay)$/i.test(nameMatch[1])) {
        const profile = loadUserProfile();
        if (profile.name !== nameMatch[1]) {
            profile.name = nameMatch[1];
            profile.updatedAt = new Date().toISOString();
            saveUserProfile(profile);
            console.log(chalk.magenta(`[Implicit Learning]: Captured user name: "${nameMatch[1]}"`));
        }
    }

    // 2. Project / Work context detection ("I'm working on X", "my project is X", "building a X")
    const projectMatch = text.match(/\b(?:working on|building|developing|creating|my project is)\s+(?:a|an|the)?\s*([a-zA-Z0-9_\- ]{4,60})/i);
    if (projectMatch) {
        const projectFact = `Working on ${projectMatch[1].trim()}`;
        if (!actionMemories.some(m => m.outcome.toLowerCase() === projectFact.toLowerCase())) {
            const entry: IActionMemoryEntry = {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                capturedFromInput: text,
                toolName: 'implicit_learning',
                args: { topic: 'project', fact: projectFact },
                outcome: projectFact,
                timestamp: new Date().toISOString()
            };
            actionMemories.push(entry);
            saveActionMemories(actionMemories);
            console.log(chalk.magenta(`[Implicit Learning]: Captured project fact: "${projectFact}"`));
        }
    }

    // 3. Preferences detection ("I prefer X", "I always use X", "my favorite X is Y")
    const prefMatch = text.match(/\b(?:i prefer|i always use|my favorite\s+\w+\s+is)\s+([a-zA-Z0-9_\- ]{3,60})/i);
    if (prefMatch && !/\b(?:playing|on screen|open|closed|paused|muted|typing)\b/i.test(prefMatch[0])) {
        const prefFact = prefMatch[0].trim();
        if (!actionMemories.some(m => m.outcome.toLowerCase() === prefFact.toLowerCase())) {
            const entry: IActionMemoryEntry = {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                capturedFromInput: text,
                toolName: 'implicit_learning',
                args: { topic: 'preference', fact: prefFact },
                outcome: prefFact,
                timestamp: new Date().toISOString()
            };
            actionMemories.push(entry);
            saveActionMemories(actionMemories);
            console.log(chalk.magenta(`[Implicit Learning]: Captured preference: "${prefFact}"`));
        }
    }
}

export function isToolResultSuccessful(result: string): boolean {
    if (!result) return false;
    const normalized = result.toLowerCase();
    return !normalized.startsWith('❌') && !normalized.includes('error') && !normalized.includes('failed');
}

export function shouldRememberLastActionRequest(userInput: string): boolean {
    const input = userInput.toLowerCase().trim();
    return /\b(remember|rememeber)\b/.test(input) && (
        input.includes('what you did') ||
        input.includes('what worked') ||
        input.includes('save that action') ||
        input.includes('save that')
    );
}

export function shouldRecallActionMemoryRequest(userInput: string): boolean {
    const input = userInput.toLowerCase().trim();
    return (
        input.includes('what did you remember') ||
        input.includes('show remembered actions') ||
        input.includes('show action memory') ||
        input.includes('remembered actions')
    );
}

export function shouldReplayRememberedActionRequest(userInput: string): boolean {
    const input = userInput.toLowerCase().trim();
    return (
        input.includes('do that again') ||
        input.includes('use what worked') ||
        input.includes('repeat that action') ||
        input.includes('run that again')
    );
}

export function shouldRecallConversationRequest(userInput: string): boolean {
    const input = userInput.toLowerCase().trim();
    return (
        input.includes('remember what we were talking about') ||
        input.includes('what were we talking about') ||
        input.includes('what were we discussing') ||
        input.includes('what were we just talking about')
    );
}

export function shouldRememberPlaylistRequest(userInput: string): boolean {
    const input = userInput.toLowerCase().trim();
    return /\b(?:remember|save|like)\b/.test(input) && (
        input.includes('this playlist') ||
        input.includes('current playlist') ||
        input.includes('playlist for next time') ||
        input.includes('save playlist') ||
        input.includes('remember playlist') ||
        input.includes('like this playlist')
    );
}

export function shouldSaveCurrentSongRequest(userInput: string): boolean {
    const input = userInput.toLowerCase().trim();
    return /\b(?:remember|save|add|suggest|like)\b/.test(input) &&
        /\b(?:this song|current song|this track|current track)\b/.test(input);
}

export function extractInlineSuggestedSongs(userInput: string): string[] | null {
    const trimmed = userInput.trim();
    const patterns = [
        /^(?:please\s+)?(?:remember|save|add|suggest)\s+(?:these\s+)?(?:songs?|tracks?)(?:\s+to\s+(?:my\s+)?suggested(?:\s+songs?)?)?\s*[:\-]?\s+(.+)$/i,
        /^(?:please\s+)?add\s+(.+?)\s+to\s+(?:my\s+)?suggested\s+songs?[.!?]*$/i,
        /^(?:my\s+)?suggested\s+songs?\s+(?:are|is)\s*[:\-]?\s+(.+)$/i,
        /^i\s+suggest(?:\s+playing)?\s*[:\-]?\s+(.+)$/i
    ];
    for (const pattern of patterns) {
        const match = trimmed.match(pattern);
        if (match && match[1]) {
            const cleaned = match[1].replace(/[.!?]+$/, '').trim();
            if (!/^(?:this|that|the|it|some|random)\b/i.test(cleaned)) {
                const list = parseSongSuggestions(cleaned);
                if (list.length > 0) return list;
            }
        }
    }
    return null;
}

export function shouldShowSuggestedSongsRequest(userInput: string): boolean {
    const input = userInput.toLowerCase().trim();
    return /\b(?:show|list|what(?:'s| are)|view)\b/.test(input) &&
        /\b(?:suggested\s+songs?|songs?\s+i\s+suggested)\b/.test(input);
}

export function shouldClearSuggestedSongsRequest(userInput: string): boolean {
    const input = userInput.toLowerCase().trim();
    return /\b(?:clear|reset|delete|remove all)\b/.test(input) &&
        /\b(?:suggested\s+songs?|songs?\s+i\s+suggested)\b/.test(input);
}

export interface IMemoryStoreState {
    actionMemories: IActionMemoryEntry[];
    setActionMemories: (memories: IActionMemoryEntry[]) => void;
    getLastSuccessfulAction: () => IActionMemoryEntry | null;
    setLastSuccessfulAction: (entry: IActionMemoryEntry | null) => void;
}

export async function executeRememberFact(args: any, state: IMemoryStoreState): Promise<string> {
    let topic = String(args?.topic || 'general').trim();
    let fact = String(args?.fact || '').trim();
    const lastAction = state.getLastSuccessfulAction();

    if (!fact && lastAction) {
        topic = lastAction.toolName || topic;
        fact = `Executed ${lastAction.toolName} with arguments ${JSON.stringify(lastAction.args)}: ${lastAction.outcome}`;
    }

    if (!fact) {
        return 'Could not save memory because fact was empty, Sir.';
    }

    const entry: IActionMemoryEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        capturedFromInput: `remember_fact:${topic}`,
        toolName: 'remember_fact',
        args: { topic, fact },
        outcome: fact,
        timestamp: new Date().toISOString()
    };

    const next = [...state.actionMemories, entry];
    const trimmed = next.length > 100 ? next.slice(-100) : next;
    state.setActionMemories(trimmed);
    saveActionMemories(trimmed);
    state.setLastSuccessfulAction(entry);

    return `Saved memory for '${topic}', Sir. I'll remember: "${fact}".`;
}

export async function executeRecallFact(args: any, actionMemories: IActionMemoryEntry[]): Promise<string> {
    const rawTopic = String(args?.topic || '').toLowerCase().trim();
    const isGeneral = !rawTopic || ['all', 'actions', 'action', 'recent', 'memory', 'memories', 'everything', 'general'].includes(rawTopic);

    let matches = actionMemories;
    if (!isGeneral) {
        matches = actionMemories.filter(entry => {
            const entryTopic = String(entry.args?.topic || '').toLowerCase();
            const factText = String(entry.args?.fact || entry.outcome || '').toLowerCase();
            const tool = String(entry.toolName || '').toLowerCase();
            const input = String(entry.capturedFromInput || '').toLowerCase();
            return entryTopic.includes(rawTopic) || factText.includes(rawTopic) || tool.includes(rawTopic) || input.includes(rawTopic);
        });
    }

    const recent = matches.slice(-5).reverse();
    if (recent.length === 0) {
        return isGeneral
            ? 'No remembered actions or facts are saved in memory yet, Sir.'
            : `I do not have any saved memory regarding '${rawTopic}', Sir.`;
    }

    let response = isGeneral
        ? 'Here are the recent remembered actions and facts, Sir:\n\n'
        : `Memory recall for '${rawTopic}', Sir:\n\n`;

    recent.forEach((entry, index) => {
        const fact = String(entry.args?.fact || entry.outcome || entry.capturedFromInput || entry.toolName).trim();
        const dateStr = new Date(entry.timestamp).toLocaleString();
        response += `${index + 1}. [${entry.toolName}] ${fact} (${dateStr})\n`;
    });
    return response;
}

export async function executeLearnSkill(args: any): Promise<string> {
    const name = String(args?.name || '').toLowerCase().trim().replace(/[^a-z0-9_-]/g, '_');
    const description = String(args?.description || '').trim();
    const rawSteps = args?.steps;

    if (!name) return 'Error: Skill name cannot be empty.';
    if (!description) return 'Error: Skill description cannot be empty.';
    if (!Array.isArray(rawSteps) || rawSteps.length === 0) return 'Error: Steps list cannot be empty.';

    const steps = rawSteps.map((s: any) => {
        if (typeof s === 'string') return { tool: 'run_command', args: { command: s } };
        return { tool: s.tool || 'run_command', args: s.args || {} };
    });

    const skills = loadSkills();
    const existingIndex = skills.findIndex(s => s.name === name);
    const newSkill: ILearnedSkill = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        description,
        steps,
        createdAt: new Date().toISOString()
    };

    if (existingIndex >= 0) {
        skills[existingIndex] = newSkill;
    } else {
        skills.push(newSkill);
    }
    saveSkills(skills);

    return `Learned skill '${name}' with ${steps.length} step(s), Sir. You can invoke it anytime by saying "run skill ${name}".`;
}

export async function executeLearnRule(args: any): Promise<string> {
    const rule = String(args?.rule || '').trim();
    const category = String(args?.category || 'general').toLowerCase().trim();

    if (!rule) return 'Error: Rule text cannot be empty.';

    const rules = loadRules();
    const newRule: ILearnedRule = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        rule,
        category,
        createdAt: new Date().toISOString()
    };

    rules.push(newRule);
    saveRules(rules);

    return `Understood, Sir. I have recorded this permanent rule [${category.toUpperCase()}]: "${rule}".`;
}

export async function executeForgetMemory(
    args: any,
    state: Pick<IMemoryStoreState, 'actionMemories' | 'setActionMemories'>
): Promise<string> {
    const target = String(args?.target || '').toLowerCase().trim();
    if (!target) return 'Error: Target to forget cannot be empty.';

    let removedCount = 0;

    const filteredMemories = state.actionMemories.filter(m => {
        const match = m.id === target || m.outcome.toLowerCase().includes(target) || String(m.args?.topic || '').toLowerCase().includes(target);
        if (match) removedCount++;
        return !match;
    });
    state.setActionMemories(filteredMemories);
    saveActionMemories(filteredMemories);

    const rules = loadRules().filter(r => {
        const match = r.id === target || r.rule.toLowerCase().includes(target);
        if (match) removedCount++;
        return !match;
    });
    saveRules(rules);

    const skills = loadSkills().filter(s => {
        const match = s.id === target || s.name.toLowerCase().includes(target);
        if (match) removedCount++;
        return !match;
    });
    saveSkills(skills);

    if (removedCount > 0) {
        return `Removed ${removedCount} matching memory item(s) from my memory store, Sir.`;
    }
    return `I couldn't find any saved fact, rule, or skill matching "${target}", Sir.`;
}
