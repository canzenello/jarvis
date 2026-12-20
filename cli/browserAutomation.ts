import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';
import { chromium, Browser, BrowserContext, Page } from 'playwright-core';

export interface IBrowserElementSummary {
    index: number;
    tag: string;
    role: string;
    label: string;
    selector: string;
}

const BASE_DIR = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
const BROWSER_PROFILE_DIR = path.join(BASE_DIR, '.jarvis-browser-profile');
const CDP_URL = 'http://127.0.0.1:9222';

let connectedBrowser: Browser | null = null;
let lastElements: IBrowserElementSummary[] = [];
let activeTabIndex: number | null = null;

const URL_ALIASES: Record<string, string> = {
    'gmail': 'https://mail.google.com',
    'google mail': 'https://mail.google.com',
    'hotmail': 'https://outlook.live.com/mail/',
    'outlook': 'https://outlook.live.com/mail/',
    'outlook mail': 'https://outlook.live.com/mail/',
    'live mail': 'https://outlook.live.com/mail/',
    'youtube': 'https://www.youtube.com',
    'github': 'https://github.com'
};

export function resolveWebmailOrAliasUrl(raw: string): string | null {
    const key = raw.trim().toLowerCase();
    if (URL_ALIASES[key]) return URL_ALIASES[key];
    return null;
}

function findBrowserExecutable(): string | null {
    const candidates = [
        path.join(process.env.PROGRAMFILES || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(process.env['PROGRAMFILES(X86)'] || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(process.env.PROGRAMFILES || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    ];
    for (const c of candidates) {
        if (c && fs.existsSync(c)) return c;
    }
    return null;
}

async function tryConnectCdp(): Promise<Browser | null> {
    if (connectedBrowser && connectedBrowser.isConnected()) return connectedBrowser;
    try {
        connectedBrowser = await chromium.connectOverCDP(CDP_URL, { timeout: 2500 });
        connectedBrowser.on('disconnected', () => {
            connectedBrowser = null;
        });
        return connectedBrowser;
    } catch {
        connectedBrowser = null;
        return null;
    }
}

async function ensureAutomationBrowser(): Promise<Browser> {
    const existing = await tryConnectCdp();
    if (existing) return existing;

    const exe = findBrowserExecutable();
    if (!exe) {
        throw new Error('Neither Chrome nor Edge executable was found on this system.');
    }

    if (!fs.existsSync(BROWSER_PROFILE_DIR)) {
        fs.mkdirSync(BROWSER_PROFILE_DIR, { recursive: true });
    }

    const child = spawn(exe, [
        '--remote-debugging-port=9222',
        `--user-data-dir=${BROWSER_PROFILE_DIR}`,
        '--no-first-run',
        '--no-default-browser-check'
    ], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false
    });
    child.unref();

    for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 400));
        const connected = await tryConnectCdp();
        if (connected) return connected;
    }

    throw new Error('Launched browser with remote debugging, but could not connect over CDP on port 9222.');
}

export async function getActivePage(createIfMissing = true): Promise<Page> {
    const browser = await ensureAutomationBrowser();
    const contexts: BrowserContext[] = browser.contexts();
    const context = contexts[0] || await browser.newContext({ viewport: null });
    const pages = context.pages().filter(p => !p.isClosed());
    if (pages.length > 0) {
        const idx = activeTabIndex !== null && activeTabIndex >= 0 && activeTabIndex < pages.length
            ? activeTabIndex
            : pages.length - 1;
        activeTabIndex = idx;
        const active = pages[idx];
        await active.bringToFront().catch(() => {});
        return active;
    }
    if (!createIfMissing) {
        throw new Error('No open browser tabs found.');
    }
    const created = await context.newPage();
    activeTabIndex = 0;
    return created;
}

export async function browserTabs(action: 'list' | 'switch' | 'new' | 'close', target?: string): Promise<string> {
    const browser = await ensureAutomationBrowser();
    const context = browser.contexts()[0] || await browser.newContext({ viewport: null });
    const pages = context.pages().filter(p => !p.isClosed());

    if (action === 'new') {
        const page = await context.newPage();
        const updatedPages = context.pages().filter(p => !p.isClosed());
        activeTabIndex = updatedPages.length - 1;
        if (target && target.trim()) {
            const url = /^https?:\/\//i.test(target.trim()) ? target.trim() : `https://${target.trim()}`;
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
        }
        await page.bringToFront().catch(() => {});
        return `Opened new browser tab #${activeTabIndex + 1}${target ? ` (${page.url()})` : ''}, Sir.`;
    }

    if (pages.length === 0) return 'No open browser tabs right now, Sir.';

    if (action === 'list') {
        const currentIdx = activeTabIndex !== null && activeTabIndex < pages.length ? activeTabIndex : pages.length - 1;
        const lines: string[] = [];
        for (let i = 0; i < pages.length; i++) {
            const title = await pages[i].title().catch(() => '');
            lines.push(`${i === currentIdx ? '👉 ' : ''}[${i + 1}] ${title || '(Untitled)'} — ${pages[i].url()}`);
        }
        return `Open browser tabs (${pages.length}):\n${lines.join('\n')}`;
    }

    const resolveIdx = async (): Promise<number> => {
        const raw = (target || '').trim();
        if (!raw) return activeTabIndex !== null && activeTabIndex < pages.length ? activeTabIndex : pages.length - 1;
        const num = Number(raw);
        if (Number.isFinite(num) && num >= 1 && num <= pages.length) return Math.floor(num) - 1;
        const lower = raw.toLowerCase();
        for (let i = 0; i < pages.length; i++) {
            const title = (await pages[i].title().catch(() => '')).toLowerCase();
            const url = pages[i].url().toLowerCase();
            if (title.includes(lower) || url.includes(lower)) return i;
        }
        return -1;
    };

    const idx = await resolveIdx();
    if (idx < 0 || idx >= pages.length) {
        return `Couldn't find a browser tab matching "${target || ''}", Sir.`;
    }

    if (action === 'switch') {
        activeTabIndex = idx;
        await pages[idx].bringToFront().catch(() => {});
        const title = await pages[idx].title().catch(() => '');
        return `Switched to tab [${idx + 1}] "${title || pages[idx].url()}", Sir.`;
    }

    if (action === 'close') {
        const closingTitle = await pages[idx].title().catch(() => '');
        await pages[idx].close().catch(() => {});
        const remaining = context.pages().filter(p => !p.isClosed());
        activeTabIndex = remaining.length > 0 ? Math.min(idx, remaining.length - 1) : null;
        return `Closed tab [${idx + 1}] "${closingTitle}", Sir.`;
    }

    return `Unknown tab action: ${action}`;
}

export async function getActivePlaywrightPageInfo(): Promise<{ url: string; title: string } | null> {
    try {
        const existing = await tryConnectCdp();
        if (!existing) return null;
        const pages = existing.contexts().flatMap(c => c.pages()).filter(p => !p.isClosed());
        if (pages.length === 0) return null;
        const page = pages[pages.length - 1];
        return { url: page.url(), title: await page.title() };
    } catch {
        return null;
    }
}

export async function browserOpen(target: string): Promise<string> {
    const raw = target.trim();
    if (!raw) return 'Please provide a URL or site name (e.g. gmail, hotmail, https://...), Sir.';

    const alias = resolveWebmailOrAliasUrl(raw);
    let url = alias || raw;
    if (!/^https?:\/\//i.test(url)) {
        url = /^[a-zA-Z0-9-]+\.[a-zA-Z]{2,}/.test(url)
            ? `https://${url}`
            : `https://www.google.com/search?q=${encodeURIComponent(url)}`;
    }

    const page = await getActivePage(true);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForTimeout(800);
    await page.bringToFront().catch(() => {});
    const title = await page.title().catch(() => '');
    const finalUrl = page.url();
    return `Opened "${title || finalUrl}" (${finalUrl}) in your automation browser, Sir.`;
}

export async function browserReadPage(): Promise<string> {
    const page = await getActivePage(false);
    const title = await page.title().catch(() => '');
    const url = page.url();

    const snapshot = await page.evaluate(() => {
        const g = globalThis as any;
        const doc = g.document;
        const win = g.window;
        const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
        const bodyText = clean(doc?.body?.innerText || '').slice(0, 3000);

        const candidates: any[] = Array.from(doc.querySelectorAll(
            'a, button, input, textarea, select, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [contenteditable="true"]'
        ));

        const items: Array<{ tag: string; role: string; label: string; selector: string }> = [];
        const seen = new Set<string>();

        for (const htmlEl of candidates) {
            const rect = htmlEl.getBoundingClientRect();
            if (rect.width < 4 || rect.height < 4) continue;
            if (rect.bottom < 0 || rect.top > win.innerHeight + 300) continue;

            const style = win.getComputedStyle(htmlEl);
            if (style.visibility === 'hidden' || style.display === 'none') continue;

            const aria = htmlEl.getAttribute('aria-label') || '';
            const placeholder = htmlEl.placeholder || '';
            const text = clean(htmlEl.innerText || htmlEl.textContent || '');
            const label = clean(aria || placeholder || text || htmlEl.getAttribute('title') || '').slice(0, 90);
            if (!label) continue;

            const tag = String(htmlEl.tagName || '').toLowerCase();
            const role = htmlEl.getAttribute('role') || tag;
            const dedupeKey = `${role}:${label}`;
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);

            // Build a deterministic attribute selector fallback
            let selector = '';
            if (htmlEl.id) {
                selector = g.CSS?.escape ? `#${g.CSS.escape(htmlEl.id)}` : `[id="${String(htmlEl.id).replace(/"/g, '\\"')}"]`;
            } else if (aria) {
                selector = `[aria-label="${String(aria).replace(/"/g, '\\"')}"]`;
            } else if (placeholder) {
                selector = `${tag}[placeholder="${String(placeholder).replace(/"/g, '\\"')}"]`;
            }

            items.push({ tag, role, label, selector });
            if (items.length >= 45) break;
        }

        return { bodyText, items };
    });

    lastElements = snapshot.items.map((item, idx) => ({
        index: idx + 1,
        ...item
    }));

    const elemList = lastElements
        .map(e => `[${e.index}] (${e.role}) "${e.label}"`)
        .join('\n');

    return `Page: ${title} (${url})\n\nVisible Text:\n${snapshot.bodyText || '(No text)'}\n\nInteractive Elements:\n${elemList || '(None detected)'}`;
}

async function resolveLocator(page: Page, target: string) {
    const trimmed = target.trim();
    const numMatch = trimmed.match(/^\[?(\d+)\]?$/);
    if (numMatch) {
        const idx = parseInt(numMatch[1], 10);
        const entry = lastElements.find(e => e.index === idx);
        if (entry) {
            if (entry.selector) {
                const loc = page.locator(entry.selector).first();
                if (await loc.count() > 0) return { loc, label: entry.label };
            }
            const byText = page.getByText(entry.label, { exact: false }).first();
            if (await byText.count() > 0) return { loc: byText, label: entry.label };
        }
    }

    const candidates = [
        page.getByRole('button', { name: trimmed, exact: false }).first(),
        page.getByRole('link', { name: trimmed, exact: false }).first(),
        page.getByLabel(trimmed, { exact: false }).first(),
        page.getByPlaceholder(trimmed, { exact: false }).first(),
        page.getByText(trimmed, { exact: false }).first()
    ];

    for (const loc of candidates) {
        try {
            if (await loc.count() > 0) return { loc, label: trimmed };
        } catch {
            // Try next strategy
        }
    }

    // CSS selector fallback
    const cssLoc = page.locator(trimmed).first();
    if (await cssLoc.count().catch(() => 0) > 0) return { loc: cssLoc, label: trimmed };

    return null;
}

export async function browserClick(target: string): Promise<string> {
    const page = await getActivePage(false);
    const resolved = await resolveLocator(page, target);
    if (!resolved) {
        return `Couldn't find "${target}" on the current browser page, Sir. Call browser_read to see the numbered elements on this page.`;
    }
    await resolved.loc.scrollIntoViewIfNeeded().catch(() => {});
    await resolved.loc.click({ timeout: 8000 });
    await page.waitForTimeout(500);
    return `Clicked "${resolved.label}" in browser, Sir. Current URL: ${page.url()}`;
}

export async function browserType(target: string | undefined, text: string, pressEnter = false): Promise<string> {
    const page = await getActivePage(false);
    if (target && target.trim()) {
        const resolved = await resolveLocator(page, target);
        if (!resolved) {
            return `Couldn't find input "${target}" on the page, Sir. Call browser_read to inspect available fields.`;
        }
        await resolved.loc.click({ timeout: 8000 });
        await resolved.loc.fill(text).catch(async () => {
            await page.keyboard.type(text, { delay: 15 });
        });
    } else {
        await page.keyboard.type(text, { delay: 15 });
    }

    if (pressEnter) {
        await page.keyboard.press('Enter');
        await page.waitForTimeout(600);
    }
    return `Typed "${text}" into browser${target ? ` (${target})` : ''}${pressEnter ? ' and pressed Enter' : ''}, Sir.`;
}

export async function browserPressKey(key: string): Promise<string> {
    const page = await getActivePage(false);
    await page.keyboard.press(key.trim());
    await page.waitForTimeout(300);
    return `Pressed "${key}" in browser, Sir.`;
}
