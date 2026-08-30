import express from 'express';
import cors from 'cors';
import fetch from 'node-fetch';
import axios from 'axios';
import * as cheerio from 'cheerio';
import * as path from 'path';
import { exec, execFile, spawn, ChildProcess } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import { ImapFlow } from 'imapflow';
import chalk from 'chalk';
import screenshot from 'screenshot-desktop';
import { glob } from 'glob';

const execPromise = promisify(exec);
// exec() always goes through cmd.exe on Windows, which re-tokenizes the whole
// command string — a single-quoted argument containing " - " (near-universal in
// real window titles, e.g. "Page Title - Browser Name") gets its quoting broken
// by the cmd.exe/powershell.exe -File argument-parsing boundary, silently
// corrupting -WindowTitle into garbage and making inspect_ui_elements/
// focus_window/click_element fail as if the window had no accessibility tree at
// all. execFile passes an argv array straight through with no shell involved, so
// there's nothing to re-tokenize. Use this for any PowerShell call carrying a
// dynamic, human-authored string (window titles, etc.).
const execFilePromise = promisify(execFile);
const app = express();
const PORT = 3000;
const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const publicDir = fs.existsSync(path.join(__dirname, 'public'))
    ? path.join(__dirname, 'public')
    : path.join(__dirname, '..', 'public');

// --- CONFIGURATION AND TYPES ---

interface IEmailConfig {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    password?: string;
}

interface IConfig {
    llm_endpoint: string;
    model: string;
    system_prompt: string;
    profile?: string;
    debug?: boolean;
    stream?: boolean;
    email?: IEmailConfig;
    spotify_client_id?: string;
    spotify_client_secret?: string;
}

interface IMessage {
    role: 'system' | 'user' | 'assistant' | 'tool';
    content?: string;
    tool_calls?: any[];
    tool_call_id?: string;
    reasoning_content?: string;
}

interface IActionMemoryEntry {
    id: string;
    capturedFromInput: string;
    toolName: string;
    args: any;
    outcome: string;
    timestamp: string;
}

interface ILearnedSkill {
    id: string;
    name: string;
    description: string;
    steps: Array<{ tool: string; args: any }>;
    createdAt: string;
}

interface ILearnedRule {
    id: string;
    rule: string;
    category: string;
    createdAt: string;
}

interface IFavoritePlaylist {
    id: string;
    name: string;
    genre: string;
    savedAt: string;
}

interface IUserProfile {
    name?: string;
    preferences?: Record<string, any>;
    favorite_playlists?: IFavoritePlaylist[];
    notes?: string[];
    updatedAt?: string;
}

function loadChatHistory(): IMessage[] {
    try {
        if (!fs.existsSync(CHAT_HISTORY_FILE)) return [];
        const data = fs.readFileSync(CHAT_HISTORY_FILE, 'utf8');
        const parsed = safeJsonParse(data);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function saveChatHistory(): void {
    try {
        fs.writeFileSync(CHAT_HISTORY_FILE, JSON.stringify(chatHistory, null, 2), 'utf8');
    } catch (e) {}
}

// Persisted across restarts — a dev server restart (frequent while iterating)
// used to silently wipe this, which is why JARVIS would claim "this is the start
// of our conversation" even mid-session.
let chatHistory: IMessage[] = loadChatHistory();
let lastSpotifyQuery = '';
let lastPlayedPlaylist: {
    id: string;
    name: string;
    genre: string;
    firstTrackTitle?: string;
    timestamp: number;
} | null = null;
let lastUIClickAttempt: { name: string; x: number; y: number; timestamp: number } | null = null;
// Tracks the app the user most recently launched or switched to, so a bare
// follow-up like "search for X" (with no other app/website named) can be routed
// INTO that app instead of defaulting to a web search — observed live: right
// after "Launched streamio from memory, Sir.", the user said "Search for
// inception" and the model called web_search anyway, even though the chat
// history plainly showed Stremio had just been opened. Relying on the model to
// infer that connection from conversation history alone wasn't reliable enough;
// this makes it an explicit, current fact in the prompt instead.
let lastFocusedApp: { name: string; timestamp: number } | null = null;
const BASE_DIR = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
const ACTION_MEMORY_FILE = path.join(BASE_DIR, 'jarvis_action_memory.json');
const SKILLS_FILE = path.join(BASE_DIR, 'jarvis_skills.json');
const RULES_FILE = path.join(BASE_DIR, 'jarvis_rules.json');
const USER_PROFILE_FILE = path.join(BASE_DIR, 'jarvis_user_profile.json');
const SPOTIFY_USER_AUTH_FILE = path.join(BASE_DIR, 'jarvis_spotify_user_auth.json');
const CHAT_HISTORY_FILE = path.join(BASE_DIR, 'jarvis_chat_history.json');

let actionMemories: IActionMemoryEntry[] = [];
let learnedSkills: ILearnedSkill[] = [];
let learnedRules: ILearnedRule[] = [];
let userProfile: IUserProfile = {};
let lastSuccessfulAction: IActionMemoryEntry | null = null;
let lastSearchResults: Array<{index: number, title: string, url: string, snippet: string}> = [];
let lastOpenedUrl = '';
let lastOpenedTitle = '';
let latestLiveFrame: {
    base64: string;
    timestamp: number;
    ocrText?: string | undefined;
} | null = null;

// Was 2 messages / 1200 chars — that kept only the single most recent exchange,
// so JARVIS was effectively amnesiac even mid-session, not just across restarts.
// This keeps a real working window of recent conversation instead.
const MAX_HISTORY_MESSAGES = 40;
const MAX_HISTORY_CHARS = 12000;

function pruneChatHistory(): void {
    if (chatHistory.length > MAX_HISTORY_MESSAGES) {
        chatHistory = chatHistory.slice(-MAX_HISTORY_MESSAGES);
    }
    let totalChars = chatHistory.reduce((sum, m) => sum + (m.content?.length || 0), 0);
    while (chatHistory.length > 2 && totalChars > MAX_HISTORY_CHARS) {
        const removed = chatHistory.shift();
        totalChars -= removed?.content?.length || 0;
    }
    saveChatHistory();
}

// App Discovery State
let discoveryState: { 
    app: string, 
    baseline: number[], 
    active: boolean,
    candidates: Array<{name: string, path: string}>
} = { app: '', baseline: [], active: false, candidates: [] };

// Restricted to processes with a visible top-level window. Discovery Mode uses these
// to spot the app the user just opened by hand — without this filter, every headless
// helper process (including the powershell/cmd children this app itself spawns to run
// Get-Process) shows up as a "new PID" each poll and gets misreported as a candidate.
async function getRunningProcessIds(): Promise<number[]> {
    try {
        const { stdout } = await execPromise(`powershell -Command "Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -ExpandProperty Id"`);
        const trimmed = stdout.trim();
        return trimmed ? trimmed.split(/\s+/).map(Number) : [];
    } catch (e) {
        return [];
    }
}

async function getProcessInfo(id: number): Promise<{path: string, name: string} | null> {
    try {
        const cmd = `powershell -Command "Get-Process -Id ${id} | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -Property Path, Name | ConvertTo-Json"`;
        const { stdout } = await execPromise(cmd);
        const data = JSON.parse(stdout);
        if (data && data.Name) {
            return { path: data.Path || data.Name, name: data.Name };
        }
        return null;
    } catch (e) {
        return null;
    }
}

function loadConfig(): IConfig {
    const configPaths = [
        path.join(__dirname, 'config.json'),
        path.join(__dirname, '..', 'config.json')
    ];
    const configPath = configPaths.find(candidate => fs.existsSync(candidate));
    if (!configPath) {
        throw new Error(`Configuration file not found. Checked: ${configPaths.join(', ')}`);
    }
    return safeJsonParse(fs.readFileSync(configPath, 'utf-8'));
}

// BASE_DIR (not __dirname) — these must resolve the same whether running the
// compiled dist/server.js (dist/ __dirname, the actual production path via the
// Electron tray spawn) or server.ts directly via ts-node (cli/ __dirname).
// Using raw __dirname here silently split each of these into two different files
// depending on which way the app was launched — e.g. app-path fixes made to the
// repo-root file were invisible to the actually-running dist build, and years of
// learned click coordinates in jarvis_ui_elements.json ended up stuck in dist/
// instead of the repo root.
const APP_PATHS_FILE = path.join(BASE_DIR, 'jarvis_app_paths.json');
const UI_ELEMENTS_FILE = path.join(BASE_DIR, 'jarvis_ui_elements.json');

interface IKnownUIElement {
    x: number;
    y: number;
    app?: string | undefined;
    windowTitle?: string | undefined;
    // The window's OWN top-left corner at the moment this position was learned —
    // this is what lets a remembered click survive the window being moved (see
    // adjustForWindowMovement): re-derive from how far the window itself has
    // shifted, rather than trusting a screen coordinate that goes stale the
    // instant someone drags the window.
    windowX?: number | undefined;
    windowY?: number | undefined;
}

function loadUIElements(): Record<string, IKnownUIElement> {
    if (fs.existsSync(UI_ELEMENTS_FILE)) {
        try { return JSON.parse(fs.readFileSync(UI_ELEMENTS_FILE, 'utf-8')); }
        catch (e) { return {}; }
    }
    return {};
}

function saveUIElement(name: string, x: number, y: number, app?: string | undefined, windowTitle?: string | undefined, windowX?: number | undefined, windowY?: number | undefined) {
    const elements = loadUIElements();
    elements[name.toLowerCase()] = { x, y, app, windowTitle, windowX, windowY };
    fs.writeFileSync(UI_ELEMENTS_FILE, JSON.stringify(elements, null, 2));
}

// A remembered element is anchored to where its window WAS when learned. If the
// window has since moved (dragged elsewhere, snapped to a different half of the
// screen), the element moved with it by the exact same amount — re-deriving from
// the window's CURRENT position keeps the click correct with no fresh
// accessibility-tree query needed, as long as the window's internal layout
// itself hasn't also changed (e.g. resized narrow enough to reflow the toolbar).
function adjustForWindowMovement(known: IKnownUIElement, windows: IOpenWindow[]): { x: number; y: number } {
    if (known.windowX === undefined || known.windowY === undefined || !known.windowTitle) {
        return { x: known.x, y: known.y };
    }
    const title = known.windowTitle.toLowerCase();
    const current = windows.find(w => !w.minimized && w.x !== null &&
        (w.title.toLowerCase().includes(title) || title.includes(w.title.toLowerCase())));
    if (!current || current.x === null || current.y === null) {
        return { x: known.x, y: known.y };
    }
    return { x: known.x + (current.x - known.windowX), y: known.y + (current.y - known.windowY) };
}

// Which open window (if any) a point falls inside — used to record windowX/windowY
// automatically even when the caller didn't explicitly name a window, so future
// clicks can still be adjusted if that window moves.
function findWindowContainingPoint(x: number, y: number, windows: IOpenWindow[]): IOpenWindow | null {
    return windows.find(w => !w.minimized && w.x !== null && w.y !== null && w.w !== null && w.h !== null
        && x >= w.x! && x <= w.x! + w.w! && y >= w.y! && y <= w.y! + w.h!) || null;
}

interface IUIAutomationElement {
    name: string;
    type: string;
    x: number;
    y: number;
    w: number;
    h: number;
}

interface IOpenWindow {
    title: string;
    process: string;
    x: number | null;
    y: number | null;
    w: number | null;
    h: number | null;
    minimized: boolean;
    foreground: boolean;
}

// Enumerates every visible top-level window (including the taskbar) with its real
// screen position — this is what lets the model resolve "the left browser" or
// "what do I have open" instead of only ever seeing the foreground window.
// Restores (if minimized) and brings a specific window to the foreground — what
// "open the Spotify window" should do when it's already running, and what any
// "switch to X" request needs generally. See scripts/focus-window.ps1 for why this
// needs the AttachThreadInput trick rather than a plain SetForegroundWindow call.
async function focusWindow(windowTitle?: string, processName?: string): Promise<{ focused: boolean; title?: string }> {
    const scriptPath = path.join(BASE_DIR, 'scripts', 'focus-window.ps1');
    try {
        const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath];
        if (windowTitle) args.push('-WindowTitle', windowTitle);
        if (processName) args.push('-ProcessName', processName);
        const { stdout } = await execFilePromise('powershell', args, { windowsHide: true, timeout: 10000 });
        const parsed = safeJsonParse(stdout.trim());
        return parsed && typeof parsed === 'object' ? parsed : { focused: false };
    } catch (e: any) {
        console.error(chalk.red(`[Focus Window]: query failed: ${e.message}`));
        return { focused: false };
    }
}

// SetForegroundWindow returning success only means Windows has RECORDED the new
// foreground window — it doesn't mean DWM has finished repainting it on screen
// yet, especially when the window was previously fully obscured behind another
// (observed: a click immediately after focusing Firefox away from a full-screen
// VS Code window landed on nothing — no navigation — even though the coordinate,
// DPI-awareness, and focus call were all independently verified correct; a clean
// manual replication with natural delays between each step worked every time).
// A short settle delay after focusing, before the click fires, is the standard
// fix for this class of UI-automation race.
async function focusWindowAndSettle(windowTitle?: string, processName?: string): Promise<{ focused: boolean; title?: string }> {
    const result = await focusWindow(windowTitle, processName);
    if (result.focused) await new Promise((r) => setTimeout(r, 250));
    return result;
}

// Translates a friendly combo like "ctrl+shift+tab" into WScript.Shell SendKeys
// syntax ("^+{TAB}"). SendKeys has no way to express the Windows key, so Win+*
// combos aren't supported here — use focus_window for switching apps instead of
// trying to emulate Alt+Tab/Win+Tab, which SendKeys can't drive reliably anyway.
const SENDKEYS_MODIFIERS: Record<string, string> = { ctrl: '^', control: '^', shift: '+', alt: '%' };
const SENDKEYS_NAMED_KEYS: Record<string, string> = {
    tab: '{TAB}', enter: '{ENTER}', escape: '{ESC}', esc: '{ESC}', backspace: '{BACKSPACE}',
    delete: '{DELETE}', del: '{DELETE}', home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}',
    left: '{LEFT}', right: '{RIGHT}', up: '{UP}', down: '{DOWN}', space: ' ', insert: '{INSERT}',
    f1: '{F1}', f2: '{F2}', f3: '{F3}', f4: '{F4}', f5: '{F5}', f6: '{F6}',
    f7: '{F7}', f8: '{F8}', f9: '{F9}', f10: '{F10}', f11: '{F11}', f12: '{F12}'
};
function toSendKeysCombo(combo: string): string {
    const parts = combo.toLowerCase().split('+').map(p => p.trim()).filter(Boolean);
    if (parts.length === 0) return '';
    const key = parts.pop()!;
    if (key === 'win' || key === 'windows' || parts.includes('win') || parts.includes('windows')) return '';
    const modifiers = parts.map(p => SENDKEYS_MODIFIERS[p] || '').join('');
    const keyToken = SENDKEYS_NAMED_KEYS[key] || (key.length === 1 ? key : '');
    return keyToken ? modifiers + keyToken : '';
}

const APP_PROCESS_NAMES: Record<string, string> = {
    'calculator': 'CalculatorApp', 'notepad': 'notepad', 'chrome': 'chrome',
    'firefox': 'firefox', 'edge': 'msedge', 'spotify': 'Spotify',
    'discord': 'Discord', 'vscode': 'Code', 'code': 'Code', 'hwinfo': 'HWiNFO64',
    'stremio': 'stremio-shell-ng'
};

async function getOpenWindows(): Promise<IOpenWindow[]> {
    const scriptPath = path.join(BASE_DIR, 'scripts', 'list-windows.ps1');
    try {
        const { stdout } = await execPromise(
            `powershell -NoProfile -ExecutionPolicy Bypass -File "${scriptPath}"`,
            { windowsHide: true, timeout: 15000 }
        );
        const parsed = safeJsonParse(stdout.trim());
        return Array.isArray(parsed) ? parsed : [];
    } catch (e: any) {
        console.error(chalk.red(`[Window List]: query failed: ${e.message}`));
        return [];
    }
}

// Queries the real Windows accessibility tree instead of making the model guess
// pixel coordinates from a screenshot. Chromium/CEF-based apps (Spotify, most
// Electron apps) often expose a sparse or empty tree unless accessibility mode is
// on — that's a genuine platform limitation, not a bug, so an empty result here
// means "fall back to teaching the position via the screenshot," not "retry harder."
// SetProcessDPIAware MUST run before touching Cursor.Position (or GetWindowRect,
// see list-windows.ps1) in a plain 'powershell.exe' invocation — without it, the
// process is DPI-unaware and Windows silently virtualizes every coordinate it
// reads or sets down to a "logical" desktop size, while UI Automation (see
// get-ui-elements.ps1) and real screenshots always report true physical pixels.
// On this machine's 125%-scaled display that mismatch meant every click landed
// exactly 1.25x away from where UI Automation said the target was — confirmed by
// clicking a coordinate straight from get-ui-elements.ps1 and watching it miss,
// then clicking (coordinate / 1.25) and watching it land perfectly on a Firefox
// bookmark. This one-liner is the fix, not anything about window/element
// resolution (which was already correct).
const DPI_AWARE_PS_PREFIX = `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();' -Name JarvisDpi -Namespace Win32Dpi; [Win32Dpi.JarvisDpi]::SetProcessDPIAware() | Out-Null; `;

async function getCursorPosition(): Promise<{ x: number; y: number }> {
    try {
        // execFile, not exec — see the comment on execFilePromise's declaration.
        // exec() routes through cmd.exe, which re-tokenizes this whole quote-heavy
        // script and can silently mangle it; execFile hands the script to
        // powershell.exe as a single argv element with no shell involved.
        const script = `${DPI_AWARE_PS_PREFIX}Add-Type -AssemblyName System.Windows.Forms; $p = [System.Windows.Forms.Cursor]::Position; Write-Output "$($p.X),$($p.Y)"`;
        const { stdout } = await execFilePromise('powershell', ['-NoProfile', '-Command', script], { windowsHide: true });
        const [x, y] = stdout.trim().split(',').map(Number);
        return { x: x || 0, y: y || 0 };
    } catch (e) {
        return { x: 0, y: 0 };
    }
}

// Shared by ui_click and click_element so there's exactly one place that actually
// moves the mouse and clicks.
async function performMouseClick(x: number, y: number): Promise<void> {
    // A zero-delay mouse_event down immediately followed by up was observed to
    // silently fail to register as a click in Firefox specifically — coordinate,
    // DPI-awareness, and window focus all independently verified correct, and a
    // manual replication of this exact script but with a 50ms gap between down
    // and up worked every time, while the instant down/up version never did.
    // Give every click a real (if tiny) press duration instead of an instantaneous
    // down+up, matching how an actual physical click behaves.
    //
    // execFile, not exec (see execFilePromise's declaration comment) — this script
    // is dense with nested single/double quotes (Add-Type's DllImport signature,
    // New-Object, etc.), exactly the shape that exec()'s cmd.exe re-tokenization
    // silently corrupts. Passed as one argv element via execFile, none of that
    // quoting needs escaping for a shell at all — PowerShell parses it directly.
    const script = `${DPI_AWARE_PS_PREFIX}[Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms'); [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${x}, ${y}); Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(int dwFlags, int dx, int dy, int cButtons, int dwExtraInfo);' -Name "Win32MouseEvent" -Namespace "Win32" -PassThru; [Win32.Win32MouseEvent]::mouse_event(0x0002, 0, 0, 0, 0); Start-Sleep -Milliseconds 50; [Win32.Win32MouseEvent]::mouse_event(0x0004, 0, 0, 0, 0);`;
    await execFilePromise('powershell', ['-NoProfile', '-Command', script], { windowsHide: true });
}

// Mouse wheel scroll, reusing performMouseClick's DPI-aware cursor-positioning approach.
// Scrolling follows whatever's under the CURSOR, not keyboard focus, so this always moves the
// cursor to (x, y) first — critical for scrolling a nested scrollable panel (like a sources
// list inside a larger page) rather than whatever the outer page happens to do on wheel input.
// 0x0800 = MOUSEEVENTF_WHEEL; wheel delta is a multiple of 120 (WHEEL_DELTA), positive = up.
async function performMouseScroll(x: number, y: number, direction: 'up' | 'down', amount: number): Promise<void> {
    const wheelDelta = direction === 'down' ? -120 : 120;
    const notches = Array(Math.max(1, Math.min(amount, 20)))
        .fill(`[Win32.Win32MouseEvent]::mouse_event(0x0800, 0, 0, ${wheelDelta}, 0); Start-Sleep -Milliseconds 30;`)
        .join(' ');
    const script = `${DPI_AWARE_PS_PREFIX}[Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms'); [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${x}, ${y}); Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(int dwFlags, int dx, int dy, int cButtons, int dwExtraInfo);' -Name "Win32MouseEvent" -Namespace "Win32" -PassThru; ${notches}`;
    await execFilePromise('powershell', ['-NoProfile', '-Command', script], { windowsHide: true });
}

// Ranks how well a live UI element's name matches a plain-language description
// ("the search bar" → an element named "Search" or "Address and search bar").
// A flat "does one contain the other" score used to pick winners here — every
// browser's own address/omnibox is literally named "Address and search bar" (or
// similar), so "search bar" is ALWAYS a substring hit against it, tying with (or
// beating, since it's near the top of the tree and traversed first) the actual
// on-page search box every single time. That's exactly why "click the google
// search bar" kept landing on the address bar instead of Google's own input.
// Fix: score by what FRACTION of each string's words actually matched, weighted
// toward the element's own name — "Search" (100% of its words matched) beats
// "Address and search bar" (50% of its words are unrelated browser chrome) even
// though the second one also technically contains the phrase.
function scoreElementNameMatch(elementName: string, description: string): number {
    const name = elementName.toLowerCase().trim();
    const desc = description.toLowerCase().trim();
    if (!name || !desc) return 0;
    if (name === desc) return 1000;

    // Stopwords are excluded entirely, not just length-filtered — "the", "in", "of"
    // etc. are all length > 1 so the old filter kept them, and an EXACT word match
    // has no length floor (unlike the substring check below), so a description like
    // "...icon in THE top-left corner" exact-matched an unrelated "THE Odyssey"
    // element purely on the shared word "the" (observed live: clicked a movie title
    // instead of a back button, repeatedly, because of this).
    const STOPWORDS = new Set(['the', 'a', 'an', 'in', 'on', 'of', 'to', 'at', 'for', 'and', 'or', 'is', 'it', 'this', 'that', 'with', 'by']);
    const nameWords = name.split(/\s+/).filter(w => w.length > 1 && !STOPWORDS.has(w));
    const descWords = desc.split(/\s+/).filter(w => w.length > 1 && !STOPWORDS.has(w));
    if (nameWords.length === 0 || descWords.length === 0) return 0;

    // Substring containment is only meaningful for words with real content — "on" is
    // a substring of "button", "to" is a substring of "auto", etc., so without a length
    // floor short filler words spuriously "match" any longer word that happens to
    // contain them (observed: "back/previous navigation button" scoring >0 against an
    // unrelated "House on Haunted Hill" element purely because "on" ⊂ "button").
    //
    // A SINGLE-word element name additionally requires an EXACT match, not substring
    // containment: with only one name-word, any overlap gives 100% nameCoverage (the
    // dominant 70%-weighted term below) regardless of how much of the description it
    // actually explains — observed live: a "Play" button scored 77.5 and got clicked
    // for "stremio player back chevron" purely because "play" ⊂ "player", even though
    // "back"/"chevron"/"stremio" — 3 of the description's 4 real words — matched
    // nothing. A multi-word name doesn't have this problem: matching one of several
    // words caps nameCoverage well below 100%, so substring leniency stays safe there.
    let overlap = 0;
    for (const w of descWords) {
        if (nameWords.some((nw) => nw === w || (nameWords.length > 1 && Math.min(nw.length, w.length) >= 3 && (nw.includes(w) || w.includes(nw))))) overlap++;
    }
    if (overlap === 0) return 0;

    const nameCoverage = overlap / nameWords.length; // how much of the NAME is relevant, not filler
    const descCoverage = overlap / descWords.length; // how much of what the user said was matched
    let score = nameCoverage * 70 + descCoverage * 30;
    if (name.includes(desc) || desc.includes(name)) score += 10; // small nudge for a contiguous phrase hit
    return score;
}

// Resolves a spoken/typed window hint — an app name, a title substring, or a
// screen-position word like "left"/"right" — against the real, currently open
// windows. This is exactly the multi-step reasoning (list_windows, compare x
// positions, pick a title) that a weak local model kept re-deriving from scratch
// and looping on; doing it once in code is both faster and actually reliable.
// A model re-generating a window title it saw earlier in the conversation (e.g.
// copying it out of a prior list_windows result) doesn't always reproduce it
// byte-for-byte — observed: focus_window("Blog - Mozilla Firefox") failing to
// match a window list_windows had *just* reported by that exact-looking name.
// Collapses dash variants and whitespace runs so one invisible character
// difference can't break a title match. See the identical fix in
// focus-window.ps1 for the concrete case this was found from.
function normalizeTitleForMatch(s: string): string {
    return s.replace(/[‐-―]/g, '-').replace(/\s+/g, ' ').trim();
}

function resolveWindowHint(hint: string, windows: IOpenWindow[]): IOpenWindow | null {
    const usable = windows.filter(w => !w.minimized && w.x !== null);
    if (usable.length === 0) return null;
    const needle = normalizeTitleForMatch(hint).toLowerCase();

    if (needle === 'left') return [...usable].sort((a, b) => (a.x ?? 0) - (b.x ?? 0))[0];
    if (needle === 'right') return [...usable].sort((a, b) => (a.x ?? 0) - (b.x ?? 0))[usable.length - 1];

    const byTitle = usable.find(w => normalizeTitleForMatch(w.title).toLowerCase().includes(needle));
    if (byTitle) return byTitle;
    const byProcess = usable.find(w => w.process.toLowerCase().includes(needle) || needle.includes(w.process.toLowerCase()));
    if (byProcess) return byProcess;

    return null;
}

// Deliberately stricter than ui_click's own lookup, and kept separate rather than
// shared so click_element can't change ui_click's already-working behavior.
// click_element's descriptions are generic by nature ("search bar", "close
// button") and get used across many different apps, so ui_click's loose
// substring matching ("search bar" matching a saved "spotify search bar") caused
// real cross-app corruption — every generic "click the search bar" reused
// Spotify's coordinate no matter what window was actually meant. EXACT key match
// only, and if that memory was scoped to a window, only trust it for a call that
// resolves to that same window.
//
// A caller giving NO window hint at all used to be an automatic reject too — but
// that broke completely ordinary follow-up phrasing like "click the google on my
// bookmark bar" (nobody names the app when they're already looking at it):
// with no hint, resolvedWindow stayed null, the live UI scan fell back to
// whatever window happened to be focused (observed: VS Code), and matched some
// unrelated element there ("Go" menu) instead of ever considering the exact,
// already-known Firefox position. Now: no hint given is fine as long as the
// remembered window is still actually open somewhere (adjustForWindowMovement
// re-anchors it if it moved) — an explicit hint naming a DIFFERENT window is
// still rejected, same as before.
function findKnownElement(elementKey: string, windowTitle: string | undefined, windows: IOpenWindow[]): IKnownUIElement | null {
    const known = loadUIElements()[elementKey];
    if (!known) return null;
    if (known.windowTitle) {
        const w1 = known.windowTitle.toLowerCase();
        if (windowTitle) {
            const w2 = windowTitle.toLowerCase();
            if (!w1.includes(w2) && !w2.includes(w1)) return null;
        } else {
            const stillOpen = windows.some(w => !w.minimized && normalizeTitleForMatch(w.title).toLowerCase().includes(w1));
            if (!stillOpen) return null;
        }
    }
    return known;
}

// The one-shot version of "list_windows, guess which one, inspect_ui_elements,
// find the element, ui_click it" — a 4-6 tool-call chain a weak local model kept
// re-deriving from scratch and looping on (see CLAUDE session notes: it would
// call list_windows repeatedly even after already resolving the window, and
// never actually reach a click). Doing the window/element resolution here in
// code means one tool call either clicks something or gives a clear reason why
// not, instead of an open-ended multi-step investigation.
async function executeClickElement(args: any, userInput: string): Promise<string> {
    let description = String(args?.description || args?.name || '').trim();
    if (!description) return "No description given — say what to click, e.g. 'the search bar'.";
    // A genuinely reusable label ("search bar", "the Google bookmark") is short and
    // gets typed near-identically every time, which is exactly what makes remembering
    // its position safe and valuable. A long free-text description is different EVERY
    // call even when it means the same target (observed: "...panel on th[e right]"
    // vs "...panel on the right side" — two calls, one meaning, two different first
    // guesses) — trusting a remembered hit for these means one bad first guess gets
    // silently replayed forever instead of re-verified, which is exactly what looped
    // 4 identical wrong clicks on a Stremio dropdown in testing. So: only the
    // remembered-position fast path is gated by length below: long descriptions
    // always re-scan live and are never persisted, short ones behave as before.
    const SHORT_LABEL_MAX = 40;
    const isShortLabel = description.length <= SHORT_LABEL_MAX;
    const elementKey = description.toLowerCase();
    let windowHint = typeof args?.window === 'string' ? args.window.trim() : '';

    // The model doesn't reliably split an app name mentioned in prose (e.g. "click
    // the Google bookmark IN FIREFOX", "switch to firefox, then click...") out into
    // the separate 'window' argument — observed clicking inside VS Code instead of
    // Firefox because 'window' came through empty despite the user naming Firefox
    // right in the sentence. Recover it from the raw text as a fallback so this
    // doesn't depend on the model formatting the call perfectly.
    if (!windowHint) {
        const lowerInput = userInput.toLowerCase();
        const mentionedApp = Object.keys(APP_PROCESS_NAMES).find((name) => new RegExp(`\\b${name}\\b`).test(lowerInput));
        if (mentionedApp) windowHint = mentionedApp;
    }

    // Fetched unconditionally (not just when windowHint is given) — needed both to
    // resolve a hint AND to re-anchor a remembered position if its window moved.
    const windows = await getOpenWindows();

    let resolvedWindow: IOpenWindow | null = null;
    if (windowHint) {
        resolvedWindow = resolveWindowHint(windowHint, windows);
        if (!resolvedWindow) {
            const listing = windows.filter(w => !w.minimized).map(w => `- "${w.title}" [${w.process}]`).join('\n');
            return `Couldn't find a window matching "${windowHint}", Sir. Open windows:\n${listing || '(none)'}`;
        }
    }
    const windowTitle = resolvedWindow?.title;
    const isCorrecting = isDissatisfactionQuery(userInput);

    if (!isCorrecting && isShortLabel) {
        const known = findKnownElement(elementKey, windowTitle, windows);
        if (known) {
            const { x, y } = adjustForWindowMovement(known, windows);
            // performMouseClick is a raw hardware click at a screen coordinate — it
            // has no idea which window "owns" that pixel, so whatever's actually
            // topmost there receives the click. Two windows overlapping the same
            // screen region (observed: Firefox and VS Code both near-fullscreen)
            // means a perfectly correct coordinate for Firefox still lands on VS
            // Code if VS Code happens to be in front. Bring the target window
            // forward first so the coordinate is guaranteed to hit the right app.
            const focusTitle = windowTitle || known.windowTitle;
            if (focusTitle) await focusWindowAndSettle(focusTitle);
            await performMouseClick(x, y);
            lastUIClickAttempt = { name: elementKey, x, y, timestamp: Date.now() };
            const movedNote = (x !== known.x || y !== known.y) ? ' — re-anchored, its window moved since I last clicked it' : '';
            return `Clicked "${description}" at (${x}, ${y}), Sir — remembered position${windowTitle ? ` in "${windowTitle}"` : ''}${movedNote}.`;
        }
    }

    let elements = await getUIElementTree(resolvedWindow?.process, windowTitle);
    if (elements.length === 0) {
        // Some apps (Firefox especially) lazily activate their accessibility
        // engine and return nothing on a cold first query — one retry covers it.
        await new Promise((r) => setTimeout(r, 400));
        elements = await getUIElementTree(resolvedWindow?.process, windowTitle);
    }
    if (elements.length === 0) {
        return `No accessible elements found${windowTitle ? ` in "${windowTitle}"` : ''} even after retrying, Sir — this app may not expose an accessibility tree. Call capture_screen and estimate coordinates instead, or ask the user to teach the position.`;
    }

    // A virtualized list (Stremio's catalog, long scrollable menus, etc.) reports
    // accessibility elements for rows that are scrolled far out of view — clicking
    // their real coordinates hits whatever's actually on-screen there instead,
    // silently doing nothing useful. Reject anything not inside a currently open,
    // non-minimized window's bounds before it's even eligible to be picked.
    const onScreen = elements.filter((el) => windows.some((w) =>
        !w.minimized && w.x !== null && w.y !== null && w.w !== null && w.h !== null &&
        el.x >= w.x && el.x <= w.x + w.w && el.y >= w.y && el.y <= w.y + w.h));

    let best: IUIAutomationElement | null = null;
    let bestScore = 0;
    for (const el of onScreen) {
        const score = scoreElementNameMatch(el.name, description);
        if (score > bestScore) { bestScore = score; best = el; }
    }

    // Below this, the match is coincidental word overlap rather than a real hit —
    // accepting it anyway means silently clicking the wrong thing instead of telling
    // the caller to look at the actual element list (observed: "back/previous
    // navigation button" weakly matching an unrelated movie title and clicking it).
    const MIN_ACCEPTABLE_SCORE = 25;
    if (!best || bestScore < MIN_ACCEPTABLE_SCORE) {
        const listing = onScreen.slice(0, 40).map((el) => `- "${el.name}" [${el.type}]`).join('\n');
        return `Couldn't find a confident match for "${description}"${windowTitle ? ` in "${windowTitle}"` : ''}, Sir. On-screen elements:\n${listing}`;
    }

    // Anchor to whichever window this element actually lives in — resolvedWindow
    // if the caller named one, otherwise whichever open window's bounds contain
    // the click point — so a future click still lands correctly even if nobody
    // ever tells click_element which window it's in.
    const anchorWindow = resolvedWindow || findWindowContainingPoint(best.x, best.y, windows);
    // Same reasoning as the remembered-position path above: raise the target window
    // before clicking so an overlapping window on top doesn't steal the click.
    if (anchorWindow?.title) await focusWindowAndSettle(anchorWindow.title);
    await performMouseClick(best.x, best.y);
    if (isShortLabel) {
        saveUIElement(elementKey, best.x, best.y, undefined, anchorWindow?.title, anchorWindow?.x ?? undefined, anchorWindow?.y ?? undefined);
    }
    lastUIClickAttempt = { name: elementKey, x: best.x, y: best.y, timestamp: Date.now() };
    return `Clicked "${best.name}" at (${best.x}, ${best.y})${windowTitle ? ` in "${windowTitle}"` : ''}, Sir — matched "${description}".`;
}

async function getUIElementTree(processName?: string, windowTitle?: string): Promise<IUIAutomationElement[]> {
    const scriptPath = path.join(BASE_DIR, 'scripts', 'get-ui-elements.ps1');
    try {
        const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath];
        if (processName) args.push('-ProcessName', processName);
        if (windowTitle) args.push('-WindowTitle', windowTitle);
        const { stdout } = await execFilePromise('powershell', args, { windowsHide: true, timeout: 15000, maxBuffer: 10 * 1024 * 1024 });
        const parsed = safeJsonParse(stdout.trim());
        return Array.isArray(parsed) ? parsed : [];
    } catch (e: any) {
        console.error(chalk.red(`[UI Automation]: query failed: ${e.message}`));
        return [];
    }
}

// Reads the real URL out of a browser's own address bar via UI Automation
// (see get-browser-url.ps1) instead of guessing from a screenshot. This is
// what makes "summarize this page" work for a page the user navigated to
// themselves — JARVIS never recorded a URL for it via open_url, so without
// this the only option would be OCR-ing the visible screen.
async function getActiveBrowserUrl(): Promise<{ url: string; title: string; process: string } | null> {
    const scriptPath = path.join(BASE_DIR, 'scripts', 'get-browser-url.ps1');
    try {
        const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath];
        const { stdout } = await execFilePromise('powershell', args, { windowsHide: true, timeout: 10000 });
        const parsed = safeJsonParse(stdout.trim());
        if (parsed && typeof parsed.url === 'string' && parsed.url.trim().length > 0) {
            return { url: parsed.url.trim(), title: parsed.title || '', process: parsed.process || '' };
        }
        return null;
    } catch (e: any) {
        console.error(chalk.yellow(`[Browser URL]: query failed: ${e.message}`));
        return null;
    }
}

// --- Input recording (click/keystroke observation for teaching) ---
// OFF by default, only starts when explicitly toggled on from the UI. Scoped to
// whichever app was in focus at start time (the recorder script itself filters
// events to that app — nothing from other windows ever reaches this process).
// Deliberately in-memory only: never written to disk, capped ring buffer, cleared
// on stop/restart. This is for "what did the user just click/type" in-session
// learning context, not a persistent log.
interface IInputEvent {
    type: 'click' | 'key';
    x?: number;
    y?: number;
    key?: string;
    app: string;
    t: number;
}

let inputRecorderProcess: ChildProcess | null = null;
let inputRecorderTargetApp = '';
let recordedInputEvents: IInputEvent[] = [];
const MAX_RECORDED_INPUT_EVENTS = 300;

function isInputRecordingActive(): boolean {
    return inputRecorderProcess !== null;
}

function startInputRecording(targetApp: string): { started: boolean; targetApp: string } {
    if (inputRecorderProcess) {
        return { started: true, targetApp: inputRecorderTargetApp };
    }
    const scriptPath = path.join(BASE_DIR, 'scripts', 'input-recorder.ps1');
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath];
    if (targetApp) args.push('-TargetApp', targetApp);

    const proc = spawn('powershell', args, { windowsHide: true });
    inputRecorderTargetApp = targetApp;
    recordedInputEvents = [];

    let buffer = '';
    proc.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            const parsed = safeJsonParse(trimmed);
            if (parsed && parsed.type) {
                recordedInputEvents.push(parsed);
                if (recordedInputEvents.length > MAX_RECORDED_INPUT_EVENTS) {
                    recordedInputEvents.shift();
                }
            }
        }
    });
    proc.on('exit', () => {
        if (inputRecorderProcess === proc) inputRecorderProcess = null;
    });
    proc.on('error', (e) => {
        console.error(chalk.red(`[Input Recorder]: process error: ${e.message}`));
        if (inputRecorderProcess === proc) inputRecorderProcess = null;
    });

    inputRecorderProcess = proc;
    console.log(chalk.cyan(`[Input Recorder]: Started, scoped to "${targetApp || 'any app'}"`));
    return { started: true, targetApp };
}

function stopInputRecording(): void {
    if (inputRecorderProcess) {
        inputRecorderProcess.kill();
        inputRecorderProcess = null;
        console.log(chalk.cyan(`[Input Recorder]: Stopped`));
    }
}

// Turns the raw event stream into a compact, readable summary for the model —
// consecutive keys collapse into a typed word so it reads as "typed 'lofi'"
// rather than four separate single-character lines.
function summarizeRecentInput(maxEvents: number = 60): string {
    if (recordedInputEvents.length === 0) return 'No input has been observed yet.';

    const recent = recordedInputEvents.slice(-maxEvents);
    const lines: string[] = [];
    let currentWord = '';

    const flushWord = () => {
        if (currentWord) {
            lines.push(`Typed "${currentWord}"`);
            currentWord = '';
        }
    };

    for (const evt of recent) {
        if (evt.type === 'click') {
            flushWord();
            lines.push(`Clicked at (${evt.x}, ${evt.y}) in ${evt.app}`);
        } else if (evt.type === 'key') {
            if (evt.key && evt.key.length === 1) {
                currentWord += evt.key;
            } else {
                flushWord();
                lines.push(`Pressed ${evt.key} in ${evt.app}`);
            }
        }
    }
    flushWord();
    return lines.join('\n');
}

function loadAppPaths(): Record<string, string> {
    if (fs.existsSync(APP_PATHS_FILE)) {
        try {
            return JSON.parse(fs.readFileSync(APP_PATHS_FILE, 'utf-8'));
        } catch (e) {
            return {};
        }
    }
    return {};
}

// Classic edit distance — used only to catch a near-miss spelling of an app name
// that's already been correctly learned (e.g. "streamio" vs "stremio", a real
// mis-transcription observed live). Inputs here are always short app-name-sized
// strings, so the O(n*m) table is negligible.
function levenshteinDistance(a: string, b: string): number {
    const dp: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 0; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            dp[i][j] = a[i - 1] === b[j - 1]
                ? dp[i - 1][j - 1]
                : 1 + Math.min(dp[i - 1][j - 1], dp[i - 1][j], dp[i][j - 1]);
        }
    }
    return dp[a.length][b.length];
}

// A one-off mis-transcription of an app name (voice input or the model's own
// spelling) used to silently create a brand-new, empty dictionary slot instead of
// reusing an already-correct entry — observed live: "Stremio" got heard/typed as
// "streamio", which had no saved path, so it went through Discovery Mode again and
// ended up saving an unrelated process's path under the new misspelled key while a
// perfectly correct "stremio" entry sat right next to it unused. Before treating a
// name as never-seen-before, check whether it's a near-miss of an app that's
// ALREADY been correctly learned, and reuse that one instead.
function findSimilarSavedAppKey(appKey: string, appPaths: Record<string, string>): string | null {
    if (appPaths[appKey]) return null; // exact match already handled by the caller
    let best: string | null = null;
    let bestDist = Infinity;
    for (const known of Object.keys(appPaths)) {
        const dist = levenshteinDistance(appKey, known);
        // Scaled to the shorter name so "vs"-style 2-letter keys aren't matched by
        // anything, while longer names ("streamio"/"stremio") tolerate 1-2 edits.
        const threshold = Math.max(1, Math.floor(Math.min(appKey.length, known.length) * 0.25));
        if (dist > 0 && dist <= threshold && dist < bestDist) { best = known; bestDist = dist; }
    }
    return best;
}

function saveAppPath(app: string, path: string) {
    const paths = loadAppPaths();
    paths[app.toLowerCase()] = path;
    fs.writeFileSync(APP_PATHS_FILE, JSON.stringify(paths, null, 2));
}

// Fuzzy-matches a running process by name (catches an app that's already open under a process
// name we don't have a hardcoded mapping for, e.g. "stremio" -> stremio-shell-ng.exe). Only
// alphanumeric characters survive into the PowerShell -match regex, so this is injection-safe
// regardless of what the user/model passed as the app name.
async function findRunningProcessFuzzy(appName: string): Promise<{ processName: string; path: string } | null> {
    const needle = appName.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!needle) return null;
    try {
        const { stdout } = await execPromise(
            `powershell -NoProfile -Command "Get-Process | Where-Object { ($_.ProcessName -replace '[^a-zA-Z0-9]','').ToLower() -match '${needle}' -and $_.Path } | Select-Object -First 1 ProcessName, Path | ConvertTo-Json -Compress"`,
            { timeout: 10000 }
        );
        const match = safeJsonParse(stdout.trim());
        if (match?.ProcessName && match?.Path) {
            return { processName: match.ProcessName, path: match.Path };
        }
    } catch { /* no matching process running - not an error */ }
    return null;
}

// Finds an installed-but-not-currently-running app by fuzzy name match: Start Menu shortcuts
// first (fast, and resolves to the *intended* launch target rather than a random exe in the
// install folder), then a bounded scan of common per-user/system install directories. Same
// injection-safe sanitized-needle approach as findRunningProcessFuzzy.
async function findInstalledAppPath(appName: string): Promise<string | null> {
    const needle = appName.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!needle) return null;

    try {
        const shortcutCmd = `powershell -NoProfile -Command "$shell = New-Object -ComObject WScript.Shell; $roots = @(\\"$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\", \\"$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\"); $match = Get-ChildItem -Path $roots -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | Where-Object { ($_.BaseName -replace '[^a-zA-Z0-9]','').ToLower() -match '${needle}' } | Select-Object -First 1; if ($match) { $shell.CreateShortcut($match.FullName).TargetPath }"`;
        const { stdout: shortcutTarget } = await execPromise(shortcutCmd, { timeout: 15000 });
        const targetPath = shortcutTarget.trim();
        if (targetPath && fs.existsSync(targetPath)) return targetPath;
    } catch { /* fall through to directory scan */ }

    try {
        const scanCmd = `powershell -NoProfile -Command "$roots = @(\\"$env:LOCALAPPDATA\\Programs\\", $env:ProgramFiles, \\"\${env:ProgramFiles(x86)}\\"); Get-ChildItem -Path $roots -Filter '*.exe' -Recurse -Depth 3 -ErrorAction SilentlyContinue | Where-Object { ($_.BaseName -replace '[^a-zA-Z0-9]','').ToLower() -match '${needle}' } | Select-Object -First 1 -ExpandProperty FullName"`;
        const { stdout: scanned } = await execPromise(scanCmd, { timeout: 25000 });
        const foundPath = scanned.trim();
        if (foundPath && fs.existsSync(foundPath)) return foundPath;
    } catch { /* genuinely not found */ }

    return null;
}

async function enterAppDiscoveryMode(app: string): Promise<string> {
    const baseline = await getRunningProcessIds();
    discoveryState = { 
        app, 
        baseline, 
        active: true, 
        candidates: [] 
    };
    
    const startTime = Date.now();
    const watchInterval = setInterval(async () => {
        if (!discoveryState.active || Date.now() - startTime > 45000) {
            clearInterval(watchInterval);
            return;
        }

        const currentIds = await getRunningProcessIds();
        const newIds = currentIds.filter(id => !discoveryState.baseline.includes(id));
        
        for (const id of newIds) {
            const info = await getProcessInfo(id);
            if (info && !discoveryState.candidates.some(c => c.path === info.path)) {
                discoveryState.candidates.push(info);
                console.log(chalk.magenta(`[Discovery]: Candidate found: ${info.name}`));
            }
        }
    }, 2000);

    return `I couldn't find ${app} automatically. I've entered Discovery Mode. Please open the application manually now, and select it from the panel on your screen, Sir.`;
}

function getToolDefinitions() {
    return [
        {
            type: "function",
            function: {
                name: "check_emails",
                description: "Check for new/unread emails in the user's inbox",
                parameters: {
                    type: "object",
                    properties: {
                        count: { type: "number", description: "Number of emails to retrieve (default 5)" }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "manage_applications",
                description: "Launch, install, or close a Windows application or browser installed on this PC — not limited to the examples below. It works for ANY installed app by name (e.g. 'chrome', 'firefox', 'edge', 'brave', 'spotify', 'discord', 'notepad', 'vscode', 'calculator', or any other app/game already on the system, like 'stremio', 'steam', 'obs'): it checks a remembered path, then PATH, then actively searches for it. Use this — not web_search/open_url — whenever the user says 'open/launch/start the X app' or 'close X', even if you don't recognize the app name; only fall back to web_search if this comes back saying it couldn't find the app.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["launch", "close", "install"] },
                        app: { type: "string", description: "The app or browser name exactly as the user said it (e.g. 'chrome', 'firefox', 'edge', 'brave', 'spotify', 'discord', 'notepad', 'vscode', 'calculator', 'browser', or any other installed app name)" },
                        url: { type: "string", description: "URL to open if launching a browser" }
                    },
                    required: ["action", "app"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "spotify_play",
                description: "Search Spotify for any song, artist, playlist, genre, mood, or random music and start playing it immediately. Pass the exact requested genre or keyword (e.g. 'vibe coding', 'coding music', 'lofi', 'synthwave', 'random playlist'). Only use a saved favorite if the user explicitly says 'my favorite'. If the user mentions 'liked songs' (their real Spotify Liked Songs library, not a search result), keep the word 'playlist' in the query if they said it (e.g. 'my liked songs playlist' -> plays continuously through the whole library) — only pass a phrase like 'a random song on my liked songs' when they explicitly want just ONE track, not the whole thing.",
                parameters: {
                    type: "object",
                    properties: {
                        query: { type: "string", description: "The exact song, artist, genre, or playlist query to play, keeping words like 'playlist' or 'a random song' intact (e.g. 'vibe coding', 'coding music', 'lofi', 'synthwave', 'random playlist', 'my liked songs playlist', 'a random song on my liked songs')" },
                        type: { type: "string", enum: ["song", "artist", "playlist"], description: "What kind of Spotify result to play (default 'playlist' for genres/vibes)" }
                    },
                    required: ["query"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "spotify_control",
                description: "Control Spotify playback: play, pause, resume, toggle playback, skip to next track, or go to previous track. Use this whenever the user says 'play', 'pause', 'resume', 'press play', 'click play', 'it is not playing', 'start playing', 'skip', or 'next song'.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["play", "pause", "resume", "play_pause", "next", "previous"], description: "Which playback action to trigger" }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "set_volume",
                description: "Set the system audio volume level",
                parameters: {
                    type: "object",
                    properties: {
                        level: { type: "number", description: "Volume level from 0 to 100" }
                    },
                    required: ["level"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "web_search",
                description: "Search the web for real-time information, links, weather, news, or facts",
                parameters: {
                    type: "object",
                    properties: {
                        query: { type: "string", description: "The search query" }
                    },
                    required: ["query"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "read_web_page",
                description: "Fetch and read the full text from an HTTP/HTTPS webpage URL. Omit the url (or pass 'page'/'this'/'current') to read whatever page the user currently has open in their browser — this reads the REAL URL straight from the browser's own address bar via UI Automation, so it works even for a page the user navigated to themselves that JARVIS never opened. Falls back to OCR-ing the visible screen only if no browser tab can be read. Do NOT pass screenshot paths or local files to this tool.",
                parameters: {
                    type: "object",
                    properties: {
                        url: { type: "string", description: "The full HTTP/HTTPS URL of the webpage to fetch" }
                    },
                    required: ["url"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "remember_fact",
                description: "Save a fact, user preference, or recent action outcome to persistent long-term memory across sessions",
                parameters: {
                    type: "object",
                    properties: {
                        topic: { type: "string", description: "Topic or category for the memory (e.g., 'spotify', 'user_preference', 'general')" },
                        fact: { type: "string", description: "The specific fact or action detail to remember" }
                    },
                    required: ["topic", "fact"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "recall_fact",
                description: "Recall remembered facts, user preferences, or past actions from memory. Pass 'all' or leave blank to see recent memories.",
                parameters: {
                    type: "object",
                    properties: {
                        topic: { type: "string", description: "Topic to search for, or 'all'/'recent' to retrieve recent memories" }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "capture_screen",
                description: "Capture the user's screen and extract visible text via OCR if no visual frame is already attached to your message."
            }
        },
        {
            type: "function",
            function: {
                name: "recall_recent_input",
                description: "See a summary of the clicks and keystrokes the user has performed since input recording was turned on (via the RECORD toggle in the UI) — e.g. 'Clicked at (270, 41) in Spotify', 'Typed \"lofi\"'. Use this when the user is showing/teaching you something by clicking and typing, to learn what they did. Returns a message saying recording is off if it hasn't been enabled."
            }
        },
        {
            type: "function",
            function: {
                name: "click_element",
                description: "Find and click something by plain description in ONE call — e.g. 'the search bar', 'the Google bookmark', 'the close button'. This handles picking the right window (including 'left'/'right' by screen position, or an app name) AND finding the matching element internally, remembers the position for next time, and retries automatically if an app's accessibility info isn't ready yet. USE THIS FIRST for any 'click X' request instead of manually chaining list_windows + inspect_ui_elements + ui_click — that manual chain is slow and easy to loop on. Only fall back to inspect_ui_elements/ui_click yourself if this reports it couldn't find a match.",
                parameters: {
                    type: "object",
                    properties: {
                        description: { type: "string", description: "Plain description of what to click, e.g. 'search bar', 'Google bookmark', 'close button'" },
                        window: { type: "string", description: "Optional: which window — an app/process name (e.g. 'firefox', 'chrome'), a window title substring, or a position word ('left', 'right') when the user described it that way (e.g. 'the left browser'). Omit to use whatever window is currently in focus." }
                    },
                    required: ["description"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "list_windows",
                description: "See EVERY visible top-level window on the desktop right now — normal app windows, the Windows taskbar, minimized apps — each with its title, owning process, and exact screen position/size. Use this whenever the user refers to a window by position or description instead of naming the app directly (e.g. 'the left browser', 'the other Chrome window', 'my file explorer'), asks what they have open, or wants to interact with the taskbar/start menu/system tray. Once you've identified the right window from this list, pass its exact title as 'windowTitle' to inspect_ui_elements."
            }
        },
        {
            type: "function",
            function: {
                name: "inspect_ui_elements",
                description: "Get the EXACT positions and names of clickable elements in a specific window via Windows accessibility APIs — this is real coordinate data, not a guess. Call this BEFORE ui_click whenever the target element has no remembered position yet, instead of estimating pixels from a screenshot. Returns an empty list for apps with limited accessibility support (e.g. Spotify/Electron apps sometimes) — if empty, fall back to asking the user to teach the position by clicking on a screenshot.",
                parameters: {
                    type: "object",
                    properties: {
                        app: { type: "string", description: "Process name of the app to inspect, e.g. 'Spotify', 'chrome', 'notepad'. Ignored if windowTitle is also given. Omit both to inspect whatever window currently has focus." },
                        windowTitle: { type: "string", description: "Exact or partial window title to target — REQUIRED when there's more than one window that could match (e.g. two browser windows), or to target something with no useful process name like 'Taskbar' (get this list from list_windows first). Takes priority over 'app'." }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "ui_click",
                description: "Click at specific screen coordinates (X, Y) that you locate by looking at the attached screenshot or from inspect_ui_elements. Always also pass 'name' — a short label for the element (e.g. 'spotify search bar', 'liked songs sidebar item'). If that name was clicked before IN THE SAME WINDOW, its remembered position is used automatically (more reliable than re-guessing from pixels); otherwise your x/y guess is saved under that name for next time.",
                parameters: {
                    type: "object",
                    properties: {
                        x: { type: "number", description: "X pixel coordinate from the screenshot (used if this named element hasn't been learned yet)" },
                        y: { type: "number", description: "Y pixel coordinate from the screenshot (used if this named element hasn't been learned yet)" },
                        name: { type: "string", description: "Short stable label for this UI element so its position is remembered and reused, e.g. 'spotify search bar'" },
                        windowTitle: { type: "string", description: "The exact window title this element belongs to (from list_windows/inspect_ui_elements) — pass this whenever more than one window of the same app could exist, so a remembered position from a DIFFERENT window of the same app is never reused by mistake." }
                    },
                    required: ["x", "y"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "ui_type",
                description: "Type text into the currently focused element",
                parameters: {
                    type: "object",
                    properties: {
                        text: { type: "string" }
                    },
                    required: ["text"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "get_system_info",
                description: "Get current local time, date, system status, or world clock time for any city/timezone (e.g. 'New York', 'Tokyo', 'London', 'Paris')",
                parameters: {
                    type: "object",
                    properties: {
                        type: { type: "string", enum: ["time", "date", "full"] },
                        location: { type: "string", description: "City or region name if requesting time for a specific place (e.g. 'New York', 'London', 'Tokyo')" }
                    },
                    required: ["type"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "open_url",
                description: "Open a URL in the user's default web browser. Use this when the user says 'open 3', 'open result 2', 'open that link', etc. Look up the URL from the most recent search results by number, or use a direct URL if provided.",
                parameters: {
                    type: "object",
                    properties: {
                        url: { type: "string", description: "The full URL to open in the browser" }
                    },
                    required: ["url"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "view_file",
                description: "Read the contents of a file with line numbers. Use this before editing code to verify line numbers and exact content.",
                parameters: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Relative or absolute path to the file" },
                        start_line: { type: "number", description: "Optional 1-indexed starting line number" },
                        end_line: { type: "number", description: "Optional 1-indexed ending line number" }
                    },
                    required: ["path"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "write_to_file",
                description: "Create or overwrite a file with given content. Auto-creates any parent directories.",
                parameters: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Path to the file to create" },
                        content: { type: "string", description: "Complete content to write to the file" },
                        overwrite: { type: "boolean", description: "Whether to overwrite if file already exists (default: true)" }
                    },
                    required: ["path", "content"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "replace_file_content",
                description: "Surgically edit an existing file by replacing an exact block of target content with replacement content.",
                parameters: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Path to the file to edit" },
                        target_content: { type: "string", description: "The exact matching text/lines in the file to replace" },
                        replacement_content: { type: "string", description: "The new replacement text/lines" }
                    },
                    required: ["path", "target_content", "replacement_content"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "run_command",
                description: "Execute a PowerShell/terminal command (e.g. npm test, npm run build, git status, pytest, python). Captures stdout, stderr, and exit codes.",
                parameters: {
                    type: "object",
                    properties: {
                        command: { type: "string", description: "The shell command line to execute" },
                        cwd: { type: "string", description: "Optional working directory (defaults to workspace root)" }
                    },
                    required: ["command"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "grep_search",
                description: "Search for text or regex patterns across codebase files.",
                parameters: {
                    type: "object",
                    properties: {
                        query: { type: "string", description: "The search string or regex pattern" },
                        path: { type: "string", description: "Optional directory to search within" },
                        is_regex: { type: "boolean", description: "Whether query is a regular expression" }
                    },
                    required: ["query"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "find_by_name",
                description: "Find files and directories by glob pattern (e.g. *.ts, *test*, *.py).",
                parameters: {
                    type: "object",
                    properties: {
                        pattern: { type: "string", description: "Glob pattern to match files" },
                        search_dir: { type: "string", description: "Optional directory to search within" }
                    },
                    required: ["pattern"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "list_dir",
                description: "List files and subdirectories inside a directory.",
                parameters: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Optional directory path (defaults to workspace root)" }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "learn_skill",
                description: "Save a new custom multi-step skill/macro workflow that can be executed later by name.",
                parameters: {
                    type: "object",
                    properties: {
                        name: { type: "string", description: "Name of the skill (e.g. 'morning_routine', 'start_dev', 'deploy_staging')" },
                        description: { type: "string", description: "Description of what this skill does" },
                        steps: {
                            type: "array",
                            description: "List of tool actions to execute sequentially",
                            items: {
                                type: "object",
                                properties: {
                                    tool: { type: "string", description: "Tool name (e.g. run_command, spotify_play, open_url, manage_applications)" },
                                    args: { type: "object", description: "Arguments for the tool" }
                                },
                                required: ["tool", "args"]
                            }
                        }
                    },
                    required: ["name", "description", "steps"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "run_skill",
                description: "Execute a previously learned custom skill/macro by name.",
                parameters: {
                    type: "object",
                    properties: {
                        name: { type: "string", description: "Name of the skill to execute" }
                    },
                    required: ["name"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "learn_rule",
                description: "Save a permanent behavioral or coding guideline/preference that JARVIS will always follow in future tasks.",
                parameters: {
                    type: "object",
                    properties: {
                        rule: { type: "string", description: "The specific rule or guideline to remember and follow" },
                        category: { type: "string", description: "Category: 'coding', 'behavior', 'safety', or 'general'" }
                    },
                    required: ["rule"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "forget_memory",
                description: "Delete or forget a specific remembered fact, rule, or skill by topic, rule text, or ID.",
                parameters: {
                    type: "object",
                    properties: {
                        target: { type: "string", description: "The topic, rule snippet, or ID of the memory to remove" }
                    },
                    required: ["target"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "focus_window",
                description: "Bring an already-open window to the front, restoring it first if it's minimized. Use this for 'open/switch to/bring back the X window' whenever list_windows or manage_applications shows that app is already running (even minimized) — do NOT use manage_applications to relaunch something that's already open, that starts a pointless second instance instead of just restoring the existing one. Also use this before send_hotkey, since hotkeys go to whatever window currently has focus.",
                parameters: {
                    type: "object",
                    properties: {
                        windowTitle: { type: "string", description: "Exact or partial window title, from list_windows (e.g. 'Spotify Premium', 'the left browser's title'). Preferred over 'app' when you already have the title." },
                        app: { type: "string", description: "Process/app name if you don't have the exact window title (e.g. 'spotify', 'chrome', 'discord')." }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "send_hotkey",
                description: "Send a keyboard shortcut to whichever window currently has focus — e.g. 'ctrl+tab' / 'ctrl+shift+tab' to switch browser tabs, 'ctrl+w' to close a tab, 'ctrl+t' for a new tab, 'alt+tab' to switch windows, 'escape'. ALWAYS call focus_window first to make sure the RIGHT window is focused (e.g. 'the left browser') before sending — this sends to whatever already has focus, not to a window you merely mention.",
                parameters: {
                    type: "object",
                    properties: {
                        keys: { type: "string", description: "Key combo as modifier+modifier+key, e.g. 'ctrl+tab', 'ctrl+shift+tab', 'alt+tab', 'ctrl+w', 'ctrl+t', 'escape', 'f5'" }
                    },
                    required: ["keys"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "scroll",
                description: "Scroll up or down. Use this for ANY 'scroll down'/'scroll up'/'scroll down to X' request — mouse-wheel scrolling follows the CURSOR POSITION, not keyboard focus, so pass 'x'/'y' pointing inside the specific scrollable panel you want to move (e.g. a nested sources list inside a larger page) whenever the page has more than one scrollable area; omit them only to scroll at wherever the cursor already is. After scrolling, call capture_screen to see what's now visible before deciding the next step — do NOT assume the target became visible.",
                parameters: {
                    type: "object",
                    properties: {
                        direction: { type: "string", enum: ["up", "down"] },
                        amount: { type: "number", description: "Roughly how many wheel notches to scroll (default 3). Use a larger number, e.g. 10-15, for 'scroll down until you see X' when X could be far down the page." },
                        x: { type: "number", description: "Screen X to position the cursor at before scrolling, from a screenshot or inspect_ui_elements" },
                        y: { type: "number", description: "Screen Y to position the cursor at before scrolling, from a screenshot or inspect_ui_elements" }
                    },
                    required: ["direction"]
                }
            }
        }
    ];
}

async function executeCheckEmails(args: any): Promise<string> {
    const config = loadConfig();
    if (!config.email || !config.email.password) return "Email settings not configured.";
    const { count = 5 } = args;
    const client = new ImapFlow({
        host: config.email.host, port: config.email.port, secure: config.email.secure,
        auth: { user: config.email.user, pass: config.email.password }, logger: false
    });
    try {
        await client.connect();
        const lock = await client.getMailboxLock('INBOX');
        try {
            const messages = [];
            for await (const message of client.fetch({ seen: false }, { envelope: true })) {
                messages.push(message);
                if (messages.length >= count) break;
            }
            if (messages.length === 0) return "No unread emails.";
            let output = `You have ${messages.length} unread emails:\n`;
            messages.reverse().forEach((msg, index) => {
                const env = msg.envelope;
                if (env) output += `${index + 1}. ${env.subject} from ${env.from?.[0]?.name || env.from?.[0]?.address}\n`;
            });
            return output;
        } finally { lock.release(); }
    } catch (e: any) { return `Error: ${e.message}`; } finally { await client.logout(); }
}

async function executeManageApplications(args: any): Promise<string> {
    const { action, app, url } = args;
    const appPaths = loadAppPaths();
    const appKey = app.toLowerCase();
    
    if (action === 'install') {
        const appIds: any = { 'spotify': 'Spotify.Spotify', 'chrome': 'Google.Chrome', 'discord': 'Discord.Discord' };
        const appId = appIds[appKey] || app;
        try {
            await execPromise(`winget install --id ${appId} --silent --accept-package-agreements --accept-source-agreements`);
            return `Installation of ${app} initiated, Sir.`;
        } catch (e: any) { return `Failed: ${e.message}`; }
    }

    if (action === 'launch') {
        // Recorded up front, on intent rather than confirmed success — even if the
        // specific launch path fails through to Discovery Mode, the user's NEXT
        // message is still about this app, not a random unrelated one. See
        // lastFocusedApp's declaration for why this exists.
        lastFocusedApp = { name: app, timestamp: Date.now() };
        const appMappings: any = {
            'calculator': 'calc.exe', 'notepad': 'notepad.exe', 'chrome': 'chrome.exe',
            'firefox': 'firefox.exe', 'edge': 'msedge.exe', 'spotify': 'spotify.exe',
            'discord': 'discord.exe', 'vscode': 'code.exe', 'hwinfo': 'HWiNFO64.exe'
        };
        const executable = appMappings[appKey] || app;

        // If it's already running (even minimized), restore/focus it instead of
        // spawning a pointless second instance — this is exactly what "open the
        // Spotify window" needs when Spotify is already open but minimized, and
        // what previously fell through to a launch attempt that could fail and
        // trigger Discovery Mode for an app that was never actually missing.
        if (!url) {
            // Known apps get an exact process-name check; anything else gets a fuzzy live-process
            // search instead of skipping the "already open" check entirely just because it isn't
            // in the hardcoded map (that used to mean an unlisted-but-running app got a pointless
            // second instance launched instead of being focused).
            const expectedProcess = APP_PROCESS_NAMES[appKey] || (await findRunningProcessFuzzy(appKey))?.processName;
            const windows = await getOpenWindows();
            let alreadyOpen = expectedProcess ? windows.find(w => w.process.toLowerCase() === expectedProcess.toLowerCase()) : undefined;

            // A one-letter mis-transcription ("streamio" vs the real "Stremio" window)
            // survives the substring/regex matching above completely intact — a
            // missing/extra letter breaks a contiguous substring match, so
            // findRunningProcessFuzzy finds nothing and this looked like the app
            // genuinely wasn't running. Observed live: the model kept re-attempting
            // "open Streamio" in a loop because it could never see the already-open
            // "Stremio" window as a match. Near-miss spelling against each window's
            // own app name (its title's first word, e.g. "Stremio" out of "Stremio -
            // Freedom to Stream") catches exactly this, the same way
            // findSimilarSavedAppKey does for saved paths.
            if (!alreadyOpen) {
                const threshold = Math.max(1, Math.floor(appKey.length * 0.25));
                alreadyOpen = windows.find((w) => {
                    const firstWord = (w.title.split(/[\s\-–—|:]+/)[0] || w.title).toLowerCase();
                    return firstWord.length > 2 && levenshteinDistance(appKey, firstWord) <= threshold;
                });
            }

            if (alreadyOpen) {
                const focusResult = await focusWindow(alreadyOpen.title);
                if (focusResult.focused) {
                    return `${app} was already running${alreadyOpen.minimized ? ' (minimized)' : ''} — brought it to the front, Sir.`;
                }
            }
        }

        try {
            if (url) {
                const targetUrl = url.startsWith('http') ? url : 'https://' + url;
                await openInBrowser(targetUrl);
                return `Launched ${app} to ${targetUrl}`;
            }
            const similarKey = findSimilarSavedAppKey(appKey, appPaths);
            if (appPaths[appKey] || similarKey) {
                const p = appPaths[appKey] || appPaths[similarKey!];
                if (p.endsWith(':')) await execPromise(`start ${p}`);
                else await execPromise(`powershell -Command "Start-Process '${p}'"`);
                if (similarKey && !appPaths[appKey]) saveAppPath(app, p); // learn this spelling too, so it's an exact hit next time
                return `Launched ${app} from memory, Sir.`;
            }
            const uris: any = { 'spotify': 'spotify:', 'discord': 'discord:' };
            if (uris[appKey]) {
                await execPromise(`start ${uris[appKey]}`);
                saveAppPath(app, uris[appKey]);
                return `Launched ${app}, Sir.`;
            }
            try {
                await execPromise(`where ${executable}`);
                await execPromise(`powershell -Command "Start-Process '${executable}'"`);
                saveAppPath(app, executable);
                return `Launched ${app}, Sir.`;
            } catch (e) {}

            // Not on PATH either - actively search for it (Start Menu shortcuts, then common
            // install directories) before giving up to the slow "please open it manually" flow.
            const discoveredPath = await findInstalledAppPath(appKey);
            if (discoveredPath) {
                await execPromise(`powershell -Command "Start-Process '${discoveredPath}'"`);
                saveAppPath(app, discoveredPath);
                return `Found and launched ${app}, Sir.`;
            }

            return await enterAppDiscoveryMode(app);
        } catch (e) {
            return await enterAppDiscoveryMode(app);
        }
    }

    if (action === 'close') {
        const closeMappings: Record<string, string[]> = {
            'browser': ['chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi', 'arc'],
            'all browsers': ['chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi', 'arc'],
            'chrome': ['chrome'],
            'google chrome': ['chrome'],
            'firefox': ['firefox'],
            'mozilla firefox': ['firefox'],
            'edge': ['msedge'],
            'msedge': ['msedge'],
            'microsoft edge': ['msedge'],
            'brave': ['brave'],
            'brave browser': ['brave'],
            'opera': ['opera', 'opera_gx'],
            'opera gx': ['opera_gx', 'opera'],
            'vivaldi': ['vivaldi'],
            'arc': ['Arc'],
            'spotify': ['Spotify'],
            'discord': ['Discord'],
            'vscode': ['Code'],
            'code': ['Code'],
            'notepad': ['notepad'],
            'calculator': ['CalculatorApp', 'calc', 'Calculator'],
            'calc': ['CalculatorApp', 'calc', 'Calculator'],
            'hwinfo': ['HWiNFO64', 'HWiNFO32'],
            'stremio': ['stremio-shell-ng', 'stremio-runtime']
        };

        const targetProcesses = closeMappings[appKey] || [appKey.replace(/\.exe$/i, '')];
        const procArray = targetProcesses.map(p => `'${p.toLowerCase()}'`).join(',');

        try {
            await execPromise(`powershell -NoProfile -Command "$names = @(${procArray}); Get-Process | Where-Object { $names -contains $_.ProcessName.ToLower() } | Stop-Process -Force"`);
            return `Closed ${app}, Sir.`;
        } catch (e: any) {
            return `Closed ${app}, Sir.`;
        }
    }

    return `Action ${action} not implemented.`;
}

let spotifyAccessToken: string | null = null;
let spotifyTokenExpiresAt = 0;

interface ISpotifyUserAuth {
    refresh_token: string;
}

function loadSpotifyUserAuth(): ISpotifyUserAuth | null {
    try {
        if (!fs.existsSync(SPOTIFY_USER_AUTH_FILE)) return null;
        const data = fs.readFileSync(SPOTIFY_USER_AUTH_FILE, 'utf8');
        const parsed = safeJsonParse(data);
        return parsed?.refresh_token ? parsed : null;
    } catch {
        return null;
    }
}

function saveSpotifyUserAuth(auth: ISpotifyUserAuth): void {
    fs.writeFileSync(SPOTIFY_USER_AUTH_FILE, JSON.stringify(auth, null, 2), 'utf8');
}

function getSpotifyRedirectUri(): string {
    return `http://127.0.0.1:${PORT}/spotify/callback`;
}

let spotifyUserAccessToken: string | null = null;
let spotifyUserTokenExpiresAt = 0;

// Authorization Code flow (real user login) — separate from the Client Credentials
// token above, which can only search/read public catalog data, not a specific user's
// library. Needed for anything scoped to "my liked songs".
async function getSpotifyUserAccessToken(): Promise<string | null> {
    const config = loadConfig();
    const clientId = config.spotify_client_id;
    const clientSecret = config.spotify_client_secret;
    if (!clientId || !clientSecret) return null;

    if (spotifyUserAccessToken && Date.now() < spotifyUserTokenExpiresAt) return spotifyUserAccessToken;

    const auth = loadSpotifyUserAuth();
    if (!auth?.refresh_token) return null;

    try {
        const response = await axios.post(
            'https://accounts.spotify.com/api/token',
            `grant_type=refresh_token&refresh_token=${encodeURIComponent(auth.refresh_token)}`,
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Authorization': 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
                },
                timeout: 8000
            }
        );
        spotifyUserAccessToken = response.data.access_token;
        spotifyUserTokenExpiresAt = Date.now() + (response.data.expires_in - 60) * 1000;
        // Spotify only issues a new refresh_token sometimes — persist it if it did.
        if (response.data.refresh_token) {
            saveSpotifyUserAuth({ refresh_token: response.data.refresh_token });
        }
        return spotifyUserAccessToken;
    } catch (e) {
        return null;
    }
}

async function getSpotifyAccessToken(): Promise<string | null> {
    const config = loadConfig();
    const clientId = config.spotify_client_id;
    const clientSecret = config.spotify_client_secret;
    if (!clientId || !clientSecret) return null;

    if (spotifyAccessToken && Date.now() < spotifyTokenExpiresAt) return spotifyAccessToken;

    try {
        const response = await axios.post(
            'https://accounts.spotify.com/api/token',
            'grant_type=client_credentials',
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Authorization': 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
                },
                timeout: 8000
            }
        );
        spotifyAccessToken = response.data.access_token;
        spotifyTokenExpiresAt = Date.now() + (response.data.expires_in - 60) * 1000;
        return spotifyAccessToken;
    } catch (e) {
        return null;
    }
}

// Uses the official Spotify Web API (Client Credentials flow) to resolve an exact
// track/artist/playlist URI. Far more reliable than scraping search engine results.
async function searchSpotifyApi(query: string, type: 'track' | 'artist' | 'playlist'): Promise<{ id: string, name?: string } | null> {
    const token = await getSpotifyAccessToken();
    if (!token) return null;
    try {
        const response = await axios.get('https://api.spotify.com/v1/search', {
            params: { q: query, type, limit: type === 'playlist' ? 10 : 5 },
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });

        if (type === 'playlist') {
            const items = (response.data?.playlists?.items || []).filter((p: any) => p && p.id);
            if (items.length > 0) {
                // Pick a random playlist from the top results for variety!
                const randomChoice = items[Math.floor(Math.random() * Math.min(items.length, 5))];
                return { id: randomChoice.id, name: randomChoice.name };
            }
            return null;
        }

        const items = type === 'track' ? response.data?.tracks?.items : response.data?.artists?.items;
        if (items && items.length > 0) {
            return { id: items[0].id, name: items[0].name };
        }
        return null;
    } catch (e) {
        return null;
    }
}

// Fetches tracks from Spotify playlist embed page to force immediate playback of new playlist
async function getPlaylistTracksViaEmbed(playlistId: string): Promise<Array<{ id: string, title?: string }>> {
    try {
        const embedUrl = `https://open.spotify.com/embed/playlist/${playlistId}`;
        const res = await axios.get(embedUrl, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
            timeout: 8000
        });
        const $ = cheerio.load(res.data);
        const script = $('#__NEXT_DATA__').html();
        if (script) {
            const data = JSON.parse(script);
            const trackList = data?.props?.pageProps?.state?.data?.entity?.trackList || [];
            return trackList.map((t: any) => ({
                id: (t.uri || '').replace('spotify:track:', ''),
                title: t.title ? `${t.title} by ${t.subtitle}` : undefined
            })).filter((t: any) => Boolean(t.id));
        }
    } catch (e) {}
    return [];
}

// Artist URIs (spotify:artist:ID) only open the artist page - they don't auto-play.
// Fetching a top track and playing that instead guarantees actual playback.
async function getArtistTopTrackId(artistId: string): Promise<string | null> {
    const token = await getSpotifyAccessToken();
    if (!token) return null;
    try {
        const response = await axios.get(`https://api.spotify.com/v1/artists/${artistId}/top-tracks`, {
            params: { market: 'US' },
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });
        const tracks = response.data?.tracks;
        return tracks && tracks.length > 0 ? tracks[0].id : null;
    } catch (e) {
        return null;
    }
}

async function findSpotifyTrack(query: string): Promise<string | null> {
    try {
        const response = await axios.get(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(`site:open.spotify.com/track ${query}`)}`, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            timeout: 10000
        });
        const $ = cheerio.load(response.data);
        const tracks: string[] = [];
        $('.result__a').each((_, element) => {
            const href = $(element).attr('href') || '';
            const match = href.match(/open\.spotify\.com\/track\/([A-Za-z0-9]+)/i);
            if (match && !tracks.includes(match[1])) tracks.push(match[1]);
        });
        return tracks.length > 0 ? tracks[Math.floor(Math.random() * tracks.length)] : null;
    } catch (e) {
        return null;
    }
}

async function findSpotifyPlaylist(query: string): Promise<string | null> {
    try {
        const response = await axios.get(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(`site:open.spotify.com/playlist ${query}`)}`, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            timeout: 10000
        });
        const $ = cheerio.load(response.data);
        const playlists: string[] = [];
        $('.result__a').each((_, element) => {
            const href = $(element).attr('href') || '';
            const match = href.match(/open\.spotify\.com\/playlist\/([A-Za-z0-9]+)/i);
            if (match && !playlists.includes(match[1])) playlists.push(match[1]);
        });
        return playlists.length > 0 ? playlists[Math.floor(Math.random() * playlists.length)] : null;
    } catch (e) {
        return null;
    }
}

async function findSpotifyArtist(query: string): Promise<string | null> {
    try {
        const response = await axios.get(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(`site:open.spotify.com/artist ${query}`)}`, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            timeout: 10000
        });
        const $ = cheerio.load(response.data);
        const artists: string[] = [];
        $('.result__a').each((_, element) => {
            const href = $(element).attr('href') || '';
            const match = href.match(/open\.spotify\.com\/artist\/([A-Za-z0-9]+)/i);
            if (match && !artists.includes(match[1])) artists.push(match[1]);
        });
        return artists.length > 0 ? artists[0] : null;
    } catch (e) {
        return null;
    }
}

// Resolves the real Spotify.exe path so we can launch it with --uri, which reliably
// focuses/launches the app and starts playback without any window automation.
async function getSpotifyExecutablePath(): Promise<string> {
    const appPaths = loadAppPaths();
    const cached = appPaths['spotify'];
    if (cached && cached.toLowerCase().endsWith('.exe') && fs.existsSync(cached)) return cached;

    const candidates = [
        path.join(process.env.APPDATA || '', 'Spotify', 'Spotify.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Spotify', 'Spotify.exe'),
        path.join(process.env.PROGRAMFILES || '', 'Spotify', 'Spotify.exe'),
        path.join(process.env['PROGRAMFILES(X86)'] || '', 'Spotify', 'Spotify.exe')
    ];
    for (const candidate of candidates) {
        if (candidate && fs.existsSync(candidate)) {
            saveAppPath('spotify', candidate);
            return candidate;
        }
    }
    return '';
}

function toSpotifyUriComponent(text: string): string {
    return encodeURIComponent(text).replace(/'/g, '%27');
}

// RELIABLE PLAYBACK SWITCH: Kill running Spotify, then relaunch with --uri flag.
// On Windows, sending a URI to an already-running Spotify instance only navigates
// the UI — it does NOT interrupt the active audio stream. The only 100% reliable
// way to force a track switch is to restart Spotify.
async function launchSpotifyUri(uri: string): Promise<void> {
    const exePath = await getSpotifyExecutablePath();
    console.log(chalk.cyan(`[Spotify]: Launching URI: ${uri}`));
    try {
        await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Stop-Process -Name Spotify -Force -ErrorAction SilentlyContinue"`, { windowsHide: true });
    } catch (e) {} // Spotify may not be running — that's fine
    await new Promise(r => setTimeout(r, 1200));

    if (exePath) {
        console.log(chalk.cyan(`[Spotify]: Relaunching via exe: ${exePath} --uri=${uri}`));
        await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath '${exePath}' -ArgumentList '--uri=${uri}'"`, { windowsHide: true });
    } else {
        console.log(chalk.cyan(`[Spotify]: Relaunching via protocol handler: ${uri}`));
        await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process '${uri}'"`, { windowsHide: true });
    }
}

// Finds a Spotify Connect device to target for real Web API playback (the desktop
// app registers itself as one automatically whenever it's running).
async function getSpotifyDeviceId(): Promise<string | null> {
    const token = await getSpotifyUserAccessToken();
    if (!token) return null;
    try {
        const res = await axios.get('https://api.spotify.com/v1/me/player/devices', {
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });
        const devices = res.data?.devices || [];
        if (devices.length === 0) return null;
        const active = devices.find((d: any) => d.is_active);
        return (active || devices[0]).id;
    } catch (e: any) {
        // A 403 here almost always means the stored refresh token predates the
        // playback scopes (user-read-playback-state) — re-login at /spotify/login fixes it.
        console.error(chalk.red(`[Spotify]: Device lookup failed (${e.response?.status || ''}): ${e.message}`));
        return null;
    }
}

// Checks what Spotify is ACTUALLY playing against what we told it to play. A play
// call returning 204 only means "Spotify accepted the request" — it does not mean
// playback actually switched (this is exactly how "JARVIS said X but Y is playing"
// keeps happening: every layer so far trusted a non-error response as success).
async function verifySpotifyPlayback(expected: { context_uri?: string; uris?: string[] }, token: string): Promise<boolean> {
    try {
        const res = await axios.get('https://api.spotify.com/v1/me/player/currently-playing', {
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });
        if (!res.data) return false; // 204 No Content — nothing is playing at all
        if (expected.context_uri) return res.data.context?.uri === expected.context_uri;
        if (expected.uris && expected.uris.length > 0) return res.data.item?.uri === expected.uris[0];
        return true;
    } catch (e) {
        return false;
    }
}

// Starts real playback via the official Spotify Web API instead of the
// kill-and-relaunch protocol-handler hack. This is what actually fixes "wrong
// track / no queue" — a context_uri play keeps full playlist context and queue,
// which spotify:track:ID launched through the desktop client does not.
// Returns false (never throws) whenever the caller should fall back to the old
// mechanism — no logged-in user, no reachable Spotify Connect device, OR the play
// call was accepted but playback couldn't be VERIFIED even after one retry.
async function playViaSpotifyWebApi(payload: { context_uri?: string; uris?: string[]; offset?: { position: number } }): Promise<boolean> {
    const token = await getSpotifyUserAccessToken();
    if (!token) return false;

    const deviceId = await getSpotifyDeviceId();
    if (!deviceId) return false;

    const attemptPlay = async () => {
        await axios.put(
            `https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(deviceId)}`,
            payload,
            { headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }, timeout: 8000 }
        );
    };

    try {
        await attemptPlay();
    } catch (e: any) {
        console.error(chalk.red(`[Spotify Web API]: play call failed (${e.response?.status || ''}): ${e.message}`));
        return false;
    }

    // Give Spotify Connect a moment to actually start streaming, then confirm.
    await new Promise(r => setTimeout(r, 1200));
    let verified = await verifySpotifyPlayback(payload, token);

    if (!verified) {
        console.log(chalk.yellow(`[Spotify Web API]: Playback not verified on first attempt, retrying once...`));
        try {
            await attemptPlay();
            await new Promise(r => setTimeout(r, 1200));
            verified = await verifySpotifyPlayback(payload, token);
        } catch (e) {
            verified = false;
        }
    }

    if (verified) {
        console.log(chalk.cyan(`[Spotify Web API]: Playback verified (device ${deviceId})`));
    } else {
        console.error(chalk.red(`[Spotify Web API]: Playback could not be verified after retry — reporting failure instead of a false success.`));
    }
    return verified;
}

let cachedSpotifyUserId: string | null = null;
async function getSpotifyUserId(token: string): Promise<string | null> {
    if (cachedSpotifyUserId) return cachedSpotifyUserId;
    try {
        const res = await axios.get('https://api.spotify.com/v1/me', {
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });
        cachedSpotifyUserId = res.data?.id || null;
        return cachedSpotifyUserId;
    } catch (e) {
        return null;
    }
}

// "Play my liked songs / my liked songs playlist" — continuous playback through
// the whole library, not one random track. Playing a bare track URI (what
// playRandomLikedSong does) has no playlist context, so Spotify's UI shows that
// track's ALBUM instead of the Liked Songs playlist — this is the fix for that.
async function playLikedSongsPlaylist(): Promise<string> {
    const token = await getSpotifyUserAccessToken();
    if (!token) {
        return `I need you to connect your Spotify account first, Sir. Please open http://127.0.0.1:${PORT}/spotify/login in your browser and log in once — after that I'll be able to play your Liked Songs.`;
    }

    const deviceId = await getSpotifyDeviceId();
    if (!deviceId) {
        // No reachable Connect device — usually means Spotify isn't running, or the
        // stored login predates the playback scopes. Still open/focus Spotify to the
        // Liked Songs view rather than just giving up with a text-only reply.
        await launchSpotifyUri('spotify:collection:tracks');
        return "I couldn't find an active Spotify device to control directly, Sir, so I've opened your Liked Songs in Spotify — if this keeps happening, please log in again at http://127.0.0.1:" + PORT + "/spotify/login.";
    }

    // Preferred: Spotify's own "Liked Songs" playlist context — the same context
    // the desktop/mobile client uses when you hit play on that screen yourself.
    // Routed through playViaSpotifyWebApi so it gets the same verify-and-retry
    // check as everything else — a 204 response alone isn't proof it played.
    const userId = await getSpotifyUserId(token);
    if (userId) {
        const played = await playViaSpotifyWebApi({ context_uri: `spotify:user:${userId}:collection` });
        if (played) {
            lastSpotifyQuery = 'liked songs';
            return "Now playing through your Liked Songs playlist, Sir.";
        }
        console.log(chalk.yellow(`[Spotify]: Liked Songs collection context unverified — falling back to a real track queue.`));
        // The collection context isn't officially documented on this endpoint —
        // fall through to building a real queue directly from the tracks instead.
    }

    try {
        const countRes = await axios.get('https://api.spotify.com/v1/me/tracks', {
            params: { limit: 1 },
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });
        const total = countRes.data?.total || 0;
        if (total === 0) return "Your Liked Songs library appears to be empty, Sir.";

        const batchSize = Math.min(50, total);
        const offset = Math.floor(Math.random() * (total - batchSize + 1));
        const tracksRes = await axios.get('https://api.spotify.com/v1/me/tracks', {
            params: { limit: batchSize, offset },
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });
        const uris = (tracksRes.data?.items || []).map((item: any) => item.track?.uri).filter(Boolean);
        if (uris.length === 0) return "I couldn't build a queue from your Liked Songs, Sir.";

        const played = await playViaSpotifyWebApi({ uris });
        lastSpotifyQuery = 'liked songs';
        if (played) {
            return `Now playing through ${uris.length} songs from your Liked Songs, Sir.`;
        }
        return `I sent the command to play ${uris.length} songs from your Liked Songs, Sir, but I couldn't confirm playback actually started — please check Spotify.`;
    } catch (e: any) {
        return `I couldn't play your Liked Songs, Sir: ${e.message}`;
    }
}

// Plays a genuinely random track from the logged-in user's actual Spotify Liked
// Songs library. Requires the Authorization Code (user login) flow — the app-level
// Client Credentials token can't see a specific user's library.
async function playRandomLikedSong(): Promise<string> {
    const token = await getSpotifyUserAccessToken();
    if (!token) {
        return `I need you to connect your Spotify account first, Sir. Please open http://127.0.0.1:${PORT}/spotify/login in your browser and log in once — after that I'll be able to play from your Liked Songs.`;
    }

    try {
        const countRes = await axios.get('https://api.spotify.com/v1/me/tracks', {
            params: { limit: 1 },
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });
        const total = countRes.data?.total || 0;
        if (total === 0) {
            return "Your Liked Songs library appears to be empty, Sir.";
        }

        const offset = Math.floor(Math.random() * total);
        const trackRes = await axios.get('https://api.spotify.com/v1/me/tracks', {
            params: { limit: 1, offset },
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });
        const track = trackRes.data?.items?.[0]?.track;
        if (!track?.id) {
            return "I couldn't pull a track from your Liked Songs, Sir. Please try again.";
        }

        const artistNames = (track.artists || []).map((a: any) => a.name).join(', ');
        const titleFound = artistNames ? `${track.name} by ${artistNames}` : track.name;
        lastSpotifyQuery = titleFound;

        const playedDirectly = await playViaSpotifyWebApi({ uris: [`spotify:track:${track.id}`] });
        if (!playedDirectly) {
            await launchSpotifyUri(`spotify:track:${track.id}`);
        }
        const confidenceHint = playedDirectly ? '' : ` I've sent the switch command, but please check it actually took — say "wrong" if it didn't.`;
        return `I found "${titleFound}" in your Liked Songs and started playback, Sir.${confidenceHint}`;
    } catch (e: any) {
        return `I couldn't reach your Liked Songs, Sir: ${e.message}`;
    }
}

// Sends the OS-level media key, which routes to whatever app owns the active media session
// (Spotify) without needing window focus or UI automation.
async function executeSpotifyControl(args: any): Promise<string> {
    const action = String(args.action || '').toLowerCase();
    const keyMap: Record<string, { code: number; label: string }> = {
        next: { code: 176, label: 'Skipped to the next track' },
        previous: { code: 177, label: 'Went back to the previous track' },
        play_pause: { code: 179, label: 'Toggled playback' },
        play: { code: 179, label: 'Started Spotify playback' },
        pause: { code: 179, label: 'Paused Spotify playback' },
        resume: { code: 179, label: 'Resumed Spotify playback' }
    };
    const entry = keyMap[action];
    if (!entry) return `Unknown playback action: ${action}`;
    try {
        await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "(New-Object -ComObject WScript.Shell).SendKeys([char]${entry.code})"`, { windowsHide: true });
        return `${entry.label}, Sir.`;
    } catch (e: any) {
        return `I couldn't send that playback command, Sir: ${e.message}`;
    }
}

async function sendMediaPlayKey(): Promise<void> {
    try {
        await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "(New-Object -ComObject WScript.Shell).SendKeys([char]179)"`, { windowsHide: true });
    } catch (e) {}
}

async function executeSpotifyPlay(args: any): Promise<string> {
    const requestedQuery = String(args.query || '').trim();

    // "Liked Songs" means the user's actual Spotify library, not a searchable
    // playlist/genre — route it to the real user-auth flow before any of the
    // genre-pool/search logic below gets a chance to treat it as a search term.
    // Default is continuous playback through the whole playlist ("play my liked
    // songs", "my liked songs playlist"); only an explicit singular "a/one/random
    // song|track" (and no "playlist" in the same phrase) means just one track.
    if (/\bliked songs?\b/i.test(requestedQuery)) {
        const wantsSingleSong = /\b(?:a|one|single|random)\s+(?:song|track)\b/i.test(requestedQuery)
            && !/\bplaylist\b/i.test(requestedQuery);
        return wantsSingleSong ? await playRandomLikedSong() : await playLikedSongsPlaylist();
    }

    // Detect "random" anywhere in the query, not just as an exact standalone word
    const wantsRandom = /\brandom\b/i.test(requestedQuery);
    const isDifferentPlaylist = /\b(?:different|another|switch|change|something else|new|other)\s*(?:playlist|music|songs?)?\s*$/i.test(requestedQuery);
    
    let query = requestedQuery;
    if (wantsRandom || isDifferentPlaylist) {
        // Extract any genre hint from the query (e.g. "random coding music" → "coding")
        const genreHint = requestedQuery
            .replace(/\b(?:random|play|a|some|different|another|switch|change|new|other|playlist|music|songs?)\b/gi, '')
            .trim().toLowerCase();
        
        const codingGenres = [
            'coding music playlist', 'vibe coding playlist', 'programming beats',
            'coding lofi', 'deep focus coding', 'hacker music playlist'
        ];
        const chillGenres = [
            'chill lofi beats', 'lofi hip hop beats', 'ambient study music',
            'jazzhop beats', 'chillhop essentials'
        ];
        const energyGenres = [
            'synthwave chill', 'cyberpunk electronic', 'chill house summer',
            'electronic focus beats', 'retrowave driving'
        ];
        
        // Pick the genre pool based on what the user asked for.
        // A bare "random playlist" with no genre hint means genuinely random —
        // mix every pool rather than guessing at the user's intent.
        let pool: string[];
        if (/coding|programming|code|dev|hacker/i.test(genreHint)) {
            pool = codingGenres;
        } else if (/chill|lofi|lo-fi|relax|study|ambient/i.test(genreHint)) {
            pool = chillGenres;
        } else if (/synth|cyber|electro|energy|house/i.test(genreHint)) {
            pool = energyGenres;
        } else {
            pool = [...codingGenres, ...chillGenres, ...energyGenres];
        }
        
        // Filter out whatever we just played
        const available = pool.filter(g => !lastPlayedPlaylist || g.toLowerCase() !== (lastPlayedPlaylist.genre || '').toLowerCase());
        query = available[Math.floor(Math.random() * available.length)] || pool[0];
        console.log(chalk.cyan(`[Spotify]: Random genre selected: "${query}" (from hint: "${genreHint || 'any'}")`));
    } else if (/^(the song|that song|the track|that track|it|this song)$/i.test(requestedQuery)) {
        query = lastSpotifyQuery;
    }
    
    if (!query) return 'Please provide a song, artist, or playlist to play.';
    lastSpotifyQuery = query;

    const isPlaylistQuery = wantsRandom || isDifferentPlaylist || args.type === 'playlist' ||
        /\b(?:lofi|lo-fi|chill|beats|playlist|mix|radio|instrumental|ambient|study|sleep|workout|gym|party|jazz|classical|edm|synthwave|pop hits|rock hits|coding|vibe|programming|hacker)\b/i.test(query) ||
        /\b(?:music|songs|vibes|tunes)\b/i.test(query);

    const isArtistQuery = args.type === 'artist' && !isPlaylistQuery;

    try {
        let uri: string = '';
        let titleFound = '';
        let isSavedFavorite = false;
        // True once playback has actually started via the real Spotify Web API
        // (see playViaSpotifyWebApi) — in that case `uri` is never launched, since
        // the Web API call already started playback with full playlist/queue context.
        let playedDirectly = false;

        if (isPlaylistQuery) {
            console.log(chalk.cyan(`[Spotify]: Searching for playlist for genre '${query}'...`));
            const profile = loadUserProfile();
            const favorites = (profile.favorite_playlists || []).filter(f =>
                f.genre.toLowerCase().includes(query.toLowerCase()) ||
                query.toLowerCase().includes(f.genre.toLowerCase()) ||
                f.name.toLowerCase().includes(query.toLowerCase())
            );

            let selectedPlaylistId = '';
            let selectedPlaylistName = '';

            const wantsFavorite = /\b(my|saved|favorite|liked)\b/i.test(requestedQuery);

            if (wantsFavorite && favorites.length > 0) {
                const fav = favorites[Math.floor(Math.random() * favorites.length)];
                selectedPlaylistId = fav.id;
                selectedPlaylistName = fav.name;
                isSavedFavorite = true;
                console.log(chalk.cyan(`[Spotify]: Selected saved favorite playlist: "${fav.name}"`));
            } else {
                const playlistRes = await searchSpotifyApi(query, 'playlist');
                if (playlistRes && playlistRes.id && (!lastPlayedPlaylist || playlistRes.id !== lastPlayedPlaylist.id)) {
                    selectedPlaylistId = playlistRes.id;
                    selectedPlaylistName = playlistRes.name || `${query} playlist`;
                } else {
                    const fallbackId = await findSpotifyPlaylist(query);
                    if (fallbackId) {
                        selectedPlaylistId = fallbackId;
                        selectedPlaylistName = `${query} playlist`;
                    }
                }
            }

            if (selectedPlaylistId) {
                titleFound = selectedPlaylistName;
                lastPlayedPlaylist = {
                    id: selectedPlaylistId,
                    name: selectedPlaylistName,
                    genre: query,
                    timestamp: Date.now()
                };

                // Preferred path: real playlist playback with full queue/context via
                // the Web API. Only falls back to the track-URI/relaunch hack below
                // if the user hasn't logged in or has no reachable Spotify device.
                playedDirectly = await playViaSpotifyWebApi({
                    context_uri: `spotify:playlist:${selectedPlaylistId}`,
                    offset: { position: 0 }
                });

                if (!playedDirectly) {
                    // Same fix as playLikedSongsPlaylist: queue the real tracks through
                    // the Web API instead of launching a single spotify:track: URI. A lone
                    // track URI has no playlist context, so Spotify shows that track's
                    // ALBUM instead of the playlist it came from — queuing the whole
                    // extracted tracklist as `uris` keeps continuous playback through it.
                    const tracks = await getPlaylistTracksViaEmbed(selectedPlaylistId);
                    console.log(chalk.cyan(`[Spotify]: Extracted ${tracks.length} tracks from playlist embed`));
                    if (tracks.length > 0) {
                        const uris = tracks.map(t => `spotify:track:${t.id}`);
                        playedDirectly = await playViaSpotifyWebApi({ uris });
                        if (!playedDirectly) {
                            uri = uris[0];
                            lastPlayedPlaylist.firstTrackTitle = tracks[0].title ? ` (starting with "${tracks[0].title}")` : '';
                        }
                    } else {
                        uri = `spotify:playlist:${selectedPlaylistId}`;
                    }
                }
            } else {
                const trackRes = await searchSpotifyApi(`${query} beats`, 'track');
                if (trackRes?.id) {
                    titleFound = trackRes.name || query;
                    playedDirectly = await playViaSpotifyWebApi({ uris: [`spotify:track:${trackRes.id}`] });
                    if (!playedDirectly) uri = `spotify:track:${trackRes.id}`;
                } else {
                    uri = `spotify:search:${toSpotifyUriComponent(query)}`;
                }
            }
        } else if (isArtistQuery) {
            console.log(chalk.cyan(`[Spotify]: Searching for artist '${query}'...`));
            const artistRes = await searchSpotifyApi(query, 'artist');
            const artistId = artistRes?.id || await findSpotifyArtist(query);
            if (artistId) {
                titleFound = artistRes?.name || query;
                const topTrackId = await getArtistTopTrackId(artistId);
                if (topTrackId) {
                    playedDirectly = await playViaSpotifyWebApi({ uris: [`spotify:track:${topTrackId}`] });
                    if (!playedDirectly) uri = `spotify:track:${topTrackId}`;
                } else {
                    uri = `spotify:artist:${artistId}`;
                }
            } else {
                uri = `spotify:search:${toSpotifyUriComponent(query)}`;
            }
        } else {
            console.log(chalk.cyan(`[Spotify]: Searching for track '${query}'...`));
            const trackRes = await searchSpotifyApi(query, 'track');
            const trackId = trackRes?.id || await findSpotifyTrack(query);
            if (trackId) {
                titleFound = trackRes?.name || query;
                playedDirectly = await playViaSpotifyWebApi({ uris: [`spotify:track:${trackId}`] });
                if (!playedDirectly) uri = `spotify:track:${trackId}`;
            } else {
                uri = `spotify:search:${toSpotifyUriComponent(query)}`;
            }
        }

        if (!playedDirectly) {
            await launchSpotifyUri(uri);
        }

        // playedDirectly means the Web API confirmed actual playback switched —
        // the fallback launch has no such confirmation, so say so honestly instead
        // of claiming success we didn't verify (this is exactly how "JARVIS said it
        // switched but the old track kept playing" happens).
        const confidenceHint = playedDirectly ? '' : ` I've sent the switch command, but please check it actually took — say "wrong" if it didn't.`;

        if (titleFound) {
            if (isPlaylistQuery) {
                const favHint = isSavedFavorite ? ` from your favorites` : `. (Say "remember this playlist" if you love it!)`;
                return `I found and started playing the playlist "${titleFound}"${favHint}, Sir.${confidenceHint}`;
            }
            return `I found "${titleFound}" on Spotify and started playback, Sir.${confidenceHint}`;
        }
        return `I opened Spotify and searched for "${query}", Sir.${confidenceHint}`;
    } catch (e: any) {
        console.error(chalk.red(`[Spotify] error: ${e.message}`));
        return `I couldn't reach Spotify, Sir. Please make sure it's installed and try again.`;
    }
}

async function fetchWeatherFromUrl(url: string): Promise<string | null> {
    try {
        const response = await axios.get(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
            timeout: 8000
        });
        const $ = cheerio.load(response.data);
        const selectors = ['.today_nowcard-temp', '.CurrentConditions--tempValue--3KcTQ', '.wu-value-to', '.temp', '[class*="temp"]', '.current-temp', '.qlook .h2'];
        let temp = "";
        for (const s of selectors) {
            temp = $(s).first().text().trim();
            if (temp && /\d/.test(temp)) break;
        }
        const condSelectors = ['.today_nowcard-phrase', '.CurrentConditions--phraseValue--2xXSr', '.condition-icon', '[class*="condition"]', '.qlook p'];
        let condition = "";
        for (const s of condSelectors) {
            condition = $(s).first().text().trim();
            if (condition) break;
        }
        if (temp || condition) return `Temperature: ${temp || 'N/A'} ${condition ? '(' + condition + ')' : ''}`;
        const text = $('body').text();
        const matches = text.match(/(-?\d+)\s?[°º][CcFf]/g);
        if (matches && matches.length > 0) return `Likely Temp: ${matches[0]}`;
        return null;
    } catch (e) { return null; }
}

interface IWeatherCard {
    location: string;
    current: { temperature: string; condition: string; humidity: string; wind: string; updated: string };
    forecast: Array<{ date: string; condition: string; high: string; low: string; rain: string }>;
    source: string;
}

async function fetchWeatherCard(location: string): Promise<IWeatherCard | null> {
    try {
        const places = await axios.get('https://geocoding-api.open-meteo.com/v1/search', {
            params: { name: location, count: 1, language: 'en', format: 'json' },
            timeout: 10000
        });
        const place = places.data.results?.[0];
        if (!place) return null;
        const response = await axios.get('https://api.open-meteo.com/v1/forecast', {
            params: {
                latitude: place.latitude,
                longitude: place.longitude,
                current: 'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m',
                daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code',
                forecast_days: 3,
                timezone: 'auto'
            },
            timeout: 10000
        });
        const data = response.data;
        const current = data.current;
        const weatherDescription = (code: number): string => ({
            0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
            45: 'Fog', 48: 'Rime fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle',
            61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 71: 'Light snow', 73: 'Snow',
            75: 'Heavy snow', 80: 'Rain showers', 81: 'Rain showers', 82: 'Heavy rain showers',
            95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with hail'
        } as Record<number, string>)[code] || 'Unknown conditions';
        const forecast = data.daily.time.map((date: string, index: number) => ({
            date,
            condition: weatherDescription(data.daily.weather_code[index]),
            high: `${data.daily.temperature_2m_max[index]}°C`,
            low: `${data.daily.temperature_2m_min[index]}°C`,
            rain: `${data.daily.precipitation_probability_max[index] ?? 0}%`
        }));
        if (!current || forecast.length === 0) return null;
        const windDirection = (degrees: number): string => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(degrees / 45) % 8];
        return {
            location: `${place.name}, ${place.country}`,
            current: {
                temperature: `${current.temperature_2m}°C`,
                condition: weatherDescription(current.weather_code),
                humidity: `${current.relative_humidity_2m}%`,
                wind: `${current.wind_speed_10m} km/h ${windDirection(current.wind_direction_10m)}`,
                updated: current.time
            },
            forecast,
            source: 'https://open-meteo.com/'
        };
    } catch (e) {
        return null;
    }
}

function decodeBingUrl(href: string): string {
    if (!href) return '';
    const match = href.match(/[?&]u=a1([a-zA-Z0-9_-]+)/);
    if (match) {
        try {
            return Buffer.from(match[1], 'base64').toString('utf-8');
        } catch (e) {}
    }
    return href;
}

async function openInBrowser(url: string): Promise<void> {
    if (!url) return;
    try {
        console.log(chalk.cyan(`[Browser]: Launching URL "${url}"...`));
        // Method 1: PowerShell Start-Process (handles &, #, ?, spaces with zero shell corruption)
        const escapedUrl = url.replace(/'/g, "''");
        await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process '${escapedUrl}'"`, { windowsHide: true });
    } catch (e: any) {
        console.log(chalk.yellow(`[Browser]: PowerShell Start-Process failed (${e.message}), trying rundll32...`));
        try {
            // Method 2: Windows FileProtocolHandler
            await execPromise(`rundll32 url.dll,FileProtocolHandler "${url}"`);
        } catch (e2: any) {
            console.log(chalk.yellow(`[Browser]: rundll32 failed (${e2.message}), trying cmd start...`));
            // Method 3: CMD start
            await execPromise(`start "" "${url}"`);
        }
    }
}

function getWorldTime(location?: string): string {
    const loc = (location || '').toLowerCase().trim();
    const tzMap: Record<string, string> = {
        'new york': 'America/New_York',
        'nyc': 'America/New_York',
        'los angeles': 'America/Los_Angeles',
        'la': 'America/Los_Angeles',
        'california': 'America/Los_Angeles',
        'san francisco': 'America/Los_Angeles',
        'chicago': 'America/Chicago',
        'houston': 'America/Chicago',
        'london': 'Europe/London',
        'uk': 'Europe/London',
        'paris': 'Europe/Paris',
        'france': 'Europe/Paris',
        'berlin': 'Europe/Berlin',
        'germany': 'Europe/Berlin',
        'tokyo': 'Asia/Tokyo',
        'japan': 'Asia/Tokyo',
        'sydney': 'Australia/Sydney',
        'australia': 'Australia/Sydney',
        'melbourne': 'Australia/Melbourne',
        'toronto': 'America/Toronto',
        'vancouver': 'America/Vancouver',
        'dubai': 'Asia/Dubai',
        'singapore': 'Asia/Singapore',
        'hong kong': 'Asia/Hong_Kong',
        'beijing': 'Asia/Shanghai',
        'shanghai': 'Asia/Shanghai',
        'china': 'Asia/Shanghai',
        'mumbai': 'Asia/Kolkata',
        'delhi': 'Asia/Kolkata',
        'india': 'Asia/Kolkata',
        'rome': 'Europe/Rome',
        'madrid': 'Europe/Madrid',
        'moscow': 'Europe/Moscow',
        'seoul': 'Asia/Seoul',
        'korea': 'Asia/Seoul',
        'bangkok': 'Asia/Bangkok'
    };

    let targetTz = '';
    let matchedCity = '';
    for (const [key, tz] of Object.entries(tzMap)) {
        if (loc.includes(key)) {
            targetTz = tz;
            matchedCity = key.split(' ').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
            break;
        }
    }

    if (targetTz) {
        const timeStr = new Intl.DateTimeFormat('en-US', {
            timeZone: targetTz,
            hour: 'numeric',
            minute: 'numeric',
            hour12: true,
            timeZoneName: 'short'
        }).format(new Date());
        return `The current time in ${matchedCity} is ${timeStr}, Sir.`;
    }

    if (loc && loc !== 'local') {
        try {
            const timeStr = new Intl.DateTimeFormat('en-US', {
                timeZone: loc.replace(/ /g, '_'),
                hour: 'numeric',
                minute: 'numeric',
                hour12: true,
                timeZoneName: 'short'
            }).format(new Date());
            return `The current time in ${location} is ${timeStr}, Sir.`;
        } catch (e) {}
    }

    const localTime = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: 'numeric', hour12: true });
    return `The current local time is ${localTime}, Sir.`;
}

async function executeWebSearch(args: any): Promise<{ text: string; weatherCard?: IWeatherCard }> {
    try {
        let rawQuery = String(args?.query || '').trim();
        const cleanQuery = rawQuery.replace(/^(?:open\s+)?(?:google\s+search(?:\s+for)?|search\s+google(?:\s+for)?|search\s+for\s+|google\s+)/i, '').trim() || rawQuery;
        
        console.log(chalk.blue(`[Web]: Searching for "${cleanQuery}" (raw: "${rawQuery}")...`));

        // Direct World Time Interception
        if (/\b(?:time in|time at|what time is it in|current time in)\b/i.test(cleanQuery)) {
            const locMatch = cleanQuery.match(/\b(?:time in|time at|what time is it in|current time in)\s+([a-zA-Z\s]+)/i);
            const location = locMatch?.[1]?.replace(/\b(?:city|usa|now|today|right now)\b/gi, '').trim() || cleanQuery;
            const timeResult = getWorldTime(location);
            return { text: timeResult };
        }

        // Always open Google search in default browser for the user
        const googleSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(cleanQuery)}`;
        openInBrowser(googleSearchUrl).catch((err) => {
            console.log(chalk.yellow(`[Browser]: Could not open Google search in browser: ${err.message}`));
        });

        if (/weather|forecast|temperature|rain|wind|humidity|conditions/i.test(cleanQuery)) {
            const locationMatch = cleanQuery.match(/\b(?:in|for|at)\s+([^?]+?)(?:\?|$)/i);
            const location = (locationMatch?.[1] || 'Vancouver').replace(/\s+(?:right now|today|currently|conditions|forecast)$/i, '').replace(/[.,!]+$/g, '').trim() || 'Vancouver';
            const weatherCard = await fetchWeatherCard(location);
            if (weatherCard) {
                const { current } = weatherCard;
                return {
                    text: `Live weather for ${weatherCard.location}: ${current.condition}, ${current.temperature}, humidity ${current.humidity}, wind ${current.wind}. Updated ${current.updated}. Forecast panel attached.`,
                    weatherCard
                };
            }
            return { text: `I could not retrieve live weather data for ${location}.` };
        }

        const results: any[] = [];
        const browserHeaders = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
        };

        // 1. Try Brave Search first (High accuracy, no anti-bot blocks, no brand-hijacking)
        try {
            const braveUrl = `https://search.brave.com/search?q=${encodeURIComponent(cleanQuery)}&source=web`;
            const braveRes = await axios.get(braveUrl, { headers: browserHeaders, timeout: 10000 });
            const $ = cheerio.load(braveRes.data);
            $('.snippet[data-type="web"]').slice(0, 5).each((i, elem) => {
                const title = $(elem).find('.title').text().trim();
                const link = $(elem).find('a').first().attr('href') || '';
                const snippet = $(elem).find('.snippet-description, [class*="description"], [class*="content"]').text().trim();
                if (title && link && link.startsWith('http')) {
                    results.push({ title, snippet: snippet || title, url: link });
                }
            });
            if (results.length > 0) {
                console.log(chalk.green(`[Web]: Brave search returned ${results.length} results.`));
            }
        } catch (e: any) {
            console.log(chalk.yellow(`[Web]: Brave search failed (${e.message}), trying Bing...`));
        }

        // 2. If Brave returned 0 results, try Bing Search as fallback
        if (results.length === 0) {
            try {
                const bingUrl = `https://www.bing.com/search?q=${encodeURIComponent(cleanQuery)}`;
                const bingRes = await axios.get(bingUrl, { headers: browserHeaders, timeout: 10000 });
                const $ = cheerio.load(bingRes.data);
                $('.b_algo').slice(0, 5).each((i, elem) => {
                    const title = $(elem).find('h2 a').first().text().trim();
                    const rawLink = $(elem).find('h2 a').first().attr('href') || '';
                    const snippet = $(elem).find('.b_caption p, .b_algoDesc').first().text().trim();
                    const realUrl = decodeBingUrl(rawLink);
                    if (title && realUrl) {
                        results.push({ title, snippet: snippet || title, url: realUrl });
                    }
                });
                if (results.length > 0) {
                    console.log(chalk.green(`[Web]: Bing fallback returned ${results.length} results.`));
                }
            } catch (e: any) {
                console.log(chalk.yellow(`[Web]: Bing fallback failed (${e.message})`));
            }
        }

        if (/weather|forecast|temperature/i.test(cleanQuery) && results.length > 0) {
            for (const res of results.slice(0, 3)) {
                if (/weather|accuweather|timeanddate/i.test(res.url)) {
                    const weather = await fetchWeatherFromUrl(res.url);
                    if (weather) return { text: `Real-time weather data for ${cleanQuery}:\n${weather}\n\nSource: ${res.url}` };
                }
            }
        }

        const output = results.slice(0, 5).map((r, i) => `${i + 1}. TITLE: ${r.title}\nURL: ${r.url}\nSNIPPET: ${r.snippet}`).join('\n\n');

        // Store results so user can say "open 3" or "open first url link" later
        lastSearchResults = results.slice(0, 5).map((r, i) => ({
            index: i + 1,
            title: r.title,
            url: r.url,
            snippet: r.snippet
        }));

        return { text: output || "No relevant results found, Sir." };
    } catch (e: any) { return { text: `Web search failed: ${e.message}` }; }
}

function resolveUrlOrSearchResult(input: string): string {
    if (!input) return '';
    let raw = input.trim();

    // 1. Direct number/ordinal resolution against lastSearchResults
    if (lastSearchResults.length > 0) {
        const lower = raw.toLowerCase();
        if (/\b(?:1|1st|first|top|number 1|result 1|link 1)\b/.test(lower) && lastSearchResults[0]) return lastSearchResults[0].url;
        if (/\b(?:2|2nd|second|number 2|result 2|link 2)\b/.test(lower) && lastSearchResults[1]) return lastSearchResults[1].url;
        if (/\b(?:3|3rd|third|number 3|result 3|link 3)\b/.test(lower) && lastSearchResults[2]) return lastSearchResults[2].url;
        if (/\b(?:4|4th|fourth|number 4|result 4|link 4)\b/.test(lower) && lastSearchResults[3]) return lastSearchResults[3].url;
        if (/\b(?:5|5th|fifth|number 5|result 5|link 5)\b/.test(lower) && lastSearchResults[4]) return lastSearchResults[4].url;
        if (/\b(?:last)\b/.test(lower) && lastSearchResults.length > 0) return lastSearchResults[lastSearchResults.length - 1].url;
    }

    // 2. Google search pattern e.g. "open google search ai models", "google search ai models"
    if (/^(?:open\s+)?(?:google\s+search(?:\s+for)?|search\s+google(?:\s+for)?|google)\s+(.+)$/i.test(raw)) {
        const query = raw.replace(/^(?:open\s+)?(?:google\s+search(?:\s+for)?|search\s+google(?:\s+for)?|google)\s+/i, '').trim();
        return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    }

    // 3. If starts with http:// or https://
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
        return raw;
    }

    // 4. Direct domain like google.com, reddit.com, youtube.com
    if (/^[a-zA-Z0-9-]+\.[a-zA-Z]{2,}(?:\/.*)?$/.test(raw)) {
        return 'https://' + raw;
    }

    // 5. Generic query with spaces
    if (raw.includes(' ')) {
        return `https://www.google.com/search?q=${encodeURIComponent(raw)}`;
    }

    return 'https://' + raw;
}

async function executeOpenUrl(args: any): Promise<string> {
    try {
        let rawInput = String(args?.url || '').trim();
        if (!rawInput) return "No URL or search query provided to open, Sir.";

        let url = resolveUrlOrSearchResult(rawInput);

        console.log(chalk.blue(`[Browser]: Opening "${url}" in default browser...`));
        await openInBrowser(url);
        
        lastOpenedUrl = url;
        const matchingResult = lastSearchResults.find(r => r.url === url);
        if (matchingResult) lastOpenedTitle = matchingResult.title;
        else if (url.includes('google.com/search?q=')) {
            const q = decodeURIComponent(url.split('q=')[1]?.split('&')[0] || '');
            lastOpenedTitle = `Google Search: "${q}"`;
        } else {
            lastOpenedTitle = '';
        }
        
        const titleInfo = lastOpenedTitle ? ` — "${lastOpenedTitle}"` : '';
        return `Opened ${url}${titleInfo} in your browser, Sir.`;
    } catch (error: any) {
        return `Failed to open URL: ${error.message}`;
    }
}

async function extractScreenText(): Promise<{ text: string; screenshotPath: string; screenshotUrl: string }> {
    const screenshotFile = `screen_${Date.now()}.png`;
    const screenshotPath = path.join(publicDir, 'audio', screenshotFile);
    await screenshot({ filename: screenshotPath });
    
    if (!fs.existsSync(screenshotPath)) {
        throw new Error(`Screenshot was not created at ${screenshotPath}`);
    }
    
    const screenshotUrl = `/audio/${screenshotFile}`;
    let extractedText = '';

    // Run native Windows 11 WinRT OCR
    try {
        const resolvedPath = path.resolve(screenshotPath).replace(/\\/g, '\\\\');
        const psScript = `
$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]

    function Await($WinRtTask, $ResultType) {
        $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
        $netTask = $asTask.Invoke($null, @($WinRtTask))
        $netTask.Wait(-1) | Out-Null
        $netTask.Result
    }

    [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
    [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime] | Out-Null

    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync('${resolvedPath}')) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

    # Ensure supported Bgra8 format and Premultiplied alpha mode for OCR engine
    if ($bitmap.BitmapPixelFormat -ne [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8 -or $bitmap.BitmapAlphaMode -ne [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied) {
        $bitmap = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert($bitmap, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)
    }

    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if (-not $engine) {
        $lang = [Windows.Globalization.Language]::new("en-US")
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
    }

    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $stream.Dispose()
    $result.Text
} catch {
    # If WinRT OCR fails on high-res frame, exit cleanly with empty text
}
`;
        const tempPs = path.join(publicDir, 'audio', `ocr_${Date.now()}.ps1`);
        fs.writeFileSync(tempPs, psScript, 'utf8');
        try {
            const { stdout } = await execPromise(`powershell -NoProfile -ExecutionPolicy Bypass -File "${tempPs}"`);
            extractedText = stdout.trim();
            if (extractedText.length > 0) {
                console.log(chalk.green(`[OCR]: Extracted ${extractedText.length} characters from active screen.`));
            }
        } finally {
            if (fs.existsSync(tempPs)) fs.unlinkSync(tempPs);
        }
    } catch (e: any) {
        console.log(chalk.yellow(`[OCR]: WinRT OCR extraction skipped (${e.message})`));
    }

    return { text: extractedText, screenshotPath, screenshotUrl };
}

async function executeReadWebPage(args: any): Promise<string> {
    try {
        let rawInput = String(args?.url || '').trim();
        let url = '';

        if (/^(?:screen|my screen|what's on my screen|read my screen)$/i.test(rawInput)) {
            const ocr = await extractScreenText();
            if (ocr.text) {
                return `SCREEN CONTENT (Extracted from your current display):\n\n${ocr.text.substring(0, 4000)}`;
            }
            return "I inspected your screen, but no readable text was detected on the display, Sir.";
        }

        if (!rawInput || /^(?:current|this|open|the post|the link|page|the page|read page|read the post|read the page)$/i.test(rawInput)) {
            // Prefer the browser's OWN address bar (real, live URL) over our
            // own memory of what we last opened — if the user tabbed away or
            // navigated manually since then, lastOpenedUrl is stale and would
            // silently summarize the wrong page.
            const liveBrowser = await getActiveBrowserUrl();
            if (liveBrowser) {
                url = liveBrowser.url;
                console.log(chalk.blue(`[Web]: Read active tab URL from ${liveBrowser.process}'s address bar: ${url}`));
            } else if (lastOpenedUrl) {
                url = lastOpenedUrl;
            } else if (lastSearchResults.length > 0) {
                url = lastSearchResults[0].url;
            }
        } else {
            url = resolveUrlOrSearchResult(rawInput);
        }

        // If no URL is active, fall back to reading the screen via OCR directly!
        if (!url) {
            console.log(chalk.blue(`[Web]: No active URL. Reading visible screen text using OCR...`));
            const ocr = await extractScreenText();
            if (ocr.text) {
                return `SCREEN CONTENT (Extracted from your current display):\n\n${ocr.text.substring(0, 4000)}`;
            }
            return "No webpage URL is currently open and no readable text was detected on your screen, Sir.";
        }

        if (!url.startsWith('http://') && !url.startsWith('https://')) {
            url = 'https://' + url;
        }

        console.log(chalk.blue(`[Web]: Fetching webpage content from "${url}"...`));

        const defaultHeaders = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.5'
        };

        // Special handling for Reddit
        if (url.includes('reddit.com')) {
            // Strategy 1: Reddit JSON API
            try {
                const cleanUrl = url.split('?')[0].replace(/\/+$/, '');
                const jsonUrl = cleanUrl + '.json';
                console.log(chalk.blue(`[Web]: Trying Reddit JSON API: ${jsonUrl}`));
                const jsonRes = await axios.get(jsonUrl, {
                    headers: { ...defaultHeaders, 'Accept': 'application/json' },
                    timeout: 10000
                });

                if (jsonRes.data) {
                    const data = jsonRes.data;
                    if (Array.isArray(data)) {
                        // Reddit post thread: [0] = post, [1] = comments
                        const post = data[0]?.data?.children?.[0]?.data;
                        const comments = data[1]?.data?.children?.slice(0, 5).map((c: any) => c.data?.body).filter(Boolean);
                        if (post) {
                            let redditText = `REDDIT POST from r/${post.subreddit}:\n`;
                            redditText += `TITLE: ${post.title}\n`;
                            redditText += `AUTHOR: u/${post.author} | UPVOTES: ${post.score}\n`;
                            if (post.selftext) redditText += `\nCONTENT:\n${post.selftext}\n`;
                            else redditText += `\nCONTENT: (This is a link/image post with no text body)\n`;
                            if (post.url && !post.url.includes(post.permalink)) redditText += `\nLINK: ${post.url}\n`;
                            if (comments && comments.length > 0) {
                                redditText += `\nTOP COMMENTS:\n` + comments.map((c: string, i: number) => `${i + 1}. ${c}`).join('\n\n');
                            }
                            console.log(chalk.green(`[Web]: Reddit JSON API success (${redditText.length} chars)`));
                            return redditText.substring(0, 4000);
                        }
                    } else if (data?.data?.children) {
                        // Subreddit feed / listing
                        const posts = data.data.children.slice(0, 5).map((p: any) => {
                            const d = p.data;
                            return `TITLE: ${d.title}\nAUTHOR: u/${d.author} | SCORE: ${d.score}\nCONTENT: ${d.selftext ? d.selftext.slice(0, 300) + '...' : '(Link/Image post)'}\nURL: https://www.reddit.com${d.permalink}`;
                        });
                        console.log(chalk.green(`[Web]: Reddit JSON API success - listing (${posts.length} posts)`));
                        return `REDDIT POSTS FROM ${url}:\n\n` + posts.join('\n\n---\n\n');
                    }
                }
                console.log(chalk.yellow(`[Web]: Reddit JSON API returned data but couldn't extract posts`));
            } catch (e: any) {
                console.log(chalk.yellow(`[Web]: Reddit JSON API failed (${e.response?.status || e.message}), trying old.reddit.com...`));
            }

            // Strategy 2: old.reddit.com (server-rendered HTML that Cheerio can parse)
            try {
                const oldRedditUrl = url.replace('www.reddit.com', 'old.reddit.com').replace('://reddit.com', '://old.reddit.com');
                console.log(chalk.blue(`[Web]: Trying old.reddit.com: ${oldRedditUrl}`));
                const oldRes = await axios.get(oldRedditUrl, {
                    headers: defaultHeaders,
                    timeout: 12000
                });

                const $ = cheerio.load(oldRes.data);

                // Check if this is a post page
                const postTitle = $('a.title.may-blank').first().text().trim() || $('p.title a').first().text().trim();
                const postBody = $('.usertext-body .md').first().text().trim();
                const postAuthor = $('a.author').first().text().trim();
                const postScore = $('.score.unvoted').first().attr('title') || $('.score.likes').first().text().trim();

                if (postTitle) {
                    let redditText = `REDDIT POST:\nTITLE: ${postTitle}\n`;
                    if (postAuthor) redditText += `AUTHOR: u/${postAuthor}\n`;
                    if (postScore) redditText += `SCORE: ${postScore}\n`;
                    if (postBody) redditText += `\nCONTENT:\n${postBody}\n`;
                    else redditText += `\nCONTENT: (Link/image post with no text body)\n`;

                    // Extract top comments
                    const comments: string[] = [];
                    $('.comment .usertext-body .md').slice(0, 5).each((i: number, el: any) => {
                        const text = $(el).text().trim();
                        if (text && text.length > 10) comments.push(text);
                    });
                    if (comments.length > 0) {
                        redditText += `\nTOP COMMENTS:\n` + comments.map((c, i) => `${i + 1}. ${c}`).join('\n\n');
                    }
                    console.log(chalk.green(`[Web]: old.reddit.com scrape success (${redditText.length} chars)`));
                    return redditText.substring(0, 4000);
                }

                // Check if this is a subreddit listing
                const listingPosts: string[] = [];
                $('div.thing.link').slice(0, 5).each((i: number, el: any) => {
                    const title = $(el).find('a.title').text().trim();
                    const author = $(el).find('a.author').text().trim();
                    const score = $(el).find('.score.unvoted').attr('title') || $(el).find('.score.likes').text().trim();
                    const selftext = $(el).find('.usertext-body .md').text().trim();
                    const permalink = $(el).find('a.title').attr('href') || '';
                    const fullUrl = permalink.startsWith('/') ? `https://www.reddit.com${permalink}` : permalink;
                    if (title) {
                        listingPosts.push(`TITLE: ${title}\nAUTHOR: u/${author} | SCORE: ${score}\nCONTENT: ${selftext ? selftext.slice(0, 300) + '...' : '(Link/Image post)'}\nURL: ${fullUrl}`);
                    }
                });

                if (listingPosts.length > 0) {
                    console.log(chalk.green(`[Web]: old.reddit.com listing scrape success (${listingPosts.length} posts)`));
                    return `REDDIT POSTS FROM ${url}:\n\n` + listingPosts.join('\n\n---\n\n');
                }

                // Fallback: just grab whatever text we can from old.reddit.com
                $('script, style, noscript, iframe, svg').remove();
                const bodyText = $('div.content').text().trim() || $('body').text().trim();
                if (bodyText && bodyText.length > 50) {
                    const cleaned = bodyText.replace(/\t/g, ' ').replace(/[ ]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
                    console.log(chalk.green(`[Web]: old.reddit.com fallback text (${cleaned.length} chars)`));
                    return `REDDIT PAGE CONTENT:\n${cleaned.substring(0, 4000)}`;
                }
            } catch (e: any) {
                console.log(chalk.yellow(`[Web]: old.reddit.com also failed (${e.response?.status || e.message})`));
            }

            return `Could not read Reddit page (${url}). Reddit may be blocking automated requests. The post might be deleted or restricted.`;
        }

        // Generic Web Scraping with Cheerio (non-Reddit)
        const response = await axios.get(url, {
            headers: defaultHeaders,
            timeout: 12000
        });

        const $ = cheerio.load(response.data);

        // Remove scripts, styles, advertisements, navigation
        $('script, style, noscript, iframe, svg, nav, footer, header, .advertisement, .ads, #ads, .cookie-banner, .sidebar').remove();

        const title = $('title').text().trim() || $('h1').first().text().trim() || 'Webpage';
        
        let mainText = '';
        const article = $('article, main, .post-content, .entry-content, .article-body, #content');
        if (article.length > 0) {
            mainText = article.text();
        } else {
            mainText = $('body').text();
        }

        const cleanedText = mainText
            .replace(/\t/g, ' ')
            .replace(/[ ]+/g, ' ')
            .replace(/\n\s*\n+/g, '\n\n')
            .trim();

        if (!cleanedText || cleanedText.length < 50) {
            return `Webpage (${url}): "${title}". No readable main text content could be extracted.`;
        }

        const truncated = cleanedText.length > 4000 ? cleanedText.substring(0, 4000) + '\n\n[...Content truncated for length...]' : cleanedText;
        return `WEBPAGE TITLE: ${title}\nURL: ${url}\n\nCONTENT:\n${truncated}`;
    } catch (error: any) {
        console.log(chalk.red(`[Web]: Failed to read webpage: ${error.message}`));
        return `Failed to read webpage (${args?.url}): ${error.message}`;
    }
}

// --- AGENTIC ENGINEERING & SYSTEM TOOLS ---

function resolveWorkspacePath(targetPath: string): string {
    if (!targetPath) return WORKSPACE_ROOT;
    if (path.isAbsolute(targetPath)) return targetPath;
    return path.resolve(WORKSPACE_ROOT, targetPath);
}

// 1. view_file
async function executeViewFile(args: any): Promise<string> {
    try {
        const filePath = resolveWorkspacePath(args?.path || args?.file_path || '');
        if (!fs.existsSync(filePath)) {
            return `Error: File not found at "${filePath}"`;
        }
        const stat = fs.statSync(filePath);
        if (stat.isDirectory()) {
            return `Error: "${filePath}" is a directory. Use list_dir instead.`;
        }
        if (stat.size > 2 * 1024 * 1024) {
            return `Error: File is too large (>2MB).`;
        }
        const content = fs.readFileSync(filePath, 'utf-8');
        const lines = content.split(/\r?\n/);
        const totalLines = lines.length;

        const startLine = Math.max(1, parseInt(args?.start_line || '1', 10));
        const endLine = args?.end_line ? Math.min(totalLines, parseInt(args?.end_line, 10)) : Math.min(totalLines, startLine + 300);

        if (startLine > totalLines) {
            return `File "${filePath}" has only ${totalLines} lines. (Requested start: ${startLine})`;
        }

        const sliced = lines.slice(startLine - 1, endLine);
        const formatted = sliced.map((line, idx) => `${startLine + idx}: ${line}`).join('\n');
        return `[FILE: ${filePath}] (Showing lines ${startLine}-${endLine} of ${totalLines}):\n\n${formatted}`;
    } catch (e: any) {
        return `Error reading file: ${e.message}`;
    }
}

// 2. write_to_file
async function executeWriteToFile(args: any): Promise<string> {
    try {
        const filePath = resolveWorkspacePath(args?.path || args?.file_path || '');
        const content = String(args?.content ?? '');
        const overwrite = args?.overwrite !== false;

        if (fs.existsSync(filePath) && !overwrite) {
            return `Error: File already exists at "${filePath}". Set overwrite=true to overwrite.`;
        }

        const parentDir = path.dirname(filePath);
        if (!fs.existsSync(parentDir)) {
            fs.mkdirSync(parentDir, { recursive: true });
        }

        fs.writeFileSync(filePath, content, 'utf-8');
        return `Successfully wrote ${content.length} characters to "${filePath}".`;
    } catch (e: any) {
        return `Error writing file: ${e.message}`;
    }
}

// 3. replace_file_content
async function executeReplaceFileContent(args: any): Promise<string> {
    try {
        const filePath = resolveWorkspacePath(args?.path || args?.file_path || '');
        if (!fs.existsSync(filePath)) {
            return `Error: File not found at "${filePath}"`;
        }

        const targetContent = String(args?.target_content || args?.old_string || '');
        const replacementContent = String(args?.replacement_content || args?.new_string || '');

        if (!targetContent) {
            return `Error: target_content must not be empty.`;
        }

        const content = fs.readFileSync(filePath, 'utf-8');
        if (!content.includes(targetContent)) {
            return `Error: target_content not found in "${filePath}". Please view the file first to verify exact matching lines/whitespace.`;
        }

        const updated = content.replace(targetContent, replacementContent);
        fs.writeFileSync(filePath, updated, 'utf-8');
        return `Successfully updated content in "${filePath}".`;
    } catch (e: any) {
        return `Error replacing file content: ${e.message}`;
    }
}

// 4. run_command
async function executeRunCommand(args: any): Promise<string> {
    try {
        const cmd = String(args?.command || args?.cmd || args?.script || '').trim();
        if (!cmd) return "Error: No command provided.";

        const cwd = args?.cwd ? resolveWorkspacePath(args.cwd) : WORKSPACE_ROOT;
        console.log(chalk.yellow(`[Agent Command]: Executing "${cmd}" in ${cwd}...`));

        return new Promise<string>((resolve) => {
            exec(cmd, { cwd, timeout: 45000, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
                let output = '';
                if (stdout && stdout.trim()) {
                    output += `STDOUT:\n${stdout.trim()}\n`;
                }
                if (stderr && stderr.trim()) {
                    output += `STDERR:\n${stderr.trim()}\n`;
                }
                if (error) {
                    output += `\n[Command Failed with Exit Code ${error.code ?? '1'}: ${error.message}]`;
                } else if (!output.trim()) {
                    output = `[Command completed successfully with no output (Exit Code 0)]`;
                } else {
                    output += `\n[Command completed successfully (Exit Code 0)]`;
                }
                resolve(output.substring(0, 4000));
            });
        });
    } catch (e: any) {
        return `Error running command: ${e.message}`;
    }
}

// 5. grep_search
async function executeGrepSearch(args: any): Promise<string> {
    try {
        const query = String(args?.query || '').trim();
        if (!query) return "Error: query cannot be empty.";
        const searchPath = resolveWorkspacePath(args?.path || args?.search_path || '');
        const isRegex = !!args?.is_regex;

        const regex = isRegex ? new RegExp(query, 'gi') : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
        const results: string[] = [];

        function scan(dir: string, depth = 0) {
            if (depth > 6 || results.length >= 40) return;
            let entries: fs.Dirent[] = [];
            try {
                entries = fs.readdirSync(dir, { withFileTypes: true });
            } catch (e) { return; }

            for (const entry of entries) {
                if (results.length >= 40) break;
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    if (['node_modules', '.git', 'dist', 'out', 'piper', '.vscode'].includes(entry.name)) continue;
                    scan(full, depth + 1);
                } else if (entry.isFile()) {
                    try {
                        const stat = fs.statSync(full);
                        if (stat.size > 500 * 1024) continue;
                        const content = fs.readFileSync(full, 'utf-8');
                        const lines = content.split(/\r?\n/);
                        lines.forEach((line, idx) => {
                            if (results.length >= 40) return;
                            if (regex.test(line)) {
                                const rel = path.relative(WORKSPACE_ROOT, full);
                                results.push(`${rel}:${idx + 1}: ${line.trim()}`);
                            }
                        });
                    } catch (e) {}
                }
            }
        }

        scan(searchPath);
        if (results.length === 0) return `No matches found for "${query}".`;
        return `GREP RESULTS (${results.length} matches):\n` + results.join('\n');
    } catch (e: any) {
        return `Error in grep_search: ${e.message}`;
    }
}

// 6. find_by_name
async function executeFindByName(args: any): Promise<string> {
    try {
        const pattern = String(args?.pattern || '*').trim();
        const searchDir = resolveWorkspacePath(args?.search_dir || args?.path || '');
        const files = await glob(pattern, { cwd: searchDir, nodir: false, ignore: ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/out/**', '**/piper/**'] });
        if (files.length === 0) return `No files found matching pattern "${pattern}" in ${searchDir}.`;
        const preview = files.slice(0, 40);
        return `FOUND ${files.length} ITEMS:\n` + preview.map(f => `- ${f}`).join('\n') + (files.length > 40 ? `\n...and ${files.length - 40} more.` : '');
    } catch (e: any) {
        return `Error in find_by_name: ${e.message}`;
    }
}

// 7. list_dir
async function executeListDir(args: any): Promise<string> {
    try {
        const dirPath = resolveWorkspacePath(args?.path || '');
        if (!fs.existsSync(dirPath)) return `Directory not found at "${dirPath}"`;
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        const list = entries
            .filter(e => !['node_modules', '.git', 'dist', 'out', 'piper'].includes(e.name))
            .map(e => `${e.isDirectory() ? '📁 [DIR]' : '📄 [FILE]'} ${e.name}`);
        return `DIRECTORY: ${dirPath}\n\n` + list.join('\n');
    } catch (e: any) {
        return `Error in list_dir: ${e.message}`;
    }
}

function prepareTextForSpeech(text: string): string {
    if (!text || typeof text !== 'string') return "";

    let speech = text;

    // 1. Remove URLs completely (http://..., https://...)
    speech = speech.replace(/https?:\/\/[^\s)\]]+/gi, '');

    // 2. Remove domain paths (e.g. reddit.com/r/...)
    speech = speech.replace(/(?:www\.)?[a-zA-Z0-9-]+\.(?:com|org|net|edu|gov|io|ai)\S*/gi, '');

    // 3. Remove markdown links [Title](url) -> Title
    speech = speech.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

    // 4. Remove metadata prefixes like "1. TITLE:", "URL:", "SNIPPET:", "AUTHOR:", "SCORE:", "UPVOTES:", "REDDIT POST:"
    speech = speech.replace(/\b(?:URL|SNIPPET|TITLE|AUTHOR|UPVOTES?|SCORE|TOP COMMENTS?|REDDIT POST(?: from r\/\w+)?|WEBPAGE TITLE):\s*/gi, '');

    // 5. Remove code blocks and inline code
    speech = speech.replace(/```[\s\S]*?```/g, '');
    speech = speech.replace(/`([^`]+)`/g, '$1');

    // 6. Clean up markdown fences, divider lines, and special symbols
    speech = speech.replace(/[-=_*~#|`><]{2,}/g, ' ');
    speech = speech.replace(/[*#_~|`><]/g, '');

    // 7. Strip out punctuation clusters, slashes, colons that TTS stumbles on
    speech = speech.replace(/\s*[/\\:]\s*/g, ', ');
    speech = speech.replace(/[/\\:^$@]/g, ' ');

    // 8. Clean parentheses, brackets, quotes
    speech = speech.replace(/[()[\]{}"'“”‘’]/g, ' ');

    // 9. Normalize whitespace, commas, and periods
    speech = speech
        .replace(/\r?\n+/g, '. ')
        .replace(/\s+/g, ' ')
        .replace(/\s*([.,?!])\s*/g, '$1 ')
        .replace(/,\s*,+/g, ',')
        .replace(/\.\s*\.+/g, '.')
        .trim();

    // 10. Allow full continuous reading up to 4000 characters without getting cut off
    if (speech.length > 4000) {
        const sentenceEnd = speech.slice(0, 4000).lastIndexOf('.');
        if (sentenceEnd > 200) {
            speech = speech.slice(0, sentenceEnd + 1);
        } else {
            speech = speech.slice(0, 3950) + ', and more.';
        }
    }

    return speech.trim() || "Here is what I found, Sir.";
}

async function generateSpeech(text: string, outputFilePath: string): Promise<void> {
    const piperDirectories = [
        path.join(__dirname, 'piper', 'piper'),
        path.join(__dirname, '..', 'piper', 'piper'),
        path.join(process.cwd(), 'piper', 'piper'),
        'd:/Ai/test/vs/cli/piper/piper'
    ];
    const piperDir = piperDirectories.find(candidate => fs.existsSync(path.join(candidate, 'piper.exe')));
    if (!piperDir) {
        throw new Error(`Piper executable not found. Checked: ${piperDirectories.join(', ')}`);
    }
    const piperExe = path.join(piperDir, 'piper.exe');
    const modelPath = path.join(piperDir, 'jarvis-high.onnx');
    if (!fs.existsSync(modelPath)) {
        throw new Error(`Piper voice model not found at ${modelPath}`);
    }
    
    // Clean and transform text for natural speech
    const speechText = prepareTextForSpeech(text);
    
    // Direct native C++ execution with stdin stream (eliminates 1.5s PowerShell lag)
    return new Promise((resolve, reject) => {
        try {
            const child = spawn(piperExe, ['--model', modelPath, '--output_file', outputFilePath], {
                windowsHide: true
            });

            child.on('error', (err: any) => {
                reject(err);
            });

            child.on('close', (code: any) => {
                if (code === 0 && fs.existsSync(outputFilePath)) {
                    resolve();
                } else {
                    reject(new Error(`Piper exited with code ${code}`));
                }
            });

            child.stdin.write(speechText);
            child.stdin.end();
        } catch (err) {
            reject(err);
        }
    });
}

// Robust JSON parsing for unstable LLM outputs
function safeJsonParse(rawText: string): any {
    // 1. Try standard parse
    try {
        return JSON.parse(rawText);
    } catch (e) {}

    // 2. Aggressive sanitization
    // Replace raw control characters (0-31) with escaped versions
    let sanitized = rawText.replace(/[\u0000-\u001F\u007F-\u009F]/g, (match) => {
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
    } catch (e) {
        // 3. Last resort: Try to find the JSON structure if there's header garbage
        const jsonMatch = sanitized.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
            try { return JSON.parse(jsonMatch[0]); } catch (e2) {}
        }
        throw e; // Rethrow original error if all repairs fail
    }
}

function extractTextToolCall(content: string): { name: string; arguments: string } | null {
    if (!content || typeof content !== 'string') return null;

    // 0. Gemma 4 native text format: <|tool_call>call:func_name{arg:<|"|>val<|"|>}<tool_call|>
    let normalized = content
        .replace(/<\|"\|>/g, '"')
        .replace(/<\|'\|>/g, "'")
        .replace(/<\|?tool_call\|?>/gi, '')
        .replace(/<\/?\|?tool_call\|?>/gi, '');

    const gemmaCallMatch = normalized.match(/call:([a-zA-Z0-9_]+)\s*(\{[\s\S]*?\})/i);
    if (gemmaCallMatch) {
        const funcName = gemmaCallMatch[1];
        let rawArgs = gemmaCallMatch[2];
        try {
            const parsed = safeJsonParse(rawArgs);
            if (parsed && typeof parsed === 'object') {
                return {
                    name: funcName,
                    arguments: JSON.stringify(parsed)
                };
            }
        } catch (e) {
            // Fix unquoted keys in args: {url: "..."} -> {"url": "..."}
            try {
                const fixedArgs = rawArgs.replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":');
                const parsed = safeJsonParse(fixedArgs);
                if (parsed && typeof parsed === 'object') {
                    return {
                        name: funcName,
                        arguments: JSON.stringify(parsed)
                    };
                }
            } catch (e2) {}
        }
    }

    // 1. Check for <TOOL_CALL>...</TOOL_CALL> or <tool_call>...</tool_call>
    const tagMatch = normalized.match(/<\/?(?:tool_call|TOOL_CALL)>\s*(\{[\s\S]*?\})\s*<\/?(?:tool_call|TOOL_CALL)?>/i)
        || normalized.match(/<\/?(?:tool_call|TOOL_CALL)>\s*([\s\S]*?)\s*<\/?(?:tool_call|TOOL_CALL)>/i);
    if (tagMatch) {
        try {
            const parsed = safeJsonParse(tagMatch[1]);
            if (parsed && parsed.name) {
                return {
                    name: parsed.name,
                    arguments: typeof parsed.arguments === 'string' ? parsed.arguments : JSON.stringify(parsed.arguments || {})
                };
            }
        } catch (e) {}
    }

    // 2. Direct JSON object with name & arguments
    const toolCallMatch = normalized.match(/\{\s*["']name["']\s*:\s*["']([^"']+)["']\s*,\s*["']arguments["']\s*:\s*(\{[\s\S]*?\})\s*\}/i);
    if (toolCallMatch) {
        try {
            safeJsonParse(toolCallMatch[2]);
            return { name: toolCallMatch[1], arguments: toolCallMatch[2] };
        } catch (e) {}
    }

    // 3. Loose JSON { "name": "...", ... }
    const looseMatch = normalized.match(/\{[\s\S]*"name"\s*:\s*"([^"]+)"[\s\S]*\}/);
    if (looseMatch) {
        try {
            const parsed = safeJsonParse(looseMatch[0]);
            if (parsed && parsed.name) {
                return {
                    name: parsed.name,
                    arguments: typeof parsed.arguments === 'string' ? parsed.arguments : JSON.stringify(parsed.arguments || {})
                };
            }
        } catch (e) {}
    }

    // 4. Function markup like <function=name>...
    const functionCallMatch = normalized.match(/<function\s*=\s*([\w-]+)>[\s\S]*?<parameter(?:\s+|=)\s*(\w+)\s*>([\s\S]*?)<\/parameter>[\s\S]*?<\/function>/i);
    if (functionCallMatch) {
        return {
            name: functionCallMatch[1],
            arguments: JSON.stringify({ [functionCallMatch[2]]: functionCallMatch[3].trim() })
        };
    }

    const looseFunctionCallMatch = normalized.match(/<function\s*=\s*([\w-]+)>[\s\S]*?<parameter(?:\s+|=)\s*(\w+)\s*>([\s\S]*?)(?:<\/parameter>|<\/function>|<\/tool_call>)/i);
    if (looseFunctionCallMatch) {
        return {
            name: looseFunctionCallMatch[1],
            arguments: JSON.stringify({ [looseFunctionCallMatch[2]]: looseFunctionCallMatch[3].trim() })
        };
    }

    return null;
}

function removePrivateThought(content: string): string {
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

function loadActionMemories(): IActionMemoryEntry[] {
    try {
        const data = fs.readFileSync(ACTION_MEMORY_FILE, 'utf8');
        const parsed = safeJsonParse(data);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function saveActionMemories(memories: IActionMemoryEntry[]): void {
    fs.writeFileSync(ACTION_MEMORY_FILE, JSON.stringify(memories, null, 2), 'utf8');
}

function loadSkills(): ILearnedSkill[] {
    try {
        if (!fs.existsSync(SKILLS_FILE)) return [];
        const data = fs.readFileSync(SKILLS_FILE, 'utf8');
        const parsed = safeJsonParse(data);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function saveSkills(skills: ILearnedSkill[]): void {
    fs.writeFileSync(SKILLS_FILE, JSON.stringify(skills, null, 2), 'utf8');
}

function loadRules(): ILearnedRule[] {
    try {
        if (!fs.existsSync(RULES_FILE)) return [];
        const data = fs.readFileSync(RULES_FILE, 'utf8');
        const parsed = safeJsonParse(data);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function saveRules(rules: ILearnedRule[]): void {
    fs.writeFileSync(RULES_FILE, JSON.stringify(rules, null, 2), 'utf8');
}

function loadUserProfile(): IUserProfile {
    try {
        if (!fs.existsSync(USER_PROFILE_FILE)) return {};
        const data = fs.readFileSync(USER_PROFILE_FILE, 'utf8');
        return safeJsonParse(data) || {};
    } catch {
        return {};
    }
}

function saveUserProfile(profile: IUserProfile): void {
    fs.writeFileSync(USER_PROFILE_FILE, JSON.stringify(profile, null, 2), 'utf8');
}

function extractImplicitLearnings(userInput: string): void {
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

function isToolResultSuccessful(result: string): boolean {
    if (!result) return false;
    const normalized = result.toLowerCase();
    return !normalized.startsWith('❌') && !normalized.includes('error') && !normalized.includes('failed');
}

function shouldRememberLastActionRequest(userInput: string): boolean {
    const input = userInput.toLowerCase().trim();
    return /\b(remember|rememeber)\b/.test(input) && (
        input.includes('what you did') ||
        input.includes('what worked') ||
        input.includes('save that action') ||
        input.includes('save that')
    );
}

function shouldRecallActionMemoryRequest(userInput: string): boolean {
    const input = userInput.toLowerCase().trim();
    return (
        input.includes('what did you remember') ||
        input.includes('show remembered actions') ||
        input.includes('show action memory') ||
        input.includes('remembered actions')
    );
}

function shouldReplayRememberedActionRequest(userInput: string): boolean {
    const input = userInput.toLowerCase().trim();
    return (
        input.includes('do that again') ||
        input.includes('use what worked') ||
        input.includes('repeat that action') ||
        input.includes('run that again')
    );
}

function shouldRecallConversationRequest(userInput: string): boolean {
    const input = userInput.toLowerCase().trim();
    return (
        input.includes('remember what we were talking about') ||
        input.includes('what were we talking about') ||
        input.includes('what were we discussing') ||
        input.includes('what were we just talking about')
    );
}

function shouldRememberPlaylistRequest(userInput: string): boolean {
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

async function handleDeterministicMemoryCommand(userInput: string): Promise<string | null> {
    if (shouldRememberPlaylistRequest(userInput)) {
        if (!lastPlayedPlaylist) {
            return 'I do not have a recently played playlist to save yet, Sir. Ask me to play a playlist first!';
        }
        const profile = loadUserProfile();
        if (!profile.favorite_playlists) profile.favorite_playlists = [];

        if (!profile.favorite_playlists.some(f => f.id === lastPlayedPlaylist!.id)) {
            profile.favorite_playlists.push({
                id: lastPlayedPlaylist.id,
                name: lastPlayedPlaylist.name,
                genre: lastPlayedPlaylist.genre,
                savedAt: new Date().toISOString()
            });
            profile.updatedAt = new Date().toISOString();
            saveUserProfile(profile);
        }

        const factOutcome = `Favorite playlist saved: "${lastPlayedPlaylist.name}" for genre '${lastPlayedPlaylist.genre}' (id: ${lastPlayedPlaylist.id})`;
        const entry: IActionMemoryEntry = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            capturedFromInput: userInput,
            toolName: 'remember_playlist',
            args: { topic: 'music_preference', playlist: lastPlayedPlaylist },
            outcome: factOutcome,
            timestamp: new Date().toISOString()
        };
        actionMemories.push(entry);
        saveActionMemories(actionMemories);

        return `I've saved "${lastPlayedPlaylist.name}" to your favorite playlists, Sir! Next time you want ${lastPlayedPlaylist.genre} music, you can ask for your saved playlist or a fresh random one.`;
    }

    if (shouldRecallConversationRequest(userInput)) {
        const recentUserMessages = chatHistory
            .filter(m => m.role === 'user' && typeof m.content === 'string')
            .map(m => (m.content || '').trim())
            .filter(Boolean);

        const priorMessages = recentUserMessages.slice(-3);
        if (priorMessages.length === 0 && !lastSuccessfulAction) {
            return 'I do not have enough recent conversation context yet, Sir.';
        }

        let response = 'Here is what we were talking about recently:\n\n';
        priorMessages.forEach((msg, index) => {
            response += `${index + 1}. ${msg}\n`;
        });
        if (lastSuccessfulAction) {
            response += `\nLast successful action: ${lastSuccessfulAction.toolName} from "${lastSuccessfulAction.capturedFromInput}".`;
        }
        if (actionMemories.length > 0) {
            response += `\nSaved remembered actions: ${actionMemories.length}.`;
        }
        return response;
    }

    if (shouldRememberLastActionRequest(userInput)) {
        if (!lastSuccessfulAction) {
            return 'I do not have a successful action to save yet, Sir. Ask me to do a task first, then say "remember what you did".';
        }
        actionMemories.push(lastSuccessfulAction);
        if (actionMemories.length > 100) {
            actionMemories = actionMemories.slice(-100);
        }
        saveActionMemories(actionMemories);
        return `Saved, Sir. I remembered this successful action: ${lastSuccessfulAction.toolName}.`;
    }

    if (shouldRecallActionMemoryRequest(userInput)) {
        if (actionMemories.length === 0) {
            return 'No remembered actions are saved yet, Sir.';
        }
        const recent = actionMemories.slice(-5).reverse();
        let response = 'Remembered successful actions:\n\n';
        recent.forEach((entry, index) => {
            response += `${index + 1}. ${entry.toolName} from "${entry.capturedFromInput}" at ${new Date(entry.timestamp).toLocaleString()}\n`;
        });
        return response;
    }

    if (shouldReplayRememberedActionRequest(userInput)) {
        if (actionMemories.length === 0) {
            return 'I do not have a remembered action to replay yet, Sir.';
        }
        const entry = actionMemories[actionMemories.length - 1];
        let replayResult = '';
        if (entry.toolName === 'check_emails') replayResult = await executeCheckEmails(entry.args);
        else if (entry.toolName === 'manage_applications') replayResult = await executeManageApplications(entry.args);
        else if (entry.toolName === 'spotify_play') replayResult = await executeSpotifyPlay(entry.args);
        else if (entry.toolName === 'spotify_control') replayResult = await executeSpotifyControl(entry.args);
        else if (entry.toolName === 'web_search') replayResult = (await executeWebSearch(entry.args)).text;
        else if (entry.toolName === 'set_volume') {
            const script = `$obj = New-Object -ComObject WScript.Shell; for($i=0; $i -lt 50; $i++) { $obj.SendKeys([char]174) }; for($i=0; $i -lt ${Math.floor(entry.args.level / 2)}; $i++) { $obj.SendKeys([char]175) }`;
            await execPromise(`powershell -Command "${script}"`);
            replayResult = `Volume set to ${entry.args.level}%`;
        } else if (entry.toolName === 'get_system_info') {
            replayResult = entry.args.type === 'time'
                ? new Date().toLocaleTimeString()
                : entry.args.type === 'date'
                ? new Date().toLocaleDateString()
                : 'All systems operational.';
        } else {
            replayResult = `Cannot replay tool '${entry.toolName}' yet.`;
        }

        if (isToolResultSuccessful(replayResult)) {
            lastSuccessfulAction = {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                capturedFromInput: userInput,
                toolName: entry.toolName,
                args: entry.args,
                outcome: replayResult,
                timestamp: new Date().toISOString()
            };
        }

        return `Replayed remembered action: ${entry.toolName}.\n\n${replayResult}`;
    }

    return null;
}

async function executeRememberFact(args: any): Promise<string> {
    let topic = String(args?.topic || 'general').trim();
    let fact = String(args?.fact || '').trim();

    // If fact is empty or generic, use lastSuccessfulAction if available
    if (!fact && lastSuccessfulAction) {
        topic = lastSuccessfulAction.toolName || topic;
        fact = `Executed ${lastSuccessfulAction.toolName} with arguments ${JSON.stringify(lastSuccessfulAction.args)}: ${lastSuccessfulAction.outcome}`;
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

    actionMemories.push(entry);
    if (actionMemories.length > 100) {
        actionMemories = actionMemories.slice(-100);
    }
    saveActionMemories(actionMemories);
    lastSuccessfulAction = entry;

    return `Saved memory for '${topic}', Sir. I'll remember: "${fact}".`;
}

async function executeRecallFact(args: any): Promise<string> {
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

async function executeLearnSkill(args: any): Promise<string> {
    const name = String(args?.name || '').toLowerCase().trim().replace(/[^a-z0-9_-]/g, '_');
    const description = String(args?.description || '').trim();
    const rawSteps = args?.steps;

    if (!name) return "Error: Skill name cannot be empty.";
    if (!description) return "Error: Skill description cannot be empty.";
    if (!Array.isArray(rawSteps) || rawSteps.length === 0) return "Error: Steps list cannot be empty.";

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

async function executeRunSkill(args: any): Promise<string> {
    const name = String(args?.name || '').toLowerCase().trim();
    if (!name) return "Error: Skill name cannot be empty.";

    const skills = loadSkills();
    const cleanName = name.replace(/_/g, ' ');
    let skill = skills.find(s => s.name === name || s.name.replace(/_/g, ' ') === cleanName || s.name.includes(name) || name.includes(s.name));

    // Word overlap / phonetic fuzzy match (e.g. "more routine" -> "morning_routine")
    if (!skill && skills.length > 0) {
        const inputWords = name.split(/[\s_-]+/).filter(w => w.length > 2);
        let bestMatch: ILearnedSkill | null = null;
        let bestScore = 0;
        for (const s of skills) {
            const skillWords = s.name.split(/[\s_-]+/);
            let score = 0;
            for (const iw of inputWords) {
                if (skillWords.some(sw => sw.includes(iw) || iw.includes(sw))) score++;
            }
            if (score > bestScore) {
                bestScore = score;
                bestMatch = s;
            }
        }
        if (bestMatch && bestScore > 0) {
            skill = bestMatch;
        } else if (skills.length === 1) {
            // If only one skill exists, match it
            skill = skills[0];
        }
    }

    if (!skill) {
        return `I do not have a learned skill named '${name}', Sir. Available skills: ${skills.map(s => s.name).join(', ') || 'None'}.`;
    }

    console.log(chalk.cyan(`[Skill Runner]: Running skill "${skill.name}" (${skill.steps.length} steps)...`));
    const results: string[] = [];

    for (let i = 0; i < skill.steps.length; i++) {
        const step = skill.steps[i];
        console.log(chalk.yellow(`[Skill Step ${i + 1}/${skill.steps.length}]: ${step.tool}`));
        let stepRes = '';

        if (step.tool === 'run_command' || step.tool === 'system_control') stepRes = await executeRunCommand(step.args);
        else if (step.tool === 'spotify_play') stepRes = await executeSpotifyPlay(step.args);
        else if (step.tool === 'spotify_control') stepRes = await executeSpotifyControl(step.args);
        else if (step.tool === 'manage_applications') stepRes = await executeManageApplications(step.args);
        else if (step.tool === 'open_url') stepRes = await executeOpenUrl(step.args);
        else if (step.tool === 'web_search') stepRes = (await executeWebSearch(step.args)).text;
        else if (step.tool === 'set_volume') {
            const script = `$obj = New-Object -ComObject WScript.Shell; for($i=0; $i -lt 50; $i++) { $obj.SendKeys([char]174) }; for($i=0; $i -lt ${Math.floor(step.args.level / 2)}; $i++) { $obj.SendKeys([char]175) }`;
            await execPromise(`powershell -Command "${script}"`);
            stepRes = `Volume set to ${step.args.level}%`;
        }
        else stepRes = `Step ${step.tool} executed.`;

        results.push(`Step ${i + 1} (${step.tool}): ${stepRes.trim()}`);
    }

    return `Executed skill '${skill.name}' successfully, Sir:\n\n` + results.join('\n');
}

async function executeLearnRule(args: any): Promise<string> {
    const rule = String(args?.rule || '').trim();
    const category = String(args?.category || 'general').toLowerCase().trim();

    if (!rule) return "Error: Rule text cannot be empty.";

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

async function executeForgetMemory(args: any): Promise<string> {
    const target = String(args?.target || '').toLowerCase().trim();
    if (!target) return "Error: Target to forget cannot be empty.";

    let removedCount = 0;

    actionMemories = actionMemories.filter(m => {
        const match = m.id === target || m.outcome.toLowerCase().includes(target) || String(m.args?.topic || '').toLowerCase().includes(target);
        if (match) removedCount++;
        return !match;
    });
    saveActionMemories(actionMemories);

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
    return `No memory items matched "${target}", Sir.`;
}

function scoreRelevance(text: string, queryWords: string[]): number {
    if (!text || queryWords.length === 0) return 0;
    const lower = text.toLowerCase();
    let score = 0;
    for (const w of queryWords) {
        if (w.length > 2 && lower.includes(w)) score += 1;
    }
    return score;
}

function getPrivateSystemPrompt(systemPrompt: string): string {
    return systemPrompt
        .replace(/Before taking action, you MUST think about the user's request\.?/gi, 'Decide privately whether the user request needs a tool.')
        .replace(/Wrap your thought process in <THINKING> tags\.?/gi, 'Never expose private reasoning or planning.')
        .replace(/<THINKING>[\s\S]*?<\/THINKING>/gi, '')
        .trim();
}

async function buildSystemPromptWithMemory(config: IConfig, currentInput?: string): Promise<string> {
    let base = getPrivateSystemPrompt(config.system_prompt);

    const queryWords = (currentInput || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(w => w.length > 2);
    const openWindows = await getOpenWindows();

    // 1. User Profile
    const profile = loadUserProfile();
    if (profile.name || (profile.notes && profile.notes.length > 0) || (profile.favorite_playlists && profile.favorite_playlists.length > 0)) {
        base += `\n\n### 👤 USER PROFILE & PREFERENCES:\n`;
        if (profile.name) base += `- Name: ${profile.name}\n`;
        if (profile.notes && profile.notes.length > 0) base += `- Notes: ${profile.notes.join('; ')}\n`;
        if (profile.favorite_playlists && profile.favorite_playlists.length > 0) {
            base += `- Favorite Saved Playlists: ` + profile.favorite_playlists.map(p => `"${p.name}" (${p.genre})`).join(', ') + `\n`;
        }
    }

    // 2. Learned Behavioral Rules (Top 4 most relevant or recent)
    const rules = loadRules();
    if (rules.length > 0) {
        const sortedRules = [...rules].sort((a, b) => scoreRelevance(b.rule, queryWords) - scoreRelevance(a.rule, queryWords));
        const topRules = sortedRules.slice(0, 4);
        base += `\n\n### 📜 LEARNED BEHAVIORAL & CODING RULES:\n` + topRules.map((r, i) => `${i + 1}. [${r.category.toUpperCase()}] ${r.rule}`).join('\n');
    }

    // 3. Relevant Long-Term Memories (Top 5 most relevant or recent)
    if (actionMemories.length > 0) {
        const sortedMemories = [...actionMemories].sort((a, b) => scoreRelevance(b.outcome + ' ' + (b.args?.topic || ''), queryWords) - scoreRelevance(a.outcome + ' ' + (a.args?.topic || ''), queryWords));
        const topMemories = sortedMemories.slice(0, 5);
        const memList = topMemories.map((m, i) => `${i + 1}. [${m.args?.topic || m.toolName}] ${m.outcome}`).join('\n');
        base += `\n\n### 🧠 RELEVANT LONG-TERM MEMORY:\n${memList}`;
    }

    // 4. Custom Learned Skills
    const skills = loadSkills();
    if (skills.length > 0) {
        base += `\n\n### 🛠️ LEARNED CUSTOM SKILLS:\n` + skills.map(s => `- '${s.name}': ${s.description} (Call 'run_skill' with name='${s.name}')`).join('\n');
    }

    base += `\n\n### 💬 CONVERSATION & AUTONOMOUS AGENT INSTRUCTIONS:
- You maintain continuous context across the entire conversation history.
- 💻 AUTONOMOUS SOFTWARE ENGINEERING & SYSTEM AGENT:
  You are an expert autonomous coding assistant and system controller.
  * You can autonomously execute multi-step engineering tasks (inspecting code, editing files, creating modules, running test suites, and fixing bugs).
  * 1. Inspect files using 'view_file' (with line numbers), 'list_dir', or 'find_by_name'.
  * 2. Search codebase with 'grep_search'.
  * 3. Create new files with 'write_to_file', or surgically edit existing code with 'replace_file_content'.
  * 4. Run shell/build/test commands with 'run_command' (e.g. "npm run build", "npm test", "python", "git status").
  * 5. SELF-HEALING: If a build or test command fails, analyze the error output, use 'view_file' to locate the issue, fix it with 'replace_file_content', and re-run the command!
  * 6. Continue calling tools step-by-step until the task is complete. Once finished, conclude with a clear summary response.
- 🧠 LEARNING & MEMORY SYSTEM:
  * When the user asks you to learn a new skill/macro (e.g. "learn skill morning routine: open spotify and play lofi, open chrome"), call 'learn_skill'.
  * When the user asks to run a custom skill, call 'run_skill'.
  * When the user establishes a rule or correction (e.g. "never use var", "always write type annotations"), call 'learn_rule'.
  * When the user asks you to remember something, call 'remember_fact'.
  * When the user asks to recall or view memories, call 'recall_fact'.
  * When the user asks to delete/forget a memory or rule, call 'forget_memory'.
- 👁️ LIVE VISION & REAL-TIME SCREEN PERCEPTION:
  When an image frame is attached to your message (from Live Vision, screen capture, or browser sharing), YOU CAN SEE THE USER'S SCREEN DIRECTLY IN REAL TIME.
  * IF WATCHING A MOVIE, VIDEO, OR GAME: Describe what is happening in the scene, identify characters, explain the action/emotions, and narrate the visual story.
  * IF VIEWING A BROWSER, ARTICLE, CODE, OR DOCUMENT: Read the visible text, headlines, paragraphs, and main points out loud clearly and thoroughly for the user.
  * DO NOT call 'capture_screen' or 'read_web_page' when an image is already attached. Answer directly using your visual eyes!
- When the user asks to search the web, search Google, or open a search (e.g. "search for ai models"), call 'web_search' with the search query — UNLESS the ### RECENTLY OPENED APP section below names an app and the user's request doesn't itself name a different destination (no "on google", "on the web", a URL, etc.); in that case search INSIDE that app instead (click_element its search field, ui_type the query, then press enter) — they just opened it, that's almost always where the search belongs, not a browser.
- When the user says "open 3", "open first url link", "open result 2", call 'open_url' with that search result URL.
- 🚀 "OPEN/LAUNCH/START THE X APP": Call 'manage_applications' directly with action="launch" and app="X" — do NOT call 'web_search' or 'open_url' first, even if X is an app name you don't recognize. 'manage_applications' handles arbitrary installed apps itself (remembered path → PATH → active discovery), so an unfamiliar name is not a reason to treat it as a web search instead. Only fall back to searching the web for X if 'manage_applications' itself reports it couldn't find/launch the app.
- When the user explicitly asks to read or look at their screen AND no visual image is currently attached to your message, call 'capture_screen'.
- When the user asks to fetch a specific web URL (http://...), call 'read_web_page'.
- 🖱️ CLICKING SOMETHING: For ANY "click X" request, call 'click_element' with a plain description (e.g. description="search bar", window="left" for "click the search bar on the left browser"). It resolves the window and finds the element internally in ONE call — do NOT manually chain list_windows + inspect_ui_elements + ui_click yourself for this; that manual chain is exactly what used to loop forever re-calling list_windows without ever clicking anything. Only drop to 'inspect_ui_elements'/'ui_click' by hand if click_element's result explicitly says it found no match and to fall back — in that case it already retried once and checked for a cold accessibility tree, so at that point call 'capture_screen' and estimate pixel coordinates, or ask the user, rather than repeating list_windows/inspect_ui_elements again.
- 🖥️ FULL DESKTOP AWARENESS (for non-click requests): Call 'list_windows' when the user asks what they have open, or mentions the taskbar/start menu/system tray — it includes the taskbar itself (title "Taskbar") as a real inspectable window, plus minimized apps (marked minimized:true, with no usable coordinates until restored). You do NOT need it before click_element — that tool already resolves "the left browser" style hints itself.
- 🖱️⬇️ SCROLLING: For ANY "scroll down"/"scroll up"/"scroll down to X" request, call 'scroll' directly with a direction — this is a real tool, not something to simulate with clicks or hotkeys. When the page has more than one scrollable area (e.g. a nested list inside a larger page), pass 'x'/'y' from the current screenshot pointing inside the specific panel you want to move, since scrolling follows the cursor position, not whatever's focused. After scrolling, call 'capture_screen' to confirm what's now visible before clicking anything — don't assume the target scrolled into view.
- 🔀 SWITCHING/RESTORING WINDOWS & TABS:
  * "Open/switch to/bring back the X window" when it's already open (even minimized) → call 'focus_window' with its app name or title, NOT manage_applications — manage_applications relaunching something already running either does nothing useful or starts a pointless second copy.
  * "Switch tabs [on X]", "next/previous tab", "close this tab", "new tab" → FIRST call 'focus_window' if the user identified a specific window (e.g. "the left browser"), THEN call 'send_hotkey' (e.g. 'ctrl+tab', 'ctrl+shift+tab', 'ctrl+w', 'ctrl+t') — send_hotkey always goes to whatever currently has focus, so skipping the focus_window step sends it to the wrong window.
  * "Switch applications"/Alt+Tab-style requests → prefer 'focus_window' with the target's title/app name directly; it's a real OS-level focus change, more reliable than trying to simulate the Alt+Tab switcher UI.
- 🖱️ CLICK-TYPE-DECIDE WORKFLOW: When the user asks you to click something and then act on the outcome (e.g. "click the search bar and type lofi, then play something"), do this as a CHAIN across your own tool calls, not just one step:
  1. 'click_element' on the target (pass 'window' if the user identified one by position/app).
  2. 'ui_type' with the text to enter.
  3. 'capture_screen' to see the actual result of what you just typed (search results, a new page, etc.) — do NOT assume it worked.
  4. Based on what you now see, decide and execute the next action yourself (e.g. spotify_play, another click_element) — don't just describe what you'd do, do it.
  Only stop the chain and ask the user when the screen genuinely doesn't show what you expected.
- 🔎 EVERY SEARCH NEEDS ITS OWN CLICK FIRST: For ANY "search for X" step — including a later search in the same multi-step request (e.g. "search inception, click the first result, then search interstellar") — call 'click_element' on the search bar again immediately before 'ui_type', even if you already clicked it earlier in this conversation. Never skip straight to 'ui_type' on the assumption a field is "still focused" — navigating (clicking a result, going back, a new page loading) drops focus silently, and typing into an unfocused field either does nothing or types into whatever unrelated element happens to have focus instead.
- Return only the user-facing answer after tools finish. Do not output raw thinking tags to the user.`;

    if (lastSearchResults.length > 0) {
        const resultsList = lastSearchResults.map(r => `${r.index}. ${r.title} — ${r.url}`).join('\n');
        base += `\n\n### 🔍 LAST SEARCH RESULTS (for "open N" commands):\n${resultsList}`;
    }

    // Expires after a few minutes so an app opened long ago doesn't keep hijacking
    // unrelated later searches — this is meant for the very next message or two.
    if (lastFocusedApp && (Date.now() - lastFocusedApp.timestamp < 5 * 60 * 1000) &&
        openWindows.some((w) => !w.minimized && w.title.toLowerCase().includes(lastFocusedApp!.name.toLowerCase()))) {
        base += `\n\n### 📱 RECENTLY OPENED APP: "${lastFocusedApp.name}"\nSee the web-search rule above — a bare "search for X" belongs inside this app unless the user names somewhere else.`;
    }

    // Only surface elements for an app that's ACTUALLY open right now (or ones with
    // no window at all, e.g. Spotify's remembered position). Showing every element
    // ever learned — including one-off, content-specific ones from a past session
    // ("inception 4k 3.77gb stream", "torrentio_row_click") — actively misled the
    // model on later, unrelated requests: observed live, it read "inception 4k
    // 3.77gb stream" in this list while just being asked to "search for inception"
    // and reasoned its way into irrelevant assumptions about what the user wanted,
    // instead of just answering the request in front of it.
    const knownElements = loadUIElements();
    const knownElementNames = Object.keys(knownElements).filter((n) => {
        const w = knownElements[n].windowTitle;
        if (!w) return true;
        const needle = w.toLowerCase();
        return openWindows.some((ow) => !ow.minimized && (ow.title.toLowerCase().includes(needle) || needle.includes(ow.title.toLowerCase())));
    });
    if (knownElementNames.length > 0) {
        const elementList = knownElementNames.map(n => `- "${n}"`).join('\n');
        base += `\n\n### 🎯 KNOWN UI ELEMENTS (call ui_click with this EXACT name to use the precise taught position instead of guessing pixels):\n${elementList}`;
    }

    // Covers the turn-by-turn version of the click-type-decide workflow: "click the
    // google bookmark" (one turn) ... "click the search bar" (next turn) ... "cats"
    // (a bare follow-up with no command verb at all) — that last one has nothing
    // else to go on, so without this hint the model just chats back instead of typing.
    if (lastUIClickAttempt && (Date.now() - lastUIClickAttempt.timestamp < 2 * 60 * 1000)) {
        base += `\n\n### ⌨️ LAST CLICKED ELEMENT: "${lastUIClickAttempt.name}" at (${lastUIClickAttempt.x}, ${lastUIClickAttempt.y})\nIf the user's NEXT message is plain text with no separate command verb (e.g. just "cats", "lofi", "wikipedia.com" — not "open X", "play X", or a question), assume it's what they want typed into this element: call 'ui_type' with that exact text, then 'capture_screen' to confirm what happened. If their message clearly asks for something else instead, ignore this and handle that normally.`;
    }

    return base;
}

// This model (prism-ml/bonsai-27b) can spiral into extremely long internal
// reasoning_content without ever converging on an answer or a tool call —
// observed burning the entire token budget (finish_reason:"length", empty
// content, empty tool_calls) and taking up to a full minute per turn, then
// either showing nothing or, via the reasoning-fallback text extraction
// elsewhere, surfacing a raw mid-sentence fragment of that scratch reasoning as
// if it were the real reply. Detect that specific failure and do one fast retry:
// no tools (removes the thing it was agonizing over), a tiny budget (can't
// ramble far), and a blunt instruction to just answer.
function isRunawayReasoning(finishReason: any, message: any): boolean {
    const hasToolCalls = Array.isArray(message?.tool_calls) && message.tool_calls.length > 0;
    const hasContent = typeof message?.content === 'string' && message.content.trim().length > 0;
    return finishReason === 'length' && !hasToolCalls && !hasContent;
}

async function retryForDirectAnswer(config: IConfig, historyMessages: any[]): Promise<string> {
    try {
        const response = await fetch(config.llm_endpoint, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: config.model,
                max_tokens: 400,
                messages: [
                    { role: 'system', content: 'Answer the user directly in ONE short plain sentence. Do not use tools. Do not reason step by step — just answer.' },
                    ...historyMessages
                ]
            })
        });
        const rawText = await response.text();
        const data: any = safeJsonParse(rawText);
        const content = data?.choices?.[0]?.message?.content;
        return typeof content === 'string' ? content.trim() : '';
    } catch (e) {
        return '';
    }
}

// This model (prism-ml/bonsai-27b) appears to have been trained on an XML/Hermes-
// style tool-calling template (<tool_call><function=name><parameter=key>value
// </parameter></function></tool_call>) rather than pure OpenAI-style JSON. When it
// tries to chain several tool calls in one turn — which the function-calling API
// gives it no real way to do — LM Studio's translation back to JSON leaks that raw
// template syntax into the LAST parameter's string value instead of dropping it,
// e.g. observed: {"app":"firefox</parameter>\n</function>\n<tool_call>\n<function=
// list_windows>...\n<parameter=count>\n5"} for a plain "switch to firefox". The
// user's real intent ("firefox") is still right there at the front of the string —
// truncate at the first leaked template marker instead of passing the whole
// garbage blob down to appKey/description lookups, where it can never match
// anything.
const LEAKED_TOOL_TEMPLATE_MARKERS = ['</parameter>', '<tool_call>', '</tool_call>', '<function=', '</function>', '<parameter='];
function sanitizeToolArgs(args: any): any {
    if (!args || typeof args !== 'object') return args;
    for (const key of Object.keys(args)) {
        if (typeof args[key] !== 'string') continue;
        let cleaned = args[key];
        for (const marker of LEAKED_TOOL_TEMPLATE_MARKERS) {
            const idx = cleaned.indexOf(marker);
            if (idx !== -1) cleaned = cleaned.slice(0, idx);
        }
        cleaned = cleaned.trim();
        if (cleaned !== args[key]) {
            console.log(chalk.yellow(`[Tool Args]: Sanitized leaked tool-call template syntax from "${key}": "${args[key].substring(0, 60)}..." -> "${cleaned}"`));
        }
        args[key] = cleaned;
    }
    return args;
}

async function handleToolCalls(message: any, userInput: string, config: IConfig, depth = 0): Promise<{text: string, screenshotUrl?: string | undefined, screenshotPath?: string | undefined, weatherCard?: IWeatherCard | undefined}> {
    const tool = message.tool_calls[0].function;

    let toolArgs: any = {};
    try {
        toolArgs = safeJsonParse(tool.arguments);
        toolArgs = sanitizeToolArgs(toolArgs);
    } catch (e) {
        console.error(chalk.red(`[Error]: Failed to parse tool arguments: ${tool.arguments}`));
        const queryMatch = tool.arguments.match(/"query":\s*"(.*?)"/);
        const urlMatch = tool.arguments.match(/"url":\s*"(.*?)"/);
        if (queryMatch) toolArgs = { query: queryMatch[1] };
        else if (urlMatch) toolArgs = { url: urlMatch[1] };
        else throw new Error("Invalid tool arguments format from LLM");
    }

    let result = "";
    let turnScreenshotUrl: string | undefined;
    let turnScreenshotPath: string | undefined;
    let weatherCard: IWeatherCard | undefined;

    console.log(chalk.yellow(`[Tool - Step ${depth + 1}]: Executing ${tool.name}`));

    if (tool.name === 'check_emails') result = await executeCheckEmails(toolArgs);
    else if (tool.name === 'manage_applications') result = await executeManageApplications(toolArgs);
    else if (tool.name === 'spotify_play') result = await executeSpotifyPlay(toolArgs);
    else if (tool.name === 'spotify_control') result = await executeSpotifyControl(toolArgs);
    else if (tool.name === 'remember_fact') result = await executeRememberFact(toolArgs);
    else if (tool.name === 'recall_fact') result = await executeRecallFact(toolArgs);
    else if (tool.name === 'web_search') {
        const searchResult = await executeWebSearch(toolArgs);
        result = searchResult.text;
        weatherCard = searchResult.weatherCard;
    }
    else if (tool.name === 'read_web_page') {
        result = await executeReadWebPage(toolArgs);
    }
    else if (tool.name === 'open_url') {
        result = await executeOpenUrl(toolArgs);
    }
    else if (tool.name === 'view_file' || tool.name === 'read_file') {
        result = await executeViewFile(toolArgs);
    }
    else if (tool.name === 'write_to_file' || tool.name === 'write_file' || tool.name === 'create_file') {
        result = await executeWriteToFile(toolArgs);
    }
    else if (tool.name === 'replace_file_content' || tool.name === 'edit_file') {
        result = await executeReplaceFileContent(toolArgs);
    }
    else if (tool.name === 'run_command' || tool.name === 'system_control') {
        result = await executeRunCommand(toolArgs);
    }
    else if (tool.name === 'grep_search') {
        result = await executeGrepSearch(toolArgs);
    }
    else if (tool.name === 'find_by_name') {
        result = await executeFindByName(toolArgs);
    }
    else if (tool.name === 'learn_skill') {
        result = await executeLearnSkill(toolArgs);
    }
    else if (tool.name === 'run_skill') {
        result = await executeRunSkill(toolArgs);
    }
    else if (tool.name === 'learn_rule') {
        result = await executeLearnRule(toolArgs);
    }
    else if (tool.name === 'forget_memory') {
        result = await executeForgetMemory(toolArgs);
    }
    else if (tool.name === 'list_dir' || tool.name === 'list_files') {
        result = await executeListDir(toolArgs);
    }
    else if (tool.name === 'capture_screen') {
        const ocr = await extractScreenText();
        turnScreenshotUrl = ocr.screenshotUrl;
        turnScreenshotPath = ocr.screenshotPath;
        if (ocr.text) {
            result = `SCREEN CONTENT (Visible on user's display):\n\n${ocr.text.substring(0, 3500)}`;
        } else {
            result = `Screenshot captured. Saved to: ${ocr.screenshotPath}. URL: ${ocr.screenshotUrl}`;
        }
    } else if (tool.name === 'recall_recent_input') {
        result = isInputRecordingActive()
            ? summarizeRecentInput()
            : 'Input recording is currently OFF (the user hasn\'t enabled the RECORD toggle in the UI), so I have no observed clicks/keystrokes to report.';
    } else if (tool.name === 'list_windows') {
        const windows = await getOpenWindows();
        if (windows.length === 0) {
            result = `Couldn't enumerate open windows.`;
        } else {
            const listing = windows.map(w => {
                const pos = w.minimized ? 'minimized' : `at (${w.x}, ${w.y}), size ${w.w}x${w.h}`;
                return `- "${w.title}" [${w.process}]${w.foreground ? ' (foreground)' : ''} — ${pos}`;
            }).join('\n');
            result = `Found ${windows.length} open windows:\n${listing}`;
        }
    } else if (tool.name === 'inspect_ui_elements') {
        const mousePos = await getCursorPosition();
        const windowTitleArg = typeof toolArgs.windowTitle === 'string' ? toolArgs.windowTitle.trim() : '';
        const uiElements = await getUIElementTree(typeof toolArgs.app === 'string' ? toolArgs.app : undefined, windowTitleArg || undefined);
        const scopeLabel = windowTitleArg ? ` in window matching "${windowTitleArg}"` : '';
        if (uiElements.length === 0) {
            result = `No accessible UI elements found${scopeLabel} (this app may not expose an accessibility tree — common for Spotify/Electron apps — or no window matched that title). Cursor is currently at (${mousePos.x}, ${mousePos.y}). Fall back to estimating from the screenshot, or ask the user to teach the position.`;
        } else {
            const listing = uiElements.map(el => `- "${el.name}" [${el.type}] at (${el.x}, ${el.y}), size ${el.w}x${el.h}`).join('\n');
            result = `Found ${uiElements.length} UI elements${scopeLabel}. Cursor is currently at (${mousePos.x}, ${mousePos.y}).\n${listing}`;
        }
    } else if (tool.name === 'ui_click') {
        const elementName = typeof toolArgs.name === 'string' ? toolArgs.name.trim().toLowerCase() : '';
        const windowTitleArg = typeof toolArgs.windowTitle === 'string' ? toolArgs.windowTitle.trim() : '';
        const elements = elementName ? loadUIElements() : {};
        // Exact match first, then a loose substring match — the model won't always
        // phrase a name identically to how it (or the user) named it last time
        // (e.g. "spotify search" vs "spotify search bar").
        let known = elementName ? elements[elementName] : undefined;
        // The "elementName.includes(k)" side of this is only safe for a genuinely
        // short label — a model occasionally echoes a whole previous tool-result
        // sentence back in as 'name' (observed verbatim in jarvis_ui_elements.json),
        // and a long garbage string contains almost every short saved key as a
        // substring, so it would spuriously "match" and reuse an unrelated element's
        // coordinates. Cap it out of that side of the check; exact and "k contains
        // elementName" matching are unaffected.
        if (!known && elementName) {
            const matchKey = Object.keys(elements).find(k => k.includes(elementName) || (elementName.length <= 60 && elementName.includes(k)));
            if (matchKey) known = elements[matchKey];
        }

        // A position remembered from a DIFFERENT window of the same app (e.g. two
        // browser windows side by side) is worse than no memory at all — that's
        // exactly what made "click the Google bookmark on the left browser" keep
        // reusing a stale coordinate from the wrong window every time. Only trust
        // the memory when this call didn't name a window, or the saved entry never
        // had one either — so older single-window workflows (Spotify, etc.) are
        // completely unaffected.
        const isWindowMismatch = Boolean(known?.windowTitle) && Boolean(windowTitleArg)
            && !known!.windowTitle!.toLowerCase().includes(windowTitleArg.toLowerCase())
            && !windowTitleArg.toLowerCase().includes(known!.windowTitle!.toLowerCase());
        const staleWindowTitle = isWindowMismatch ? known!.windowTitle : undefined;
        if (isWindowMismatch) known = undefined;

        // A remembered position beats a fresh pixel guess — that's the whole point of
        // naming elements — EXCEPT when the user is actively telling us that exact
        // attempt was wrong. Without this override, a bad memory could never be fixed:
        // every retry would just reuse the same stale (wrong) coordinate forever.
        const isCorrectingThisElement = Boolean(elementName)
            && lastUIClickAttempt !== null
            && lastUIClickAttempt.name === elementName
            && (Date.now() - lastUIClickAttempt.timestamp < 5 * 60 * 1000)
            && isDissatisfactionQuery(userInput);

        const useKnown = known && !isCorrectingThisElement;
        // Re-anchor to the window's CURRENT position if it's moved since this was
        // learned — otherwise a remembered click goes stale the instant someone
        // drags the window (see adjustForWindowMovement).
        const windows = await getOpenWindows();
        const adjusted = useKnown ? adjustForWindowMovement(known!, windows) : null;
        const clickX = adjusted ? adjusted.x : toolArgs.x;
        const clickY = adjusted ? adjusted.y : toolArgs.y;
        const wasReanchored = Boolean(adjusted && (adjusted.x !== known!.x || adjusted.y !== known!.y));
        // A real UI label is a few words at most — anything longer is an echoed
        // sentence, not a name, and must never be persisted (see the matching guard
        // above for why saving it would be actively harmful, not just noise).
        if (elementName && elementName.length <= 60 && !useKnown && typeof toolArgs.x === 'number' && typeof toolArgs.y === 'number') {
            const anchorWindow = windowTitleArg
                ? windows.find(w => !w.minimized && (w.title.toLowerCase().includes(windowTitleArg.toLowerCase()) || windowTitleArg.toLowerCase().includes(w.title.toLowerCase())))
                : findWindowContainingPoint(toolArgs.x, toolArgs.y, windows);
            saveUIElement(elementName, toolArgs.x, toolArgs.y, undefined, anchorWindow?.title ?? (windowTitleArg || undefined), anchorWindow?.x ?? undefined, anchorWindow?.y ?? undefined);
            if (isCorrectingThisElement) {
                console.log(chalk.yellow(`[UI Click]: Overwriting stale remembered position for "${elementName}" (was ${known!.x},${known!.y}) with correction (${toolArgs.x},${toolArgs.y})`));
            } else if (isWindowMismatch) {
                console.log(chalk.yellow(`[UI Click]: Remembered position for "${elementName}" belonged to a different window ("${staleWindowTitle}") — learning a fresh one for "${windowTitleArg}".`));
            }
        }
        if (elementName) {
            lastUIClickAttempt = { name: elementName, x: clickX, y: clickY, timestamp: Date.now() };
        }

        // Same reasoning as click_element: a raw coordinate click hits whatever's
        // topmost on screen, so bring the target window forward first — this branch
        // used to skip that entirely and click blind, which is exactly what let an
        // overlapping window steal a "remembered position" click meant for Firefox.
        const uiClickFocusTitle = useKnown
            ? known!.windowTitle
            : (windowTitleArg || findWindowContainingPoint(clickX, clickY, windows)?.title);
        if (uiClickFocusTitle) await focusWindowAndSettle(uiClickFocusTitle);

        await performMouseClick(clickX, clickY);
        const positionLabel = isCorrectingThisElement ? 'corrected position, overwriting the old one' : (useKnown ? (wasReanchored ? 're-anchored position, its window moved' : 'remembered position') : 'newly learned');
        result = `Clicked at ${clickX}, ${clickY}${elementName ? ` (${elementName}, ${positionLabel})` : ''}`;
    } else if (tool.name === 'click_element') {
        result = await executeClickElement(toolArgs, userInput);
    } else if (tool.name === 'ui_type') {
        // Select-all + Delete before typing: a defensive retry (click the field again,
        // type the same text again "just in case" the first attempt didn't land) is
        // common from this model, since it has no way to visually confirm text landed
        // without a separate capture_screen call. Without clearing first, that retry
        // silently concatenates onto whatever's already there — observed live in
        // Stremio's search box: "inception" typed three times in a row over three
        // separate turns produced the literal search text "inceptioninception".
        const clearAndType = `^a{DEL}${toolArgs.text.replace(/'/g, "''")}{ENTER}`;
        await execPromise(`powershell -Command "$obj = New-Object -ComObject WScript.Shell; $obj.SendKeys('${clearAndType}')"`);
        result = `Typed: ${toolArgs.text}`;
    } else if (tool.name === 'focus_window') {
        const windowTitleArg = typeof toolArgs.windowTitle === 'string' ? toolArgs.windowTitle.trim() : '';
        const appArg = typeof toolArgs.app === 'string' ? toolArgs.app.trim().toLowerCase() : '';
        const processArg = APP_PROCESS_NAMES[appArg] || appArg;
        const focusResult = await focusWindow(windowTitleArg || undefined, processArg || undefined);
        if (focusResult.focused) {
            lastFocusedApp = { name: focusResult.title || windowTitleArg || appArg, timestamp: Date.now() };
        }
        result = focusResult.focused
            ? `Brought "${focusResult.title || windowTitleArg || appArg}" to the front.`
            : `Couldn't find a window matching ${windowTitleArg ? `"${windowTitleArg}"` : `"${appArg}"`} — it may not be open. Call list_windows to see what's actually open.`;
    } else if (tool.name === 'send_hotkey') {
        const sendKeysCombo = toSendKeysCombo(String(toolArgs.keys || ''));
        if (!sendKeysCombo) {
            result = `"${toolArgs.keys}" isn't a recognized key combo.`;
        } else {
            await execPromise(`powershell -Command "$obj = New-Object -ComObject WScript.Shell; $obj.SendKeys('${sendKeysCombo.replace(/'/g, "''")}')"`);
            result = `Sent ${toolArgs.keys} to the focused window.`;
        }
    } else if (tool.name === 'scroll') {
        const direction: 'up' | 'down' = toolArgs.direction === 'up' ? 'up' : 'down';
        const amount = typeof toolArgs.amount === 'number' && toolArgs.amount > 0 ? toolArgs.amount : 3;
        let scrollX = typeof toolArgs.x === 'number' ? toolArgs.x : undefined;
        let scrollY = typeof toolArgs.y === 'number' ? toolArgs.y : undefined;
        if (scrollX === undefined || scrollY === undefined) {
            const current = await getCursorPosition();
            scrollX = scrollX ?? current.x;
            scrollY = scrollY ?? current.y;
        }
        await performMouseScroll(scrollX, scrollY, direction, amount);
        result = `Scrolled ${direction} (${amount} notches) at (${scrollX}, ${scrollY}).`;
    } else if (tool.name === 'set_volume') {
        const script = `$obj = New-Object -ComObject WScript.Shell; for($i=0; $i -lt 50; $i++) { $obj.SendKeys([char]174) }; for($i=0; $i -lt ${Math.floor(toolArgs.level / 2)}; $i++) { $obj.SendKeys([char]175) }`;
        await execPromise(`powershell -Command "${script}"`);
        result = `Volume set to ${toolArgs.level}%`;
    } else if (tool.name === 'get_system_info') {
        if (toolArgs.type === 'time' || toolArgs.location) {
            result = getWorldTime(toolArgs.location || userInput);
        } else if (toolArgs.type === 'date') {
            result = `Today's date is ${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}, Sir.`;
        } else {
            result = "All systems operational.";
        }
    }

    if (isToolResultSuccessful(result)) {
        lastSuccessfulAction = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            capturedFromInput: userInput,
            toolName: tool.name,
            args: toolArgs,
            outcome: result,
            timestamp: new Date().toISOString()
        };
    }

    // ui_click / ui_type are deliberately NOT here — they need to flow into the
    // multi-step agent loop below so the model can click, type, look at the result
    // (capture_screen), and decide what to do next, all within one user request.
    const instantReturnTools = [
        'spotify_play', 'spotify_control', 'manage_applications',
        'set_volume', 'remember_fact', 'recall_fact', 'open_url', 'run_skill',
        'learn_skill', 'learn_rule', 'forget_memory', 'get_system_info', 'check_emails'
    ];

    if (instantReturnTools.includes(tool.name)) {
        chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: result });
        pruneChatHistory();
        return { text: result, screenshotUrl: turnScreenshotUrl, screenshotPath: turnScreenshotPath, weatherCard };
    }

    const normalizedToolCalls = Array.isArray(message.tool_calls)
        ? message.tool_calls
            .map((tc: any) => {
                const functionName = tc?.function?.name;
                const functionArgs = tc?.function?.arguments;
                if (!functionName) return null;
                return {
                    id: tc?.id || `tool-${Date.now()}`,
                    type: 'function',
                    function: {
                        name: functionName,
                        arguments: typeof functionArgs === 'string' ? functionArgs : JSON.stringify(functionArgs || {})
                    }
                };
            })
            .filter(Boolean)
        : [];

    const assistantContextMessage: any = { role: 'assistant', content: message.content || "" };
    if (normalizedToolCalls.length > 0) {
        assistantContextMessage.tool_calls = normalizedToolCalls;
    }

    console.log(chalk.blue(`[Tool Result - Step ${depth + 1}]: ${tool.name} (${result.length} chars): ${result.substring(0, 160)}...`));

    // Multi-Step Agent Loop: Allow up to 8 continuous autonomous steps
    const MAX_AGENT_STEPS = 8;
    const isDeepChain = depth >= MAX_AGENT_STEPS;
    // This model emits long internal reasoning_content before ever writing a
    // real answer — with tools removed at the step cap it has nothing left to DO
    // but think, and was observed spending the ENTIRE 3072-token budget on that
    // internal monologue, hitting finish_reason:"length" with zero actual output
    // (see CLAUDE session notes: "Repeat of what I did" chain — 3072 reasoning
    // tokens, empty content, silently fizzled after the real work was already
    // done). A blunt "stop, one sentence" instruction alone didn't stop the
    // rambling, so give this specific call enough headroom to still land on real
    // content after its reasoning instead of running out of budget mid-thought.
    const synthesisSystemPrompt = isDeepChain
        ? await buildSystemPromptWithMemory(config) + '\n\nIMPORTANT: You have reached the maximum step limit. DO NOT call any more tools, and do not keep deliberating about what else to do — there is no more "what else". Immediately write ONE short sentence telling the user what was accomplished.'
        : await buildSystemPromptWithMemory(config);

    const synthesisHistory = result.length > 2000 ? chatHistory.slice(-2) : chatHistory;

    const synthesisBody: any = {
        model: config.model,
        stream: false,
        max_tokens: isDeepChain ? 6144 : 3072,
        messages: [
            { role: 'system', content: synthesisSystemPrompt },
            ...synthesisHistory,
            { role: 'user', content: userInput },
            assistantContextMessage,
            { role: 'tool', tool_call_id: message.tool_calls[0].id, content: result }
        ]
    };

    if (!isDeepChain) {
        synthesisBody.tools = getToolDefinitions();
        synthesisBody.tool_choice = "auto";
    }

    let displayContent = "";

    try {
        const finalResponse = await fetch(config.llm_endpoint, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(synthesisBody)
        });
        
        const finalRawText = await finalResponse.text();
        const finalData: any = safeJsonParse(finalRawText);
        const finalRawMessage = finalData?.choices?.[0]?.message;
        const finalFinishReason = finalData?.choices?.[0]?.finish_reason;

        if (finalRawMessage && isRunawayReasoning(finalFinishReason, finalRawMessage)) {
            console.log(chalk.yellow(`[LLM]: Ran out of tokens mid-reasoning with no answer at step ${depth + 1} — retrying with a small direct-answer prompt.`));
            const retryText = await retryForDirectAnswer(config, [
                ...synthesisHistory,
                { role: 'user', content: userInput },
                assistantContextMessage,
                { role: 'tool', tool_call_id: message.tool_calls[0].id, content: result }
            ]);
            if (retryText) {
                finalRawMessage.content = retryText;
                finalRawMessage.tool_calls = [];
            }
        }

        if (finalRawMessage) {
            if (depth < MAX_AGENT_STEPS) {
                const finalHasNativeToolCalls = Array.isArray(finalRawMessage.tool_calls) && finalRawMessage.tool_calls.length > 0;
                const rawContent = typeof finalRawMessage.content === 'string' ? finalRawMessage.content : '';
                const followUpToolCall = !finalHasNativeToolCalls ? extractTextToolCall(rawContent) : null;

                if (finalHasNativeToolCalls) {
                    const followUpResult = await handleToolCalls(finalRawMessage, userInput, config, depth + 1);
                    return {
                        text: followUpResult.text,
                        screenshotUrl: followUpResult.screenshotUrl || turnScreenshotUrl,
                        screenshotPath: followUpResult.screenshotPath || turnScreenshotPath,
                        weatherCard: followUpResult.weatherCard || weatherCard
                    };
                } else if (followUpToolCall) {
                    const followUpResult = await handleToolCalls({
                        tool_calls: [{ id: `text-tool-${Date.now()}`, type: 'function', function: followUpToolCall }],
                        content: ''
                    }, userInput, config, depth + 1);
                    return {
                        text: followUpResult.text,
                        screenshotUrl: followUpResult.screenshotUrl || turnScreenshotUrl,
                        screenshotPath: followUpResult.screenshotPath || turnScreenshotPath,
                        weatherCard: followUpResult.weatherCard || weatherCard
                    };
                }
            }

            const rawContent = typeof finalRawMessage.content === 'string' ? finalRawMessage.content : '';
            displayContent = removePrivateThought(rawContent);
        }
    } catch (e: any) {
        console.log(chalk.yellow(`[Tool]: Agent step synthesis failed (${e.message}), providing direct tool output.`));
    }

    // If LLM returned empty or failed, fallback to the tool result directly so nothing is lost
    if (!displayContent) {
        displayContent = result.length > 50 ? result : `Executed ${tool.name} successfully, Sir.`;
    }

    chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: displayContent });
    pruneChatHistory();
    return { text: displayContent, screenshotUrl: turnScreenshotUrl, screenshotPath: turnScreenshotPath, weatherCard };
}

app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.static(publicDir));

interface IVisualSceneSnapshot {
    timestamp: number;
    timeString: string;
    ocrSnippet: string;
}

let visualSceneHistory: IVisualSceneSnapshot[] = [];
const MAX_SCENE_HISTORY = 25;

app.post('/api/live-frame', (req, res) => {
    const { image, ocrText } = req.body;
    if (image && typeof image === 'string') {
        const fullBase64 = image.startsWith('data:') ? image : `data:image/jpeg;base64,${image}`;
        latestLiveFrame = {
            base64: fullBase64,
            timestamp: Date.now(),
            ocrText: typeof ocrText === 'string' ? ocrText : undefined
        };

        if (ocrText && typeof ocrText === 'string' && ocrText.trim().length > 3) {
            const timeString = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: true });
            const cleanSnippet = ocrText.trim().replace(/\s+/g, ' ').substring(0, 200);
            const lastEntry = visualSceneHistory[visualSceneHistory.length - 1];
            if (!lastEntry || lastEntry.ocrSnippet !== cleanSnippet) {
                visualSceneHistory.push({
                    timestamp: Date.now(),
                    timeString,
                    ocrSnippet: cleanSnippet
                });
                if (visualSceneHistory.length > MAX_SCENE_HISTORY) {
                    visualSceneHistory.shift();
                }
            }
        }
    }
    res.json({ status: 'ok', timestamp: Date.now(), recordedScenes: visualSceneHistory.length });
});

function isWatchingSummaryQuery(query: string): boolean {
    return /\b(?:summarize (?:what |the )?(?:i was watching|i am watching|video|movie|scene|screen|stream)|what (?:have i|did i) (?:been )?watch(?:ing)?|summary of what (?:you saw|i watched|happened)|what did you see while|tell me (?:what|a summary of what) (?:i was watching|you saw)|did (?:you|u) (?:watch|see|catch|notice) (?:what i did|what happened|me(?: do (?:that|this))?|that|this)|were you watching(?: me| that| this)?|(?:have|had) you been watching)\b/i.test(query);
}

// Deliberately broad — catches the many ways someone says "that action failed,
// try something different" without requiring the exact phrase the model happened
// to see during training.
function isDissatisfactionQuery(query: string): boolean {
    return /\b(?:that'?s (?:not (?:it|right|correct|working)|wrong)|(?:it|that|this)(?:'s| is| was)?\s*(?:not|n't)\s*(?:work(?:ing)?|right|playing|it)|did ?n'?t work|does ?n'?t work|not work(?:ing)?|wrong (?:song|playlist|track|music|one)|not (?:vibing|it|this one|right|correct)|nope|not that one|try (?:something|another|again)|something else|different (?:playlist|song|track|music)|still (?:not|wrong)|not this (?:one|song|playlist|track))\b/i.test(query);
}

// Only treat dissatisfaction as "the last Spotify action failed" if a playlist
// switch actually happened recently — otherwise "that's wrong" about an unrelated
// answer would wrongly force a spotify_play retry.
function hasRecentSpotifyActivity(): boolean {
    return !!lastPlayedPlaylist && (Date.now() - lastPlayedPlaylist.timestamp < 5 * 60 * 1000);
}

function hasRecentUIClickActivity(): boolean {
    return !!lastUIClickAttempt && (Date.now() - lastUIClickAttempt.timestamp < 5 * 60 * 1000);
}

// A fresh "click X" request used to rely entirely on the system prompt telling the
// model to call 'click_element' with tool_choice "auto" — a weak local model would
// sometimes ignore that and reach for 'ui_click' with a blind screenshot-guessed
// coordinate instead, then report success without ever checking it landed on the
// right element (see: "click the Google bookmark" landing in the middle of a blog
// article), OR wander into 'list_windows' and stop without ever clicking anything.
// Force the tool the same way isSpotifyRetry/isUIClickRetry already do for their
// cases, rather than trusting the prompt alone. Safe even for compound "switch to
// firefox, then click X" phrasing — click_element resolves and focuses the target
// window itself (including recovering an app name mentioned in prose when the
// model doesn't pass a separate 'window' argument), so a prior focus_window call
// was never actually necessary.
function isFreshClickIntent(query: string): boolean {
    return /\bclick(?:ed|ing)?\b/i.test(query);
}

// Pure social acknowledgment with nothing actionable in it — must be the WHOLE
// message, not just contain one of these words, so "thanks, now play music" still
// goes through normal tool selection.
function isCasualAcknowledgment(query: string): boolean {
    return /^(?:thanks?(?: you)?(?: so much| very much)?|ty|thx|cool|nice|awesome|great|sweet|perfect|nice one|good job|well done|got it|okay|ok|alright|appreciate it|cheers|noted)[.!?]*$/i.test(query.trim());
}

// "Watch me click/do/type X" — an explicit spoken request to start teaching is just
// as deliberate as pressing the RECORD toggle by hand, so it's fine to start input
// recording directly from it instead of making the user reach for the UI button too.
function isTeachByWatchingQuery(query: string): boolean {
    return /\bwatch me\b/i.test(query.trim());
}

const KNOWN_WATCHABLE_APPS = ['spotify', 'chrome', 'firefox', 'edge', 'discord', 'notepad', 'vscode', 'code'];
function extractWatchTargetApp(query: string): string {
    const lower = query.toLowerCase();
    const found = KNOWN_WATCHABLE_APPS.find(app => lower.includes(app));
    return found === 'code' ? 'vscode' : (found || '');
}

// "Turn on/off record[ing]" said directly to JARVIS — the RECORD toggle lives in
// its own web UI, so this is a real command to act on, not a "system-level element
// I can't touch" (the model otherwise has no tool for its own page's controls and
// wrongly treats it as out of reach — this bypasses that entirely).
function detectRecordToggleIntent(query: string): { turnOn: boolean } | null {
    const q = query.toLowerCase();
    if (!/\b(?:record(?:ing)?|learning mode)\b/.test(q)) return null;
    if (/\b(?:turn on|enable|start|activate|enter|go into|switch on)\b/.test(q)) return { turnOn: true };
    if (/\b(?:turn off|disable|stop|deactivate|exit|leave|switch off|get out of)\b/.test(q)) return { turnOn: false };
    return null;
}

// "Conversation mode" lives entirely in the browser (see index.html's
// conversationModeEnabled) — there's no server-side state to flip, so this just
// acknowledges the request and tells the front-end to apply it via the
// `setConversationMode` flag on the response (see sendToJarvis in index.html).
function detectConversationModeIntent(query: string): { turnOn: boolean } | null {
    const q = query.toLowerCase();
    if (!/\bconversation mode\b/.test(q)) return null;
    if (/\b(?:turn on|enable|start|activate|enter|go into|switch on)\b/.test(q)) return { turnOn: true };
    if (/\b(?:turn off|disable|stop|deactivate|exit|leave|switch off|get out of)\b/.test(q)) return { turnOn: false };
    return null;
}

function isVisualQuery(query: string): boolean {
    return /\b(?:what(?:'s| is) happening|describe (?:the )?(?:scene|screen|movie|image|video|display)|what am i watching|who is (?:that|this|on screen|the character)|what do you see|look at (?:this|my screen|the screen)|what movie|what scene|explain (?:this|the scene|whats happening|what is happening)|what's on (?:my|the) screen|what is on (?:my|the) screen|who is that|can you see (?:what|my|this|me|it)?|what am i doing|see what i'?m doing|do you see|tell me what is on|can you see|what's going on|read (?:the |my )?(?:browser|screen)|read whats? on|read this|what does (?:this|it) say)\b/i.test(query);
}

// A request about a PAGE's actual content (an article, a post, a document) has a
// real tool for the job — read_web_page, which now reads the live URL straight out
// of the browser's address bar (see getActiveBrowserUrl) and fetches the real text.
// That's strictly more accurate than eyeballing a screenshot, so these queries must
// skip the vision-attachment path entirely in buildUserMessagePayload — otherwise,
// whenever a fresh Live Vision frame happens to be cached (observed: effectively
// always, once screen-share has been used once), the model gets an image shortcut
// sitting right there and just narrates whatever's in it, real page content or not,
// instead of ever considering the tool call. "screen" is excluded here deliberately —
// "what's on my screen" is still a genuine visual question, not a page-content one.
function isPageContentQuery(query: string): boolean {
    return /\b(?:page|article|post|document)\b/i.test(query) && !/\bscreen\b/i.test(query);
}

async function buildUserMessagePayload(userInput: string): Promise<any> {
    // 1. Continuous Watching Summary
    if (isWatchingSummaryQuery(userInput) && visualSceneHistory.length > 0) {
        let historySummary = "[Continuous Chronological Visual Scene Log of What Was Watched on Screen]:\n";
        visualSceneHistory.forEach((scene) => {
            historySummary += `• At ${scene.timeString}: On-screen content / subtitles: "${scene.ocrSnippet}"\n`;
        });
        return {
            role: 'user',
            content: [
                { type: 'text', text: `${userInput}\n\n${historySummary}` },
                ...(latestLiveFrame ? [{ type: 'image_url', image_url: { url: latestLiveFrame.base64 } }] : [])
            ]
        };
    }

    // "That's wrong" right after a playlist switch or a UI click means: go actually
    // look at what's on screen before guessing again, same as an explicit
    // "look at my screen" ask.
    const isSpotifyRetry = isDissatisfactionQuery(userInput) && hasRecentSpotifyActivity();
    const isUIClickRetry = isDissatisfactionQuery(userInput) && hasRecentUIClickActivity();
    const isExplicitScreenQuery = isVisualQuery(userInput) || isSpotifyRetry || isUIClickRetry;
    const hasFreshLiveFrame = latestLiveFrame && (Date.now() - latestLiveFrame.timestamp < 15000);
    const isPageQuery = isPageContentQuery(userInput);

    if (!isPageQuery && (isExplicitScreenQuery || hasFreshLiveFrame)) {
        let frameBase64 = latestLiveFrame?.base64;
        let ocrText = latestLiveFrame?.ocrText;

        // For explicit screen inspection/reading queries, ALWAYS capture a fresh pixel-crisp snapshot + WinRT OCR
        if (isExplicitScreenQuery || !frameBase64) {
            try {
                const ocr = await extractScreenText();
                if (fs.existsSync(ocr.screenshotPath)) {
                    const base64Data = fs.readFileSync(ocr.screenshotPath, { encoding: 'base64' });
                    frameBase64 = `data:image/jpeg;base64,${base64Data}`;
                    ocrText = ocr.text;
                    latestLiveFrame = {
                        base64: frameBase64,
                        timestamp: Date.now(),
                        ocrText
                    };

                    if (ocrText && ocrText.trim().length > 3) {
                        const timeString = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: true });
                        visualSceneHistory.push({
                            timestamp: Date.now(),
                            timeString,
                            ocrSnippet: ocrText.trim().replace(/\s+/g, ' ').substring(0, 200)
                        });
                        if (visualSceneHistory.length > MAX_SCENE_HISTORY) visualSceneHistory.shift();
                    }
                }
            } catch (e) {}
        }

        if (frameBase64) {
            let promptText = userInput;
            if (ocrText) {
                promptText += `\n\n[Exact High-Precision OCR Text from Screen]:\n${ocrText}`;
            }
            return {
                role: 'user',
                content: [
                    { type: 'text', text: promptText },
                    { type: 'image_url', image_url: { url: frameBase64 } }
                ]
            };
        }
    }
    return { role: 'user', content: userInput };
}

app.get('/api/status', (req, res) => {
    res.json({ discoveryActive: discoveryState.active, candidates: discoveryState.candidates, app: discoveryState.app, hasLiveVision: !!(latestLiveFrame && Date.now() - latestLiveFrame.timestamp < 60000) });
});

// Input recording (click/keystroke observation) — explicit start/stop from the UI
// toggle only. Never starts on its own, never persists to disk.
app.post('/api/input-recording/start', (req, res) => {
    const targetApp = typeof req.body?.targetApp === 'string' ? req.body.targetApp.trim() : '';
    const result = startInputRecording(targetApp);
    res.json(result);
});

app.post('/api/input-recording/stop', (req, res) => {
    stopInputRecording();
    res.json({ stopped: true });
});

app.get('/api/input-recording/status', (req, res) => {
    res.json({ active: isInputRecordingActive(), targetApp: inputRecorderTargetApp, eventCount: recordedInputEvents.length });
});

// One-time browser login so JARVIS can read the user's actual Spotify library
// (Liked Songs). The app-level Client Credentials token used everywhere else in
// this file can't see per-user data — this Authorization Code flow is separate.
app.get('/spotify/login', (req, res) => {
    const config = loadConfig();
    if (!config.spotify_client_id) {
        res.status(500).send('spotify_client_id is not set in config.json.');
        return;
    }
    const params = new URLSearchParams({
        response_type: 'code',
        client_id: config.spotify_client_id,
        scope: 'user-library-read user-modify-playback-state user-read-playback-state',
        redirect_uri: getSpotifyRedirectUri()
    });
    res.redirect(`https://accounts.spotify.com/authorize?${params.toString()}`);
});

app.get('/spotify/callback', async (req, res) => {
    const { code, error } = req.query;
    if (error || !code) {
        res.status(400).send(`Spotify login failed: ${error || 'no authorization code returned'}.`);
        return;
    }
    const config = loadConfig();
    const clientId = config.spotify_client_id;
    const clientSecret = config.spotify_client_secret;
    if (!clientId || !clientSecret) {
        res.status(500).send('spotify_client_id / spotify_client_secret are not set in config.json.');
        return;
    }

    try {
        const response = await axios.post(
            'https://accounts.spotify.com/api/token',
            `grant_type=authorization_code&code=${encodeURIComponent(String(code))}&redirect_uri=${encodeURIComponent(getSpotifyRedirectUri())}`,
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Authorization': 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
                },
                timeout: 8000
            }
        );
        saveSpotifyUserAuth({ refresh_token: response.data.refresh_token });
        spotifyUserAccessToken = response.data.access_token;
        spotifyUserTokenExpiresAt = Date.now() + (response.data.expires_in - 60) * 1000;
        res.send('Spotify account connected. You can close this tab and go back to JARVIS, Sir.');
    } catch (e: any) {
        console.error(chalk.red(`[Spotify OAuth] error: ${e.message}`));
        res.status(500).send(`Spotify login failed: ${e.message}`);
    }
});

app.post('/api/learn-ui', async (req, res) => {
    const { name, xRel, yRel, appName } = req.body;
    if (name && xRel !== undefined && yRel !== undefined) {
        try {
            const resCmd = `powershell -Command "[Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms'); [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width; [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Height"`;
            const { stdout } = await execPromise(resCmd);
            const [width, height] = stdout.trim().split(/\s+/).map(Number);
            const x = Math.round(xRel * width);
            const y = Math.round(yRel * height);
            saveUIElement(name, x, y, appName);
            const responseText = `I've remembered ${name} at ${x}, ${y}, Sir.`;
            const audioFile = `learn_${Date.now()}.wav`;
            const audioPath = path.join(publicDir, 'audio', audioFile);
            await generateSpeech(responseText, audioPath);
            res.json({ text: responseText, audioUrl: `/audio/${audioFile}` });
        } catch (e: any) { res.status(500).json({ error: e.message }); }
    } else { res.status(400).json({ error: "Missing parameters" }); }
});

app.post('/api/confirm-learn', async (req, res) => {
    const { path: chosenPath } = req.body;
    if (chosenPath) {
        saveAppPath(discoveryState.app, chosenPath);
        const responseText = `Path for ${discoveryState.app} remembered, Sir.`;
        const audioFile = `confirm_${Date.now()}.wav`;
        const audioPath = path.join(publicDir, 'audio', audioFile);
        await generateSpeech(responseText, audioPath);
        discoveryState.active = false;
        res.json({ text: responseText, audioUrl: `/audio/${audioFile}` });
    } else {
        discoveryState.active = false;
        res.json({ text: "Understood.", audioUrl: null });
    }
});

const audioDir = path.join(publicDir, 'audio');
if (!fs.existsSync(audioDir)) fs.mkdirSync(audioDir, { recursive: true });
actionMemories = loadActionMemories();

const WAKE_ACK_PHRASES = [
    "Yes, Sir?",
    "I'm listening.",
    "Go ahead.",
    "At your service.",
    "How can I help?",
    "Standing by.",
    "Yes?",
    "I'm here.",
    "Right here, Sir.",
    "What can I do for you?"
];

app.get('/api/wake-ack', async (req, res) => {
    try {
        const responseText = WAKE_ACK_PHRASES[Math.floor(Math.random() * WAKE_ACK_PHRASES.length)];
        const audioFile = `wake_${Date.now()}.wav`;
        const audioPath = path.join(audioDir, audioFile);
        await generateSpeech(responseText, audioPath);
        res.json({ text: responseText, audioUrl: `/audio/${audioFile}` });
    } catch (e: any) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/brain', (req, res) => {
    try {
        const profile = loadUserProfile();
        const skills = loadSkills();
        const rules = loadRules();
        const facts = actionMemories;
        res.json({ profile, skills, rules, facts });
    } catch (e: any) {
        res.status(500).json({ error: e.message });
    }
});

app.delete('/api/brain/:type/:id', (req, res) => {
    try {
        const { type, id } = req.params;
        if (type === 'fact') {
            actionMemories = actionMemories.filter(m => m.id !== id);
            saveActionMemories(actionMemories);
        } else if (type === 'skill') {
            const skills = loadSkills().filter(s => s.id !== id);
            saveSkills(skills);
        } else if (type === 'rule') {
            const rules = loadRules().filter(r => r.id !== id);
            saveRules(rules);
        }
        res.json({ status: 'ok', message: `Deleted ${type} with id ${id}` });
    } catch (e: any) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/brain/add', (req, res) => {
    try {
        const { type, data } = req.body;
        if (type === 'fact') {
            const entry: IActionMemoryEntry = {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                capturedFromInput: data.topic || 'general',
                toolName: 'manual_entry',
                args: { topic: data.topic || 'general', fact: data.fact },
                outcome: data.fact,
                timestamp: new Date().toISOString()
            };
            actionMemories.push(entry);
            saveActionMemories(actionMemories);
        } else if (type === 'rule') {
            const rules = loadRules();
            rules.push({
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                rule: data.rule,
                category: data.category || 'general',
                createdAt: new Date().toISOString()
            });
            saveRules(rules);
        }
        res.json({ status: 'ok', message: `Added ${type}` });
    } catch (e: any) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/clear', (req, res) => {
    chatHistory = [];
    saveChatHistory();
    console.log(chalk.cyan(`[JARVIS]: Context history cleared.`));
    res.json({ message: "Context cleared. Persistent memories intact." });
});

app.post('/api/chat', async (req, res) => {
    try {
        const { message: userInput } = req.body;
        const config = loadConfig();
        console.log(chalk.green(`\n[Input]: ${userInput}`));

        // Asynchronous implicit learning from conversation
        extractImplicitLearnings(userInput);

        if (/^(?:clear|reset|clear chat|clear history|reset history|new chat|clear context)$/i.test(userInput.trim())) {
            chatHistory = [];
            saveChatHistory();
            const clearResponse = "Conversation context has been cleared, Sir. All persistent memories remain intact and accessible.";
            console.log(chalk.cyan(`[JARVIS]: ${clearResponse}`));
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(clearResponse, audioPath);
            res.json({ text: clearResponse, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // "Turn on/off conversation mode" — this setting lives entirely in the
        // browser (see index.html), so there's nothing to change server-side; just
        // acknowledge and hand back a flag the front-end applies (see sendToJarvis).
        const conversationModeIntent = detectConversationModeIntent(userInput);
        if (conversationModeIntent) {
            const ackText = `Conversation mode is ${conversationModeIntent.turnOn ? 'on' : 'off'} now, Sir.`;
            console.log(chalk.cyan(`[JARVIS]: ${ackText}`));
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: ackText });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(ackText, audioPath);
            res.json({ text: ackText, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive(), setConversationMode: conversationModeIntent.turnOn });
            return;
        }

        // "Turn on/off record[ing]" / "learning mode" — act on it directly instead of
        // letting the LLM try (and fail) to click its own page's toggle button via
        // screen automation.
        const recordToggleIntent = detectRecordToggleIntent(userInput);
        if (recordToggleIntent) {
            let ackText: string;
            let activeTargetApp = '';
            if (recordToggleIntent.turnOn) {
                const targetApp = extractWatchTargetApp(userInput);
                ({ targetApp: activeTargetApp } = startInputRecording(targetApp));
                ackText = `Recording is on now, Sir${activeTargetApp ? ` — scoped to ${activeTargetApp}` : ''}. Go ahead, then tell me what you did.`;
            } else {
                stopInputRecording();
                ackText = `Recording is off now, Sir.`;
            }
            console.log(chalk.cyan(`[JARVIS]: ${ackText}`));
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: ackText });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(ackText, audioPath);
            res.json({ text: ackText, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive(), recordingTargetApp: activeTargetApp });
            return;
        }

        // "Watch me click/do X" — start recording immediately and give an instant
        // acknowledgment instead of asking the LLM, which (with zero events captured
        // yet) has nothing to reason about and tends to guess the message got cut off.
        if (isTeachByWatchingQuery(userInput)) {
            const targetApp = extractWatchTargetApp(userInput);
            const { targetApp: activeTargetApp } = startInputRecording(targetApp);
            const watchAck = `I'm watching now, Sir${activeTargetApp ? ` — scoped to ${activeTargetApp}` : ''}. Go ahead, then tell me what you did or what to do next.`;
            console.log(chalk.cyan(`[JARVIS]: ${watchAck}`));
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: watchAck });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(watchAck, audioPath);
            res.json({ text: watchAck, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: true, recordingTargetApp: activeTargetApp });
            return;
        }

        const toolAwarePrompt = await buildSystemPromptWithMemory(config, userInput);
        const userMessagePayload = await buildUserMessagePayload(userInput);

        // Explicit "look at my screen" style requests already get a fresh screenshot
        // attached to this message above. Force a direct text answer here instead of
        // "auto" tool choice — otherwise a distracted local model can pick an unrelated
        // tool (e.g. spotify_play) instead of describing the attached image.
        const forceDirectAnswer = isVisualQuery(userInput) || isWatchingSummaryQuery(userInput) || isCasualAcknowledgment(userInput);

        // "That's wrong" / "it didn't work" right after a playlist switch: the message
        // already has a fresh screenshot attached (see buildUserMessagePayload above) so
        // the model can see what's actually playing — now force it to actually act on
        // that instead of just apologizing in text or picking an unrelated tool.
        const isSpotifyRetry = isDissatisfactionQuery(userInput) && hasRecentSpotifyActivity();

        // Same idea for "wrong spot" after a ui_click: force a real coordinate lookup
        // (inspect_ui_elements) instead of letting the model just describe the screen
        // in text and re-guess pixels again — that's how the same wrong click kept
        // repeating forever, since ui_click's memory always overrides pixel guesses.
        const isUIClickRetry = isDissatisfactionQuery(userInput) && hasRecentUIClickActivity();

        // LM Studio's OpenAI-compatible endpoint only accepts the STRING tool_choice
        // values ("none" | "auto" | "required") — the object form
        // { type: "function", function: { name } } that all three branches below used
        // to send gets rejected outright with "Invalid tool_choice type: 'object'",
        // so every one of these forced-tool cases was silently throwing
        // "LLM Error: Bad Request" instead of forcing anything (discovered while
        // debugging why a fresh "click X" request wasn't reliably reaching
        // click_element). Naming a specific tool isn't supported by this backend at
        // all, so the only way to force one is to shrink the `tools` array down to
        // just that tool and use tool_choice: "required".
        let toolChoice: any = "auto";
        let forcedToolNames: string[] | null = null;
        if (forceDirectAnswer) toolChoice = "none";
        else if (isSpotifyRetry) forcedToolNames = ["spotify_play"];
        else if (isUIClickRetry) forcedToolNames = ["inspect_ui_elements"];
        else if (isFreshClickIntent(userInput)) forcedToolNames = ["click_element"];

        const allTools = getToolDefinitions();
        const toolsForRequest = forcedToolNames
            ? allTools.filter((t: any) => forcedToolNames!.includes(t.function?.name))
            : allTools;
        if (forcedToolNames) toolChoice = "required";

        const response = await fetch(config.llm_endpoint, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: config.model,
                max_tokens: 3072,
                messages: [{ role: 'system', content: toolAwarePrompt }, ...chatHistory, userMessagePayload],
                tools: toolsForRequest, tool_choice: toolChoice
            })
        });
        
        if (!response.ok) throw new Error(`LLM Error: ${response.statusText}`);
        
        // Read raw text first to sanitize it before parsing
        const rawText = await response.text();
        
        let data: any;
        try {
            data = safeJsonParse(rawText);
        } catch (e) {
            console.error(chalk.red("[System]: Failed to parse LLM JSON. Raw text follows:"));
            console.log(rawText);
            throw new Error("The AI returned a malformed response that I couldn't repair.");
        }

        const message = data.choices?.[0]?.message;
        if (!message) throw new Error("No message content in LLM response");

        if (isRunawayReasoning(data.choices?.[0]?.finish_reason, message)) {
            console.log(chalk.yellow(`[LLM]: Ran out of tokens mid-reasoning with no answer — retrying with a small direct-answer prompt.`));
            const retryText = await retryForDirectAnswer(config, [...chatHistory, userMessagePayload]);
            if (retryText) {
                message.content = retryText;
                message.tool_calls = [];
            }
        }

        let responseText = "";
        let screenshotUrl = null;
        let screenshotPath = null;
        let weatherCard: IWeatherCard | null = null;

        const hasNativeToolCalls = Array.isArray(message.tool_calls) && message.tool_calls.length > 0;
        const textToolCall = !hasNativeToolCalls && typeof message.content === 'string'
            ? extractTextToolCall(message.content)
            : null;

        if (hasNativeToolCalls) {
            const toolResult = await handleToolCalls(message, userInput, config);
            responseText = toolResult.text;
            screenshotUrl = toolResult.screenshotUrl || null;
            screenshotPath = toolResult.screenshotPath || null;
            weatherCard = toolResult.weatherCard || null;
        } else if (textToolCall) {
            const toolMessage = {
                tool_calls: [{
                    id: `text-tool-${Date.now()}`,
                    type: 'function',
                    function: textToolCall
                }],
                content: ''
            };
            const toolResult = await handleToolCalls(toolMessage, userInput, config);
            responseText = toolResult.text;
            screenshotUrl = toolResult.screenshotUrl || null;
            screenshotPath = toolResult.screenshotPath || null;
            weatherCard = toolResult.weatherCard || null;
        } else {
            const rawContent = typeof message.content === 'string' ? message.content : '';
            const reasoningContent = typeof message.reasoning_content === 'string' ? message.reasoning_content : '';
            responseText = removePrivateThought(rawContent).trim();

            if (!responseText && reasoningContent) {
                const cleaned = removePrivateThought(reasoningContent).trim();
                const sentences = cleaned.split(/(?<=[.!?])\s+/);
                responseText = sentences.slice(-3).join(' ');
            }

            if (!responseText && latestLiveFrame?.ocrText) {
                responseText = `I see your screen. Visible text:\n${latestLiveFrame.ocrText.substring(0, 500)}`;
            }

            chatHistory.push({ role: 'user', content: userInput });
            chatHistory.push({ role: 'assistant', content: responseText || "Operational, Sir." });
            pruneChatHistory();
        }
        
        responseText = responseText.trim() || "Operational, Sir.";
        console.log(chalk.cyan(`[JARVIS]: ${responseText}`));
        
        const audioFile = `response_${Date.now()}.wav`;
        const audioPath = path.join(audioDir, audioFile);
        await generateSpeech(responseText, audioPath);
        
        if (!screenshotUrl) {
            const screenMatch = responseText.match(/\/audio\/(screen_\d+\.png)/);
            if (screenMatch) screenshotUrl = `/audio/${screenMatch[1]}`;
        }

        res.json({ text: responseText, audioUrl: `/audio/${audioFile}`, screenshotUrl, screenshotPath, weatherCard, recording: isInputRecordingActive() });
    } catch (error: any) { 
        console.error(chalk.red(`[Error]: ${error.message}`));
        res.status(500).json({ error: error.message }); 
    }
});

// Never leave the input recorder running as an orphan process across restarts.
process.on('exit', () => stopInputRecording());
process.on('SIGINT', () => { stopInputRecording(); process.exit(0); });

app.listen(PORT, () => console.log(chalk.bold.green(`🌐 JARVIS running at http://localhost:${PORT}`)));
