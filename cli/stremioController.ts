import * as fs from 'fs';
import * as path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import chalk from 'chalk';
import {
    IOpenWindow,
    IOcrLine,
    IUIAutomationElement,
    escapeSendKeysText,
    isLargeContainerElement
} from './uiAutomation';

const execPromise = promisify(exec);

export interface IStremioPlaybook {
    preferredProvider: string;
    preferredQuality: string;
    maxScrollAttempts: number;
}

export interface IPlaybooksStore {
    stremio: IStremioPlaybook;
}

export interface IStremioControllerDeps {
    baseDir: string;
    launchStremio: () => Promise<string>;
    getOpenWindows: () => Promise<IOpenWindow[]>;
    focusWindowAndSettle: (windowTitle?: string, processName?: string) => Promise<{ focused: boolean; title?: string }>;
    extractScreenText: () => Promise<{ text: string; lines: IOcrLine[]; screenshotPath: string; screenshotUrl: string }>;
    getUIElementTree: (processName?: string, windowTitle?: string) => Promise<IUIAutomationElement[]>;
    performMouseClick: (x: number, y: number) => Promise<void>;
    performMouseScroll: (x: number, y: number, direction: 'up' | 'down', amount: number) => Promise<void>;
}

const DEFAULT_PLAYBOOKS: IPlaybooksStore = {
    stremio: {
        preferredProvider: 'Torrentio RD',
        preferredQuality: '1080p',
        maxScrollAttempts: 16
    }
};

export function normalizeMediaTitle(text: string): string {
    return String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

export function compactMediaTitle(text: string): string {
    return String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
}

/**
 * Extracts title, optional quality (e.g. 1080p/4k/720p), and optional addon/provider
 * from natural-language Stremio play requests (including "streamio" voice typos).
 */
export function parseStremioIntent(userInput: string, allowImplicit = false): { query: string; quality?: string; provider?: string } | null {
    const raw = String(userInput || '').trim();
    const stremioPattern = /\b(?:stremio|streamio|streami|stremi|stremo)\b/i;
    const hasExplicitStremio = stremioPattern.test(raw);
    const hasQualityOrProvider = /\b(?:4k|2160p|1080p|720p|480p|torrentio(?:\s*rd)?|debridsearch|mediafusion|comet|knightcrawler|jackettio)\b/i.test(raw);
    const hasPlayAction = /\b(?:play|watch|stream|open|search|find|put on|load)\b/i.test(raw);
    const hasStrongWatchAction = /\b(?:play|watch|stream|put on)\b/i.test(raw);
    const hasOtherMediaTarget = /\b(?:spotify|youtube|song|songs|music|playlist|playlists|album|track|tracks|video|videos)\b/i.test(raw);

    if (!hasPlayAction) return null;
    if (!hasExplicitStremio) {
        if (hasOtherMediaTarget) return null;
        if (!allowImplicit && !(hasQualityOrProvider && hasStrongWatchAction)) {
            return null;
        }
        if (allowImplicit && !hasStrongWatchAction) {
            return null;
        }
    }
    if (/^(?:can you\s+|please\s+|help me\s+)?(?:navigate|control|use|open|launch|start|close)\s+(?:stremio|streamio|streami|stremi|stremo)(?:\s+for\s+me)?[.!?]*$/i.test(raw)) {
        return null;
    }

    const qualityMatch = raw.match(/\b(4k|2160p|1080p|720p|480p)\b/i);
    const providerMatch = raw.match(/\b(torrentio\s*rd|torrentio|debridsearch|mediafusion|comet|knightcrawler|jackettio)\b/i);

    let cleaned = raw
        .replace(/\b(?:can you|could you|would you|please|hey jarvis|jarvis|for me)\b/gi, ' ')
        .replace(/\b(?:open|launch|start)\s+(?:up\s+)?(?:stremio|streamio|streami|stremi|stremo)(?:\s+and)?\b/gi, ' ')
        .replace(/\b(?:on|in|inside|with|using|via|from)\s+(?:stremio|streamio|streami|stremi|stremo)\b/gi, ' ')
        .replace(/\b(?:stremio|streamio|streami|stremi|stremo)\b/gi, ' ')
        .replace(/\b(?:play|watch|stream|put on|search(?:\s+for)?|find|look\s+for|select|pick|choose|click(?:\s+on)?)\b/gi, ' ')
        .replace(/\b(?:a|the|an|some|any|movie|show|series|film|episode|source|stream|link)\b/gi, ' ');

    if (qualityMatch) {
        cleaned = cleaned.replace(new RegExp(`\\b(?:in|at|on|for|with|using)?\\s*${qualityMatch[1]}\\b`, 'gi'), ' ');
    }
    if (providerMatch) {
        cleaned = cleaned.replace(new RegExp(`\\b(?:with|using|via|from|on)?\\s*${providerMatch[1].replace(/\s+/g, '\\s*')}`, 'gi'), ' ');
    }
    cleaned = cleaned.replace(/[?!.,]+/g, ' ').replace(/\s+/g, ' ').trim();
    cleaned = cleaned.replace(/\s+\b(?:with|using|via|from|on|in)\b$/i, '').trim();
    if (!cleaned) return null;

    return {
        query: cleaned,
        ...(qualityMatch ? { quality: qualityMatch[1].toLowerCase() === '4k' ? '4k' : qualityMatch[1].toLowerCase() } : {}),
        ...(providerMatch ? { provider: providerMatch[1].replace(/\s+/g, ' ').trim() } : {})
    };
}

function getWindowBounds(win: IOpenWindow | null): { left: number; top: number; width: number; height: number } {
    if (win && win.x !== null && win.y !== null && win.w !== null && win.h !== null) {
        return { left: win.x, top: win.y, width: win.w, height: win.h };
    }
    return { left: 0, top: 0, width: 2560, height: 1550 };
}

function isInsideBounds(cx: number, cy: number, bounds: { left: number; top: number; width: number; height: number }): boolean {
    return cx >= bounds.left && cx <= bounds.left + bounds.width && cy >= bounds.top && cy <= bounds.top + bounds.height;
}

export function pickBestMediaResultLine(
    lines: IOcrLine[],
    query: string,
    win: IOpenWindow | null
): { line: IOcrLine; x: number; y: number } | null {
    const bounds = getWindowBounds(win);
    const normQuery = normalizeMediaTitle(query);
    const compactQuery = compactMediaTitle(query);
    const queryWords = normQuery.split(/\s+/).filter(Boolean);
    if (!compactQuery) return null;

    const BOILERPLATE = /^(?:stremio|continue watching|popular|popular movie|popular series|discover|library|calendar|addons|settings|see all|install now|search or paste link|a new version of stremio is available)$/i;

    let best: IOcrLine | null = null;
    let bestScore = 0;

    for (const line of lines) {
        const cx = Math.round(line.x + line.width / 2);
        const cy = Math.round(line.y + line.height / 2);
        if (!isInsideBounds(cx, cy, bounds)) continue;
        // Skip the top search bar area and bottom update banner.
        if (cy < bounds.top + 150 || cy > bounds.top + bounds.height - 90) continue;

        const text = line.text.trim();
        if (!text || BOILERPLATE.test(text)) continue;

        const normLine = normalizeMediaTitle(text);
        const compactLine = compactMediaTitle(text);
        if (!compactLine) continue;

        let score = 0;
        if (compactLine === compactQuery) {
            score = 200;
        } else if (compactLine.includes(compactQuery)) {
            score = 130 - Math.min(40, Math.abs(compactLine.length - compactQuery.length));
        } else if (compactQuery.includes(compactLine) && compactLine.length >= 4) {
            score = 90;
        } else {
            const lineWords = normLine.split(/\s+/).filter(Boolean);
            const matched = queryWords.filter(qw => lineWords.some(lw => lw === qw || (lw.length >= 4 && (lw.includes(qw) || qw.includes(lw))))).length;
            if (matched > 0) {
                score = (matched / queryWords.length) * 80 + (matched / Math.max(1, lineWords.length)) * 20;
            }
        }

        if (score > bestScore) {
            bestScore = score;
            best = line;
        }
    }

    if (!best || bestScore < 45) return null;
    return {
        line: best,
        x: Math.round(best.x + best.width / 2),
        y: Math.round(best.y + best.height / 2)
    };
}

export function pickBestStreamCandidate(
    uiElements: IUIAutomationElement[],
    ocrLines: IOcrLine[],
    provider: string,
    quality: string,
    win: IOpenWindow | null,
    providerAlreadyFiltered = false
): { x: number; y: number; label: string } | null {
    const bounds = getWindowBounds(win);
    const minX = bounds.left + bounds.width * 0.45;
    const minY = bounds.top + 235;
    const maxY = bounds.top + bounds.height - 60;

    const qualityLower = quality.toLowerCase();
    const qualityAliases = qualityLower === '4k' || qualityLower === '2160p'
        ? ['4k', '2160p']
        : [qualityLower];

    const providerWords = normalizeMediaTitle(provider).split(/\s+/).filter(Boolean);
    const primaryProvider = providerWords[0] || '';

    const hasMismatchedHeader = (text: string): boolean => {
        const norm = text.toLowerCase().replace(/torrenti[o0]/g, 'torrentio');
        const torrentio4kHeader = /\btorrentio\s*(?:rd\s*)?(?:4k|2160p)\b/i.test(norm);
        const torrentio1080Header = /\btorrentio\s*(?:rd\s*)?1080p\b/i.test(norm);
        const torrentio720Header = /\btorrentio\s*(?:rd\s*)?(?:720p|480p)\b/i.test(norm);
        if ((qualityLower === '1080p' || qualityLower === '720p') && (torrentio4kHeader || /\b2160p\b/i.test(norm))) {
            return true;
        }
        if (qualityLower === '720p' && torrentio1080Header) {
            return true;
        }
        if ((qualityLower === '4k' || qualityLower === '2160p') && (torrentio1080Header || torrentio720Header)) {
            return true;
        }
        return false;
    };

    const scoreCandidate = (text: string): number => {
        const norm = text.toLowerCase().replace(/torrenti[o0]/g, 'torrentio');
        const hasQuality = qualityAliases.some(q => norm.includes(q));
        if (!hasQuality) return 0;

        // Reject Torrentio header quality mismatches (e.g. "[RD+] Torrentio 4k ... BDRip-HEVC 1080p"
        // when searching for 1080p, or "[RD+] Torrentio 1080p ..." when searching for 4k/2160p).
        if (hasMismatchedHeader(norm)) {
            return 0;
        }

        const hasPrimaryProvider = !primaryProvider || norm.includes(primaryProvider);
        if (!hasPrimaryProvider && !providerAlreadyFiltered) {
            return 0;
        }
        let score = hasPrimaryProvider ? 120 : 60;
        for (const pw of providerWords) {
            if (norm.includes(pw)) score += 30;
        }
        if (norm.includes('[rd+]') || norm.includes('rd+')) score += 20;
        if (norm.includes('remux') && qualityLower !== '4k') score += 5;
        return score;
    };

    const candidates: Array<{ x: number; y: number; label: string; score: number }> = [];

    // 1. Check UI Automation elements in the right-hand streams list (often contain full row text).
    for (const el of uiElements) {
        if (isLargeContainerElement(el, win ? [win] : [])) continue;
        if (el.x < minX || el.y < minY || el.y > maxY) continue;
        const sc = scoreCandidate(el.name);
        if (sc > 0) {
            candidates.push({ x: el.x, y: el.y, label: el.name, score: sc + 10 });
        }
    }

    // 2. Check individual OCR lines AND nearby multi-line OCR clusters (e.g. "Torrentio RD" + "1080p ...").
    const rightOcr = ocrLines
        .map(l => ({
            line: l,
            cx: Math.round(l.x + l.width / 2),
            cy: Math.round(l.y + l.height / 2)
        }))
        .filter(item => item.cx >= minX && item.cy >= minY && item.cy <= maxY);

    const headerLinePattern = /(?:\[rd\+?\]|\btorrenti[o0]\b|\bdebrid\s*search\b|\borion\b|\bcomet\b|\bmediafusion\b)/i;
    const findOwningCardMinY = (cy: number, cx: number): number => {
        const headersAbove = rightOcr
            .filter(other =>
                other.cy <= cy + 25 &&
                other.cy >= cy - 240 &&
                Math.abs(other.cx - cx) <= 450 &&
                headerLinePattern.test(other.line.text)
            )
            .sort((a, b) => b.cy - a.cy);
        return headersAbove.length > 0 ? headersAbove[0].cy - 10 : cy - 120;
    };

    for (const item of rightOcr) {
        // Scope each line to its owning stream card (from its nearest card header above down to item)
        // so sub-lines like "BDRip-HEVC 1080p" inside a tall multi-line "[RD+] Torrenti04k" card
        // never match on their own as a 1080p stream.
        const cardMinY = findOwningCardMinY(item.cy, item.cx);
        const cardHeaderLines = rightOcr.filter(other =>
            other.cy >= cardMinY && other.cy <= item.cy + 25 && Math.abs(other.cx - item.cx) <= 450
        );
        if (hasMismatchedHeader(cardHeaderLines.map(c => c.line.text).join(' '))) {
            continue;
        }

        const singleScore = scoreCandidate(item.line.text);
        if (singleScore > 0) {
            candidates.push({ x: item.cx, y: item.cy, label: item.line.text, score: singleScore });
        }

        const nextHeaderBelow = rightOcr
            .filter(other =>
                other.cy > item.cy + 25 &&
                other.cy <= item.cy + 140 &&
                Math.abs(other.cx - item.cx) <= 450 &&
                headerLinePattern.test(other.line.text)
            )
            .sort((a, b) => a.cy - b.cy)[0];
        const cardMaxY = nextHeaderBelow ? nextHeaderBelow.cy - 10 : item.cy + 95;

        // Cluster lines within the same stream row card.
        const cluster = rightOcr.filter(other =>
            other.cy >= cardMinY &&
            other.cy <= cardMaxY &&
            Math.abs(other.cx - item.cx) <= 450
        );
        if (cluster.length > 1) {
            const combinedText = cluster.map(c => c.line.text).join(' ');
            const clusterScore = scoreCandidate(combinedText);
            if (clusterScore > 0) {
                const qualityAnchor = cluster.find(c => qualityAliases.some(q => c.line.text.toLowerCase().includes(q))) || item;
                candidates.push({
                    x: qualityAnchor.cx,
                    y: qualityAnchor.cy,
                    label: combinedText.slice(0, 140),
                    score: clusterScore
                });
            }
        }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.score - a.score || a.y - b.y);
    const best = candidates[0];
    return { x: best.x, y: best.y, label: best.label };
}

export function createStremioController(deps: IStremioControllerDeps) {
    const playbooksPath = path.join(deps.baseDir, 'jarvis_playbooks.json');

    function loadPlaybooks(): IPlaybooksStore {
        try {
            if (!fs.existsSync(playbooksPath)) {
                return { stremio: { ...DEFAULT_PLAYBOOKS.stremio } };
            }
            const parsed = JSON.parse(fs.readFileSync(playbooksPath, 'utf8'));
            return {
                stremio: {
                    preferredProvider: String(parsed?.stremio?.preferredProvider || DEFAULT_PLAYBOOKS.stremio.preferredProvider),
                    preferredQuality: String(parsed?.stremio?.preferredQuality || DEFAULT_PLAYBOOKS.stremio.preferredQuality),
                    maxScrollAttempts: Number(parsed?.stremio?.maxScrollAttempts || DEFAULT_PLAYBOOKS.stremio.maxScrollAttempts)
                }
            };
        } catch {
            return { stremio: { ...DEFAULT_PLAYBOOKS.stremio } };
        }
    }

    function saveStremioPreferences(update: Partial<IStremioPlaybook>): IStremioPlaybook {
        const store = loadPlaybooks();
        store.stremio = {
            ...store.stremio,
            ...(update.preferredProvider ? { preferredProvider: update.preferredProvider } : {}),
            ...(update.preferredQuality ? { preferredQuality: update.preferredQuality } : {}),
            ...(typeof update.maxScrollAttempts === 'number' ? { maxScrollAttempts: update.maxScrollAttempts } : {})
        };
        fs.writeFileSync(playbooksPath, JSON.stringify(store, null, 2));
        return store.stremio;
    }

    async function findStremioWindow(): Promise<IOpenWindow | null> {
        const windows = await deps.getOpenWindows();
        return windows.find(w =>
            w.process.toLowerCase().includes('stremio') || w.title.toLowerCase().includes('stremio')
        ) || null;
    }

    function isFilterMenuOptionText(text: string): boolean {
        const t = text.trim().toLowerCase();
        if (!t || t.length > 48) return false;
        if (/\[rd\+?\]|\brd\+|4k|2160p|1080p|720p|480p|\b\d+(?:\.\d+)?\s*(?:gb|mb)\b|\.mkv|\.mp4|bluray|webdl|remux|\bhdr\b|hevc|x265|x264/i.test(t)) {
            return false;
        }
        return true;
    }

    async function findFilterChip(
        labelNeedle: string,
        win: IOpenWindow | null,
        ocrLines: IOcrLine[],
        uiElements: IUIAutomationElement[],
        minTopOffset = 120,
        maxTopOffset = 720
    ): Promise<{ x: number; y: number; text: string } | null> {
        const bounds = getWindowBounds(win);
        const minX = bounds.left + bounds.width * 0.68;
        const minY = bounds.top + minTopOffset;
        const maxY = bounds.top + maxTopOffset;
        const needle = labelNeedle.toLowerCase().replace(/torrenti[o0]/g, 'torrentio').trim();
        const normalizeOpt = (s: string) => s.trim().toLowerCase().replace(/torrenti[o0]/g, 'torrentio');

        const candidates: Array<{ x: number; y: number; text: string; exact: boolean }> = [];

        for (const line of ocrLines) {
            const cx = Math.round(line.x + line.width / 2);
            const cy = Math.round(line.y + line.height / 2);
            if (cx < minX || cy < minY || cy > maxY) continue;
            if (!isFilterMenuOptionText(line.text)) continue;
            const t = normalizeOpt(line.text);
            if (t === needle) {
                candidates.push({ x: cx, y: cy, text: line.text, exact: true });
            } else if (needle.length >= 4 && t.includes(needle)) {
                candidates.push({ x: cx, y: cy, text: line.text, exact: false });
            }
        }

        for (const el of uiElements) {
            if (isLargeContainerElement(el, win ? [win] : [])) continue;
            if (el.x < minX || el.y < minY || el.y > maxY) continue;
            if (!isFilterMenuOptionText(el.name)) continue;
            const t = normalizeOpt(el.name);
            if (t === needle) {
                candidates.push({ x: el.x, y: el.y, text: el.name, exact: true });
            } else if (needle.length >= 4 && t.includes(needle)) {
                candidates.push({ x: el.x, y: el.y, text: el.name, exact: false });
            }
        }

        if (candidates.length === 0) return null;
        candidates.sort((a, b) => Number(b.exact) - Number(a.exact) || a.y - b.y);
        return { x: candidates[0].x, y: candidates[0].y, text: candidates[0].text };
    }

    function isDropdownMenuVisible(
        win: IOpenWindow | null,
        ocrLines: IOcrLine[],
        uiElements: IUIAutomationElement[],
        minTopOffset: number,
        maxTopOffset: number
    ): boolean {
        const bounds = getWindowBounds(win);
        const minX = bounds.left + bounds.width * 0.68;
        const minY = bounds.top + minTopOffset;
        const maxY = bounds.top + maxTopOffset;
        const knownMenuLabels = /^(?:all|watchhub|debrid\s*search|orion|torrenti[o0](?:\s*rd)?|comet.*|mediafusion.*|knightcrawler.*|jackettio.*)$/i;

        for (const line of ocrLines) {
            const cx = line.x + line.width / 2;
            const cy = line.y + line.height / 2;
            if (cx >= minX && cy >= minY && cy <= maxY && isFilterMenuOptionText(line.text) && knownMenuLabels.test(line.text.trim())) {
                return true;
            }
        }
        for (const el of uiElements) {
            if (!isLargeContainerElement(el, win ? [win] : []) && el.x >= minX && el.y >= minY && el.y <= maxY && isFilterMenuOptionText(el.name) && knownMenuLabels.test(el.name.trim())) {
                return true;
            }
        }
        return false;
    }

    async function sendKeys(keys: string): Promise<void> {
        await execPromise(
            `powershell -NoProfile -WindowStyle Hidden -Command "$obj = New-Object -ComObject WScript.Shell; $obj.SendKeys('${keys.replace(/'/g, "''")}')"`,
            { windowsHide: true }
        );
    }

    async function playOnStremio(args: { query?: string; quality?: string; provider?: string }): Promise<string> {
        const query = String(args?.query || '').trim();
        if (!query) {
            return 'Tell me which movie or show you want me to play on Stremio, Sir.';
        }

        const playbook = loadPlaybooks().stremio;
        const quality = String(args?.quality || playbook.preferredQuality || '1080p').trim();
        const provider = String(args?.provider || playbook.preferredProvider || 'Torrentio RD').trim();
        const maxScrolls = Math.max(4, Math.min(20, playbook.maxScrollAttempts || 16));

        // 1. Launch / focus Stremio
        let win = await findStremioWindow();
        if (!win) {
            await deps.launchStremio();
            for (let i = 0; i < 10; i++) {
                await new Promise(r => setTimeout(r, 600));
                win = await findStremioWindow();
                if (win) break;
            }
        }
        if (!win) {
            return `I tried to launch Stremio, Sir, but couldn't detect its window.`;
        }
        await deps.focusWindowAndSettle(win.title);
        win = (await findStremioWindow()) || win;
        const bounds = getWindowBounds(win);

        // 2. Click Search bar & type query (if Stremio was left on a detail view without search bar, step back once)
        let homeOcr = await deps.extractScreenText();
        let searchBoxLine = homeOcr.lines.find(l => {
            const cy = l.y + l.height / 2;
            return cy >= bounds.top && cy <= bounds.top + 180 && /search|paste link/i.test(l.text);
        });
        if (!searchBoxLine) {
            await sendKeys('{ESC}');
            await new Promise(r => setTimeout(r, 500));
            homeOcr = await deps.extractScreenText();
            searchBoxLine = homeOcr.lines.find(l => {
                const cy = l.y + l.height / 2;
                return cy >= bounds.top && cy <= bounds.top + 180 && /search|paste link/i.test(l.text);
            });
        }
        const searchX = searchBoxLine
            ? Math.round(searchBoxLine.x + searchBoxLine.width / 2)
            : Math.round(bounds.left + bounds.width * 0.48);
        const searchY = searchBoxLine
            ? Math.round(searchBoxLine.y + searchBoxLine.height / 2)
            : Math.round(bounds.top + 82);

        console.log(chalk.cyan(`[Stremio]: Clicking search bar at (${searchX}, ${searchY}) and searching "${query}"...`));
        await deps.performMouseClick(searchX, searchY);
        await new Promise(r => setTimeout(r, 250));
        await sendKeys(`^a{DEL}${escapeSendKeysText(query)}{ENTER}`);
        await new Promise(r => setTimeout(r, 1800));

        // 3. Click the matching movie/show result
        let searchOcr = await deps.extractScreenText();
        let pickedResult = pickBestMediaResultLine(searchOcr.lines, query, win);
        if (!pickedResult) {
            await new Promise(r => setTimeout(r, 1200));
            searchOcr = await deps.extractScreenText();
            pickedResult = pickBestMediaResultLine(searchOcr.lines, query, win);
        }
        if (!pickedResult) {
            return `I searched Stremio for "${query}", Sir, but couldn't find a matching title on screen.`;
        }

        const matchedTitle = pickedResult.line.text.trim();
        console.log(chalk.cyan(`[Stremio]: Opening "${matchedTitle}" at (${pickedResult.x}, ${pickedResult.y})...`));
        await deps.performMouseClick(pickedResult.x, pickedResult.y);
        await new Promise(r => setTimeout(r, 2000));

        // 4. Click "All" (or active filter) dropdown, then select the provider option (e.g. "Torrentio RD") with verification & retries
        let detailOcr = await deps.extractScreenText();
        let detailUi = await deps.getUIElementTree(win.process, win.title);

        const findHeaderFilter = async (ocr: IOcrLine[], ui: IUIAutomationElement[]) =>
            await findFilterChip(provider, win, ocr, ui, 120, 310)
            || await findFilterChip('all', win, ocr, ui, 120, 310)
            || await findFilterChip('watchhub', win, ocr, ui, 120, 310)
            || await findFilterChip('orion', win, ocr, ui, 120, 310)
            || await findFilterChip('debrid search', win, ocr, ui, 120, 310);

        for (let settleAttempt = 0; settleAttempt < 2; settleAttempt++) {
            const ready = await findHeaderFilter(detailOcr.lines, detailUi);
            if (ready) break;
            await new Promise(r => setTimeout(r, 750));
            detailOcr = await deps.extractScreenText();
            detailUi = await deps.getUIElementTree(win.process, win.title);
        }

        const providerFirstWord = provider.split(/\s+/)[0] || provider;
        const dropdownMaxOffset = Math.min(Math.max(720, bounds.height - 120), 950);
        let providerSelected = Boolean(await findFilterChip(provider, win, detailOcr.lines, detailUi, 120, 310));

        if (!providerSelected) {
            for (let filterAttempt = 0; filterAttempt < 3 && !providerSelected; filterAttempt++) {
                const alreadySet = await findFilterChip(provider, win, detailOcr.lines, detailUi, 120, 310);
                if (alreadySet) {
                    providerSelected = true;
                    break;
                }

                const filterToggle = await findHeaderFilter(detailOcr.lines, detailUi);
                if (filterToggle) {
                    console.log(chalk.cyan(`[Stremio]: Clicking "${filterToggle.text}" sources filter at (${filterToggle.x}, ${filterToggle.y})...`));
                    await deps.performMouseClick(filterToggle.x, filterToggle.y);
                    await new Promise(r => setTimeout(r, 900));
                    detailOcr = await deps.extractScreenText();
                    detailUi = await deps.getUIElementTree(win.process, win.title);
                } else {
                    await new Promise(r => setTimeout(r, 700));
                    detailOcr = await deps.extractScreenText();
                    detailUi = await deps.getUIElementTree(win.process, win.title);
                }

                const dropdownMinOffset = filterToggle ? Math.max(220, filterToggle.y - bounds.top + 25) : 220;
                const findDropdownProvider = async (ocr: IOcrLine[], ui: IUIAutomationElement[]) => {
                    const exactOpt = await findFilterChip(provider, win, ocr, ui, dropdownMinOffset, dropdownMaxOffset);
                    if (exactOpt) return exactOpt;
                    if (isDropdownMenuVisible(win, ocr, ui, dropdownMinOffset, dropdownMaxOffset)) {
                        return await findFilterChip(providerFirstWord, win, ocr, ui, dropdownMinOffset, dropdownMaxOffset);
                    }
                    return null;
                };

                let providerChip = await findDropdownProvider(detailOcr.lines, detailUi);
                if (!providerChip) {
                    // Wait once in case Stremio's stream list flickered/re-rendered mid-open
                    await new Promise(r => setTimeout(r, 750));
                    detailOcr = await deps.extractScreenText();
                    detailUi = await deps.getUIElementTree(win.process, win.title);
                    providerChip = await findDropdownProvider(detailOcr.lines, detailUi);
                }

                if (providerChip) {
                    console.log(chalk.cyan(`[Stremio]: Clicking "${providerChip.text}" filter at (${providerChip.x}, ${providerChip.y})...`));
                    await deps.performMouseClick(providerChip.x, providerChip.y);
                    await new Promise(r => setTimeout(r, 1000));
                    detailOcr = await deps.extractScreenText();
                    detailUi = await deps.getUIElementTree(win.process, win.title);
                    const topFilterNow = await findFilterChip(provider, win, detailOcr.lines, detailUi, 120, 310);
                    const menuStillOpen = isDropdownMenuVisible(win, detailOcr.lines, detailUi, dropdownMinOffset, dropdownMaxOffset);
                    if (topFilterNow || !menuStillOpen) {
                        providerSelected = true;
                        break;
                    }
                }
            }
        }

        // 5. Scroll down the streams list until a matching provider + quality stream is found and click it
        const scrollX = Math.round(bounds.left + bounds.width * 0.82);
        const scrollY = Math.round(bounds.top + bounds.height * 0.55);

        for (let attempt = 0; attempt <= maxScrolls; attempt++) {
            const curUi = attempt === 0
                ? detailUi
                : await deps.getUIElementTree(win.process, win.title);
            const curOcr = attempt === 0
                ? detailOcr
                : await deps.extractScreenText();

            const hit = pickBestStreamCandidate(curUi, curOcr.lines, provider, quality, win, providerSelected);
            if (hit) {
                console.log(chalk.green(`[Stremio]: Starting "${hit.label}" at (${hit.x}, ${hit.y})...`));
                await deps.performMouseClick(hit.x, hit.y);
                return `Opened "${matchedTitle}" in Stremio, filtered to ${provider}, and started a ${quality} stream (${hit.label}), Sir.`;
            }

            if (attempt < maxScrolls) {
                await deps.performMouseScroll(scrollX, scrollY, 'down', 9);
                await new Promise(r => setTimeout(r, 550));
            }
        }

        return `I opened "${matchedTitle}" in Stremio and checked ${provider} streams across ${maxScrolls} scrolls, Sir, but didn't spot a ${quality} stream yet.`;
    }

    return {
        loadPlaybooks,
        saveStremioPreferences,
        playOnStremio
    };
}
