import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';
import * as cheerio from 'cheerio';

const BASE_DIR = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
const AUDIT_LOG_FILE = path.join(BASE_DIR, 'jarvis_audit_log.json');
const MAX_AUDIT_ENTRIES = 200;

export interface IAuditLogEntry {
    id: string;
    timestamp: string;
    toolName: string;
    args: any;
    outcomePreview: string;
    durationMs: number;
    success: boolean;
    replayInput?: string | undefined;
}

export function loadAuditLog(): IAuditLogEntry[] {
    try {
        if (!fs.existsSync(AUDIT_LOG_FILE)) return [];
        const parsed = JSON.parse(fs.readFileSync(AUDIT_LOG_FILE, 'utf8'));
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function recordAuditEntry(entry: Omit<IAuditLogEntry, 'id' | 'timestamp'>): IAuditLogEntry {
    const list = loadAuditLog();
    const item: IAuditLogEntry = {
        id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        ...entry,
        outcomePreview: String(entry.outcomePreview || '').slice(0, 260)
    };
    list.unshift(item);
    if (list.length > MAX_AUDIT_ENTRIES) list.length = MAX_AUDIT_ENTRIES;
    try {
        fs.writeFileSync(AUDIT_LOG_FILE, JSON.stringify(list, null, 2), 'utf8');
    } catch {}
    return item;
}

export function clearAuditLog(): void {
    try {
        if (fs.existsSync(AUDIT_LOG_FILE)) fs.unlinkSync(AUDIT_LOG_FILE);
    } catch {}
}

// --- Persona / Mode Presets ---
export interface IPersonaPreset {
    id: string;
    label: string;
    instruction: string;
}

export const PERSONA_PRESETS: Record<string, IPersonaPreset> = {
    jarvis_formal: {
        id: 'jarvis_formal',
        label: 'JARVIS Formal',
        instruction: 'Speak as classic JARVIS — composed, crisp, polite ("Sir"), and action-first.'
    },
    concise_operator: {
        id: 'concise_operator',
        label: 'Concise Operator',
        instruction: 'Ultra-terse operator mode: answer in 1 short sentence or tight bullet points with zero fluff.'
    },
    coding_pair: {
        id: 'coding_pair',
        label: 'Coding Pair',
        instruction: 'Senior software engineering pair programmer: prioritize exact file paths, symbols, diffs, root causes, and tests.'
    },
    tutor: {
        id: 'tutor',
        label: 'Patient Tutor',
        instruction: 'Clear, encouraging technical tutor: explain step-by-step with intuitive analogies and concrete examples.'
    }
};

export function listPersonas(): IPersonaPreset[] {
    return Object.values(PERSONA_PRESETS);
}

export function resolvePersonaId(input: string): string | null {
    const clean = input.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (PERSONA_PRESETS[clean]) return clean;
    const hit = Object.values(PERSONA_PRESETS).find(p =>
        p.id.includes(clean) || p.label.toLowerCase().replace(/\s+/g, '_').includes(clean)
    );
    return hit ? hit.id : null;
}

export function getPersonaPromptAddon(personaId?: string): string {
    const key = (personaId && PERSONA_PRESETS[personaId]) ? personaId : 'jarvis_formal';
    const preset = PERSONA_PRESETS[key];
    return `\n\n### 🎭 ACTIVE PERSONA (${preset.label}):\n${preset.instruction}`;
}

// --- RSS / Atom Feed Digest ---
export interface IRssFeedItem {
    feedTitle: string;
    title: string;
    link: string;
    pubDate?: string | undefined;
}

export function parseRssOrAtomXml(xml: string, fallbackFeedTitle = 'Feed', limit = 4): IRssFeedItem[] {
    const $ = cheerio.load(xml, { xmlMode: true });
    const items: IRssFeedItem[] = [];
    const rssTitle = $('channel > title').first().text().trim() || $('feed > title').first().text().trim() || fallbackFeedTitle;

    const rssNodes = $('item');
    if (rssNodes.length > 0) {
        rssNodes.slice(0, limit).each((_i, el) => {
            const title = $(el).find('title').first().text().trim();
            const link = $(el).find('link').first().text().trim();
            const pubDate = $(el).find('pubDate').first().text().trim() || undefined;
            if (title) items.push({ feedTitle: rssTitle, title, link, pubDate });
        });
        return items;
    }

    $('entry').slice(0, limit).each((_i, el) => {
        const title = $(el).find('title').first().text().trim();
        const link = $(el).find('link').first().attr('href') || $(el).find('link').first().text().trim() || '';
        const pubDate = $(el).find('updated, published').first().text().trim() || undefined;
        if (title) items.push({ feedTitle: rssTitle, title, link, pubDate });
    });
    return items;
}

export async function fetchRssDigest(feedUrls: string[], maxPerFeed = 4): Promise<{ items: IRssFeedItem[]; text: string }> {
    const urls = feedUrls.map(u => u.trim()).filter(u => /^https?:\/\//i.test(u));
    if (urls.length === 0) {
        return { items: [], text: 'No RSS/Atom feeds configured in Settings yet, Sir.' };
    }

    const allItems: IRssFeedItem[] = [];
    for (const url of urls.slice(0, 6)) {
        try {
            const res = await axios.get(url, { timeout: 6000, responseType: 'text' });
            if (typeof res.data === 'string') {
                allItems.push(...parseRssOrAtomXml(res.data, url, maxPerFeed));
            }
        } catch {}
    }

    if (allItems.length === 0) {
        return { items: [], text: 'Could not fetch any items from your configured RSS feeds right now, Sir.' };
    }

    const grouped: Record<string, IRssFeedItem[]> = {};
    for (const it of allItems) {
        if (!grouped[it.feedTitle]) grouped[it.feedTitle] = [];
        grouped[it.feedTitle].push(it);
    }

    const text = `News & RSS Digest (${allItems.length} headlines):\n` + Object.entries(grouped).map(([feed, list]) =>
        `\n${feed}:\n` + list.map((x, i) => `  ${i + 1}. ${x.title}${x.link ? ` (${x.link})` : ''}`).join('\n')
    ).join('\n');

    return { items: allItems, text };
}
