import express from 'express';
import cors from 'cors';
import fetch from 'node-fetch';
import axios from 'axios';
import * as cheerio from 'cheerio';
import * as path from 'path';
import { exec, execFile, spawn, ChildProcess } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as os from 'os';
import * as crypto from 'crypto';
import { ImapFlow } from 'imapflow';
import chalk from 'chalk';
import screenshot from 'screenshot-desktop';
import { glob } from 'glob';
import {
    IEmailAccountConfig,
    IDraftEmailPayload,
    checkEmails as runCheckEmails,
    readEmail as runReadEmail,
    triageInbox as runTriageInbox,
    sendEmailViaSmtp,
    getLastReadEmail,
    getLastEmailList,
    saveContact,
    loadContacts,
    resolveEmailRecipient,
    checkUnreadSummaryForWatcher,
    extractEmailEventSuggestion
} from './emailAutomation';
import {
    searchWebMultiEngine,
    extractKeyLinksFromHtml
} from './webSearch';
import {
    resolveWorkspacePath,
    executeViewFile,
    executeWriteToFile,
    executeReplaceFileContent,
    executeRunCommand,
    executeGrepSearch,
    executeFindByName,
    executeListDir
} from './devTools';
import {
    IActionMemoryEntry,
    ILearnedSkill,
    ILearnedRule,
    IFavoritePlaylist,
    ISuggestedSong,
    IUserProfile,
    IMemoryStoreState,
    ACTION_MEMORY_FILE,
    SKILLS_FILE,
    RULES_FILE,
    USER_PROFILE_FILE,
    loadActionMemories,
    saveActionMemories,
    loadSkills,
    saveSkills,
    loadRules,
    saveRules,
    loadUserProfile,
    saveUserProfile,
    parseSongSuggestions,
    addSuggestedSongsToProfile,
    extractImplicitLearnings,
    isToolResultSuccessful,
    shouldRememberLastActionRequest,
    shouldRecallActionMemoryRequest,
    shouldReplayRememberedActionRequest,
    shouldRecallConversationRequest,
    shouldRememberPlaylistRequest,
    shouldSaveCurrentSongRequest,
    extractInlineSuggestedSongs,
    shouldShowSuggestedSongsRequest,
    shouldClearSuggestedSongsRequest,
    executeRememberFact,
    executeRecallFact,
    executeLearnSkill,
    executeLearnRule,
    executeForgetMemory
} from './memoryStore';
import { loadMergedConfig, saveSplitConfig } from './configManager';
import {
    browserOpen,
    browserReadPage,
    browserClick,
    browserType,
    browserPressKey,
    browserTabs,
    resolveWebmailOrAliasUrl,
    getActivePlaywrightPageInfo
} from './browserAutomation';
import {
    selectModelForTurn,
    listLmStudioModels,
    switchLmStudioModel,
    callLmStudioChat,
    routeIntentWithLmStudio,
    getLmStudioBaseUrl,
    IntentDomain
} from './lmStudioClient';
import {
    createReminder,
    listRemindersText,
    loadReminders,
    cancelReminder,
    popDueReminders,
    parseDelaySeconds,
    parseDailyTime24h,
    readClipboardText,
    writeClipboardText,
    pollClipboardSnapshot,
    getClipboardHistoryText,
    getClipboardHistoryEntries,
    searchClipboardHistory,
    clearClipboardHistory,
    setClipboardPersistenceEnabled,
    restoreClipboardHistoryItem,
    loadTodos,
    addTodo,
    toggleTodo,
    deleteTodo,
    listTodosText,
    startFocusSession,
    stopFocusSession,
    getFocusStatus,
    popFocusCompletion
} from './automationExtras';
import {
    fetchUserSpotifyPlaylists,
    findBestUserPlaylistMatch,
    getPlaylistTrackUrisViaApi,
    clearUserPlaylistCache,
    normalizePlaylistQuery
} from './spotifyPlaylists';
import {
    PowerAction,
    isPowerActionDestructive,
    IPcHealthStats,
    IGitStatusSummary,
    getPcHealthStats,
    getPcHealthSummary,
    checkSystemAlertConditions,
    executePowerControl,
    copyImageToClipboard,
    searchUserFiles,
    extractDocumentBufferText,
    readUserDocument,
    cleanupTempMediaFiles,
    killProcessSafe,
    setAppVolumeOrMute,
    getGitStatusSummary,
    getGitDiffText,
    getFastTelemetrySnapshot
} from './systemAndFiles';
import {
    addCalendarEvent,
    addCalendarEventWithSync,
    getTodaysCalendarSummary,
    getUpcomingCalendarSummary,
    deleteCalendarEvent,
    deleteCalendarEventWithSync,
    listCalendarEventsStructured,
    exportLocalCalendarAsIcs,
    popUpcomingCalendarAlerts,
    youtubePlay,
    youtubeControl,
    youtubeSummarize
} from './briefingAndMedia';
import {
    getGoogleAuthUrl,
    exchangeGoogleAuthCode,
    isGoogleCalendarConnected,
    disconnectGoogleCalendar,
    IGoogleCalendarAuthConfig
} from './googleCalendar';
import {
    loadWorkspacePresets,
    saveWorkspacePreset,
    snapWindowSide,
    saveWebhookAction,
    listWebhooksText,
    triggerWebhookOrSmartHome,
    loadRoutines,
    saveRoutinePreset,
    listRoutinesText,
    loadTriggers,
    saveTriggerRule,
    deleteTriggerRule,
    listTriggersText,
    evaluateTriggers
} from './workspaceAndSmartHome';
import {
    loadKbFolders,
    addKbFolder,
    removeKbFolder,
    indexKnowledgeFolders,
    searchKnowledgeBase
} from './knowledgeBase';
import {
    startTelegramBridge,
    getTelegramBridgeStatus
} from './telegramBridge';
import {
    generatePiperSpeech,
    listPiperVoices,
    stopPiperWorker
} from './piperTts';
import {
    loadAuditLog,
    recordAuditEntry,
    clearAuditLog,
    listPersonas,
    resolvePersonaId,
    getPersonaPromptAddon,
    fetchRssDigest
} from './auditAndPersonas';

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
    fast_model?: string;
    heavy_model?: string;
    reasoning_effort?: 'low' | 'medium' | 'high';
    system_prompt: string;
    profile?: string;
    debug?: boolean;
    stream?: boolean;
    email?: IEmailConfig;
    emails?: Record<string, IEmailAccountConfig>;
    spotify_client_id?: string;
    spotify_client_secret?: string;
    speech_length_scale?: number;
    wake_word?: string;
    calendar_ics_url?: string;
    proactive_alerts?: boolean;
    home_assistant_url?: string;
    home_assistant_token?: string;
    persist_clipboard?: boolean;
    voice_barge_in?: boolean;
    piper_voice?: string;
    whisper_model?: string;
    telegram_allowed_chat_id?: string;
    telegram_bot_token?: string;
    mobile_access_token?: string;
    google_client_id?: string;
    google_client_secret?: string;
    google_calendar_id?: string;
    persona?: string;
    rss_feeds?: string[];
}

interface IRichCards {
    pcHealth?: IPcHealthStats | undefined;
    emailDraft?: { to: string; subject: string; body: string; account?: string | undefined } | undefined;
    emailEvent?: { title: string; when: string; account?: string | undefined } | undefined;
    spotify?: { title: string; artist?: string | undefined; actionLabel?: string | undefined } | undefined;
    fileSearch?: { query: string; matches: Array<{ name: string; path: string; sizeKB: number }> } | undefined;
    gitStatus?: IGitStatusSummary | undefined;
}

interface IChatSession {
    id: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    messages: IMessage[];
}

interface IChatSessionsStore {
    activeId: string;
    sessions: Record<string, IChatSession>;
}

interface IOcrLine {
    text: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

interface IPendingConfirmation {
    kind: 'email' | 'command' | 'power' | 'process';
    summary: string;
    draft?: IDraftEmailPayload | undefined;
    command?: string | undefined;
    cwd?: string | undefined;
    powerAction?: PowerAction | undefined;
    processTarget?: string | number | undefined;
    createdAt: number;
}

interface INotificationItem {
    id: string;
    title: string;
    message: string;
    timestamp: string;
}

interface IMessage {
    role: 'system' | 'user' | 'assistant' | 'tool';
    content?: string;
    tool_calls?: any[];
    tool_call_id?: string;
    reasoning_content?: string;
}

function getLegacyChatFilePath(): string {
    const base = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
    return path.join(base, 'jarvis_chat_history.json');
}

function getChatsStorePath(): string {
    const base = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
    return path.join(base, 'jarvis_chats.json');
}

function createDefaultChatSession(initialMessages: IMessage[] = []): IChatSession {
    const now = new Date().toISOString();
    const firstUser = initialMessages.find(m => m.role === 'user' && typeof m.content === 'string' && m.content.trim());
    const title = firstUser ? String(firstUser.content).trim().slice(0, 45) : 'New Chat';
    return {
        id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        createdAt: now,
        updatedAt: now,
        messages: initialMessages
    };
}

function loadChatSessionsStore(): IChatSessionsStore {
    const storePath = getChatsStorePath();
    try {
        if (fs.existsSync(storePath)) {
            const parsed = safeJsonParse(fs.readFileSync(storePath, 'utf8'));
            if (parsed && parsed.sessions && typeof parsed.sessions === 'object' && parsed.activeId && parsed.sessions[parsed.activeId]) {
                return parsed as IChatSessionsStore;
            }
        }
    } catch {}

    let legacyMessages: IMessage[] = [];
    try {
        const legacyPath = getLegacyChatFilePath();
        if (fs.existsSync(legacyPath)) {
            const parsed = safeJsonParse(fs.readFileSync(legacyPath, 'utf8'));
            if (Array.isArray(parsed)) legacyMessages = parsed;
        }
    } catch {}

    const initial = createDefaultChatSession(legacyMessages);
    return { activeId: initial.id, sessions: { [initial.id]: initial } };
}

let chatSessionsStore: IChatSessionsStore = loadChatSessionsStore();

function loadChatHistory(): IMessage[] {
    const active = chatSessionsStore.sessions[chatSessionsStore.activeId];
    return Array.isArray(active?.messages) ? active.messages : [];
}

function saveChatHistory(): void {
    try {
        const active = chatSessionsStore.sessions[chatSessionsStore.activeId];
        if (active) {
            active.messages = chatHistory;
            active.updatedAt = new Date().toISOString();
            if (active.title === 'New Chat') {
                const firstUser = chatHistory.find(m => m.role === 'user' && typeof m.content === 'string' && m.content.trim());
                if (firstUser) active.title = String(firstUser.content).trim().slice(0, 45);
            }
        }
        fs.writeFileSync(getChatsStorePath(), JSON.stringify(chatSessionsStore, null, 2), 'utf8');
        fs.writeFileSync(getLegacyChatFilePath(), JSON.stringify(chatHistory, null, 2), 'utf8');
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
let lastOcrLines: IOcrLine[] = [];
let lastOcrTimestamp = 0;
let pendingConfirmation: IPendingConfirmation | null = null;
let lastUploadedDocument: { name: string; content: string; uploadedAt: number } | null = null;
let emailWatcherEnabled = false;
let emailWatcherTimer: NodeJS.Timeout | null = null;
const seenWatcherEmailKeys = new Set<string>();
const jarvisNotifications: INotificationItem[] = [];
const sseClients = new Set<express.Response>();

function emitProgressEvent(payload: Record<string, any>): void {
    if (sseClients.size === 0) return;
    const data = `data: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
        try {
            client.write(data);
        } catch {
            sseClients.delete(client);
        }
    }
}
const BASE_DIR = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
const SPOTIFY_USER_AUTH_FILE = path.join(BASE_DIR, 'jarvis_spotify_user_auth.json');
const CHAT_HISTORY_FILE = path.join(BASE_DIR, 'jarvis_chat_history.json');

interface IRecentToolRecord {
    toolName: string;
    args: any;
    argsKey: string;
    outcome: string;
    timestamp: number;
}

let actionMemories: IActionMemoryEntry[] = [];
let learnedSkills: ILearnedSkill[] = [];
let learnedRules: ILearnedRule[] = [];
let userProfile: IUserProfile = {};
let lastSuccessfulAction: IActionMemoryEntry | null = null;
let recentToolHistory: IRecentToolRecord[] = [];
const MAX_RECENT_TOOL_HISTORY = 10;
let activeChatAbortController: AbortController | null = null;

function isAbortError(err: any): boolean {
    return Boolean(err && (err.name === 'AbortError' || /abort/i.test(String(err.message || ''))));
}

function stageCommandConfirmation(pending: { kind: 'command'; summary: string; command: string; cwd: string; createdAt: number }): void {
    pendingConfirmation = pending;
}

function getMemoryStoreState(): IMemoryStoreState {
    return {
        actionMemories,
        setActionMemories: (next) => { actionMemories = next; },
        getLastSuccessfulAction: () => lastSuccessfulAction,
        setLastSuccessfulAction: (entry) => { lastSuccessfulAction = entry; }
    };
}
let lastSearchResults: Array<{index: number, title: string, url: string, snippet: string}> = [];
let lastPageLinks: { sourceUrl: string; links: Array<{ text: string; url: string }>; timestamp: number } | null = null;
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

function truncateToolOutput(text: string, maxChars = 4200): string {
    if (!text || text.length <= maxChars) return text;
    return `${text.slice(0, maxChars)}\n...[truncated ${text.length - maxChars} chars for context budget]`;
}

async function compactChatHistoryIfNeeded(config: IConfig): Promise<void> {
    const totalChars = chatHistory.reduce((sum, m) => sum + (typeof m.content === 'string' ? m.content.length : 0), 0);
    if (chatHistory.length <= 14 && totalChars < 8500) return;

    const keepRecent = 8;
    const older = chatHistory.slice(0, Math.max(0, chatHistory.length - keepRecent));
    if (older.length < 4) {
        pruneChatHistory();
        return;
    }

    const recent = chatHistory.slice(-keepRecent);
    const transcript = older
        .map(m => `${m.role.toUpperCase()}: ${String(m.content || '').slice(0, 350)}`)
        .join('\n')
        .slice(0, 4000);

    try {
        const summaryRes = await callLmStudioChat(config, {
            model: selectModelForTurn(config, { isSimpleChat: true }),
            max_tokens: 220,
            temperature: 0.2,
            stream: false,
            timeoutMs: 6000,
            messages: [
                { role: 'system', content: 'Summarize these prior turns into 3-5 concise bullet points preserving key facts, decisions, and entities.' },
                { role: 'user', content: transcript }
            ]
        });
        const summary = summaryRes.message.content.trim();
        if (summary) {
            chatHistory = [
                { role: 'assistant', content: `[Prior Conversation Summary]\n${summary}` },
                ...recent
            ];
            saveChatHistory();
            console.log(chalk.dim(`[Context Compaction]: Summarized ${older.length} older turns (${totalChars} chars) down to ${summary.length} chars.`));
            return;
        }
    } catch {
        // Fallback to standard pruning if LLM is busy/unavailable
    }
    pruneChatHistory();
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
    const cfg = loadMergedConfig(BASE_DIR) as IConfig;
    setClipboardPersistenceEnabled(cfg.persist_clipboard !== false);
    return cfg;
}

function getGoogleCalendarConfig(cfg: IConfig): IGoogleCalendarAuthConfig {
    return {
        clientId: cfg.google_client_id,
        clientSecret: cfg.google_client_secret,
        calendarId: cfg.google_calendar_id || 'primary'
    };
}

function saveConfig(updated: IConfig): void {
    saveSplitConfig(BASE_DIR, updated as any);
    setClipboardPersistenceEnabled(updated.persist_clipboard !== false);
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
    // Live-observed false positive: "address bar" scored 76.7 against "Add tab to
    // taskbar" purely from two coincidental 3-letter substrings ("add" ⊂ "address",
    // "bar" ⊂ "taskbar") - neither is a real semantic match, but the >=3 floor let
    // both count as overlap, and two spurious hits together cleared the acceptance
    // threshold easily. "bar"/"tab"/"add" are common fragments inside lots of
    // unrelated compound UI words (taskbar, scrollbar, sidebar, toolbar); requiring
    // 4+ chars keeps real short-word matches (e.g. "chat", "menu") while excluding
    // these coincidental 3-letter collisions.
    let overlap = 0;
    for (const w of descWords) {
        if (nameWords.some((nw) => nw === w || (nameWords.length > 1 && Math.min(nw.length, w.length) >= 4 && (nw.includes(w) || w.includes(nw))))) overlap++;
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
        const ocrClick = await tryClickViaOcr(description, resolvedWindow, windows, elementKey, isShortLabel);
        if (ocrClick) return ocrClick;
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
        const ocrClick = await tryClickViaOcr(description, resolvedWindow, windows, elementKey, isShortLabel);
        if (ocrClick) return ocrClick;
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

function isRestrictedWindowsAppsPath(filePath: string): boolean {
    return /[\\/]Program Files[\\/]WindowsApps[\\/]/i.test(filePath);
}

function saveAppPath(app: string, appPath: string) {
    if (isRestrictedWindowsAppsPath(appPath)) return;
    const paths = loadAppPaths();
    paths[app.toLowerCase()] = appPath;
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

// Sending all ~32 tool schemas on every request costs ~4700 tokens by itself -
// bigger than some models' entire loaded context (see the exceed_context_size_error
// case this was built for). Instead of shrinking capability, only send the tools
// actually plausible for THIS message, plus a small always-on safety net so
// general/ambiguous requests (web lookups, opening apps, checking the time) still
// work without an exact keyword hit. Every tool remains fully available - it's just
// not paid for on turns that have no signal it's needed.
// Grouped rather than one-keyword-per-tool: a click_element call commonly needs to
// fall back to capture_screen/inspect_ui_elements/list_windows when it can't find a
// confident match, but none of those share a trigger word with "click the address
// bar" - matching per-tool left the synthesis step unable to reach for them after a
// failed click, and an observed live test showed the model grabbing an unrelated
// always-on tool (get_system_info) out of confusion instead. Matching one keyword
// now pulls in its whole functional cluster so a failed first attempt always has its
// real recovery options available, not just the one tool whose name matched.
const TOOL_GROUPS: Record<string, string[]> = {
    email: ['check_emails', 'read_email', 'triage_inbox', 'draft_email', 'reply_email', 'send_email', 'manage_contacts'],
    browser: ['browser_open', 'browser_read', 'browser_click', 'browser_type', 'browser_key', 'browser_tabs'],
    spotify: ['spotify_play', 'spotify_control', 'list_spotify_playlists', 'set_volume', 'app_volume'],
    web: ['read_web_page', 'open_url', 'news_digest'],
    memory: ['remember_fact', 'recall_fact', 'learn_rule', 'forget_memory', 'learn_skill', 'run_skill', 'switch_persona'],
    ui_automation: ['click_element', 'ui_click', 'ui_type', 'list_windows', 'inspect_ui_elements', 'focus_window', 'send_hotkey', 'scroll', 'capture_screen', 'recall_recent_input'],
    dev: ['view_file', 'write_to_file', 'replace_file_content', 'run_command', 'grep_search', 'find_by_name', 'list_dir', 'git_status', 'git_diff'],
    models: ['list_models', 'switch_model', 'switch_persona'],
    productivity: ['set_reminder', 'list_reminders', 'cancel_reminder', 'read_clipboard', 'write_clipboard', 'clipboard_history', 'calendar_add', 'calendar_today', 'calendar_upcoming', 'calendar_delete', 'manage_todos', 'focus_timer', 'morning_briefing', 'search_knowledge_base', 'manage_triggers', 'news_digest'],
    system: ['pc_health', 'power_control', 'kill_process', 'app_volume', 'screenshot_to_clipboard', 'search_user_files', 'read_user_file', 'search_knowledge_base', 'workspace_mode', 'run_routine', 'manage_triggers', 'trigger_webhook'],
    media: ['youtube_play', 'youtube_control', 'youtube_summarize']
};

const GROUP_KEYWORDS: Record<string, RegExp> = {
    email: /\b(email|emails|inbox|mail|gmail|hotmail|outlook|reply|send|draft|compose|unread|triage|digest|message|contact|contacts)\b/i,
    browser: /\b(gmail|hotmail|outlook|browser|chrome|edge|website|webpage|webmail|inbox|compose|dom|youtube|tab|tabs)\b/i,
    spotify: /\b(play|playrandom|pause|resume|skip|next song|previous song|spotify|song|songs|music|playlist|playlists|artist|album|lofi|track|tracks|listen|liked songs|suggested|suggestions|favorites|random|shuffle|volume|louder|quieter|mute|unmute)\b/i,
    web: /\b(page|article|post|document|summar|website|this site|read (?:this|the)|url|link|open (?:result|link|that|this)|open \d|gmail|hotmail|outlook|rss|news|headlines)\b/i,
    memory: /\b(remember|save (?:this|that)|note that|memorize|recall|do you remember|what do you know|memory|forget|rule|guideline|from now on|always|never|skill|macro|routine|workflow|persona|mode)\b/i,
    ui_automation: /\b(click|press|tap|select|choose|window|windows|taskbar|scroll|type|hotkey|ctrl|alt|shift|switch to|bring back|focus on|address bar|tab|button|screen|screenshot|see my|look at|watching|record(?:ing|ed)?|watch(?:ed|ing)? me)\b/i,
    dev: /\b(file|files|code|run|execute|npm|git|diff|branch|commit|pytest|command|build|test|edit|replace|fix|grep|codebase|directory|folder|view|write|create)\b/i,
    models: /\b(model|models|lm studio|switch model|list models|llm|persona)\b/i,
    productivity: /\b(remind|reminder|reminders|timer|alarm|schedule|scheduled|clipboard|copied|copy|paste|calend[ae]r|calandar|meeting|meetings|event|events|appointment|appointments|agenda|week|upcoming|briefing|morning briefing|today|todo|todos|task|tasks|focus|pomodoro|break|notes|knowledge base|docs|trigger|automation|rss|news|headlines)\b/i,
    system: /\b(cpu|ram|memory|disk|battery|health|stats|resource|process|kill|close app|sleep|lock|restart|shutdown|brightness|mute|unmute|volume|clipboard|screenshot to clipboard|downloads|desktop|documents|find file|search file|notes|knowledge base|pdf|docx|workspace|mode|routine|trigger|automation|night mode|snap|split screen|webhook|smart home|home assistant|light|lights|lamp|scene)\b/i,
    media: /\b(youtube|video|videos|watch|skip ad|ad|fullscreen|caption|transcript|summarize video)\b/i
};

// Broadly useful enough (or common enough as a fallback) to always include, keeping
// ambiguous/conversational turns capable without paying for the full 32-tool list.
const ALWAYS_ON_TOOLS = new Set(['web_search', 'manage_applications', 'get_system_info']);

const FUZZY_GROUP_TOKENS: Array<{ group: string; word: string }> = [
    { group: 'email', word: 'email' },
    { group: 'email', word: 'inbox' },
    { group: 'email', word: 'gmail' },
    { group: 'email', word: 'outlook' },
    { group: 'email', word: 'triage' },
    { group: 'browser', word: 'browser' },
    { group: 'spotify', word: 'spotify' },
    { group: 'spotify', word: 'playlist' },
    { group: 'spotify', word: 'volume' },
    { group: 'memory', word: 'remember' },
    { group: 'memory', word: 'forget' },
    { group: 'memory', word: 'persona' },
    { group: 'models', word: 'model' },
    { group: 'productivity', word: 'calendar' },
    { group: 'productivity', word: 'schedule' },
    { group: 'productivity', word: 'reminder' },
    { group: 'productivity', word: 'clipboard' },
    { group: 'productivity', word: 'appointment' },
    { group: 'productivity', word: 'meeting' },
    { group: 'productivity', word: 'briefing' },
    { group: 'productivity', word: 'focus' },
    { group: 'system', word: 'battery' },
    { group: 'system', word: 'brightness' },
    { group: 'system', word: 'screenshot' },
    { group: 'system', word: 'process' },
    { group: 'system', word: 'knowledge' },
    { group: 'system', word: 'trigger' },
    { group: 'system', word: 'routine' },
    { group: 'system', word: 'webhook' },
    { group: 'media', word: 'youtube' }
];

function getGroupsForToolName(toolName: string): string[] {
    const groups: string[] = [];
    for (const [group, list] of Object.entries(TOOL_GROUPS)) {
        if (list.includes(toolName)) groups.push(group);
    }
    return groups;
}

function isWithinDamerauLevenshteinOne(a: string, b: string): boolean {
    if (a === b) return true;
    const lenA = a.length;
    const lenB = b.length;
    if (Math.abs(lenA - lenB) > 1) return false;

    if (lenA === lenB) {
        const diffs: number[] = [];
        for (let i = 0; i < lenA; i++) {
            if (a[i] !== b[i]) {
                diffs.push(i);
                if (diffs.length > 2) return false;
            }
        }
        if (diffs.length === 1) return true;
        if (diffs.length === 2) {
            const [i, j] = diffs;
            return j === i + 1 && a[i] === b[j] && a[j] === b[i];
        }
        return false;
    }

    const shorter = lenA < lenB ? a : b;
    const longer = lenA < lenB ? b : a;
    let i = 0;
    let j = 0;
    let skipped = false;
    while (i < shorter.length && j < longer.length) {
        if (shorter[i] === longer[j]) {
            i++;
            j++;
        } else {
            if (skipped) return false;
            skipped = true;
            j++;
        }
    }
    return true;
}

function computeActiveToolGroups(userInput: string, routedDomain?: IntentDomain): Set<string> {
    const active = new Set<string>(
        Object.entries(GROUP_KEYWORDS)
            .filter(([, pattern]) => pattern.test(userInput))
            .map(([group]) => group)
    );
    if (active.size === 0) {
        const tokens = userInput.toLowerCase().match(/\b[a-z]{5,}\b/g) || [];
        for (const token of tokens) {
            for (const entry of FUZZY_GROUP_TOKENS) {
                if (isWithinDamerauLevenshteinOne(token, entry.word)) {
                    active.add(entry.group);
                }
            }
        }
    }
    if (routedDomain && routedDomain !== 'chat' && TOOL_GROUPS[routedDomain]) {
        active.add(routedDomain);
    }
    return active;
}

function selectRelevantTools(userInput: string, allTools: any[], activeGroups?: Set<string>): any[] {
    const groups = activeGroups || computeActiveToolGroups(userInput);
    return allTools.filter((t: any) => {
        const name = t.function?.name;
        if (ALWAYS_ON_TOOLS.has(name)) return true;
        for (const group of groups) {
            if (TOOL_GROUPS[group]?.includes(name)) return true;
        }
        return false;
    });
}

function getToolDefinitions() {
    return [
        {
            type: "function",
            function: {
                name: "check_emails",
                description: "Check recent or unread emails from Gmail, Hotmail/Outlook, or default inbox. Returns numbered list so user can read or reply to any item.",
                parameters: {
                    type: "object",
                    properties: {
                        account: { type: "string", description: "Optional account name like 'gmail', 'hotmail', or 'outlook'" },
                        count: { type: "number", description: "Number of emails to retrieve (default 5)" },
                        unread_only: { type: "boolean", description: "True for unread only (default true), false for recent emails" },
                        query: { type: "string", description: "Optional sender or subject filter" }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "read_email",
                description: "Read the full body of an email by its number from check_emails (index), or search by sender/subject (query).",
                parameters: {
                    type: "object",
                    properties: {
                        index: { type: "number", description: "1-based number from the last check_emails list" },
                        account: { type: "string", description: "Optional account name like 'gmail' or 'hotmail'" },
                        query: { type: "string", description: "Optional sender or subject search term" }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "draft_email",
                description: "Draft a new email (or suggest a draft) and ask the user for confirmation before sending. Resolves saved contact names automatically.",
                parameters: {
                    type: "object",
                    properties: {
                        to: { type: "string", description: "Recipient email address or saved contact name" },
                        subject: { type: "string", description: "Email subject line" },
                        body: { type: "string", description: "Email body text" },
                        account: { type: "string", description: "Optional sending account ('gmail' or 'hotmail')" }
                    },
                    required: ["to", "subject", "body"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "reply_email",
                description: "Draft a reply to the last read email (or numbered email from check_emails) and ask the user for confirmation before sending.",
                parameters: {
                    type: "object",
                    properties: {
                        index: { type: "number", description: "Optional 1-based index from check_emails (defaults to last read email)" },
                        body: { type: "string", description: "The reply text to send or suggest" },
                        account: { type: "string", description: "Optional account name" }
                    },
                    required: ["body"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "send_email",
                description: "Send an email. Unless confirm=true after explicit user approval, stages the email for confirmation first.",
                parameters: {
                    type: "object",
                    properties: {
                        to: { type: "string", description: "Recipient email or contact name" },
                        subject: { type: "string", description: "Email subject" },
                        body: { type: "string", description: "Email body" },
                        account: { type: "string", description: "Optional account name ('gmail' or 'hotmail')" },
                        confirm: { type: "boolean", description: "Only set true if the user already explicitly confirmed sending this exact draft" }
                    },
                    required: ["to", "subject", "body"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "manage_contacts",
                description: "Save or list email contacts so JARVIS can send emails by person name.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["save", "list"] },
                        name: { type: "string", description: "Contact name (required for save)" },
                        email: { type: "string", description: "Contact email address (required for save)" }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "browser_open",
                description: "Open a website or webmail ('gmail', 'hotmail', 'outlook', or URL) in the Playwright automation browser so JARVIS can read the DOM, click buttons, and fill forms accurately.",
                parameters: {
                    type: "object",
                    properties: {
                        target: { type: "string", description: "URL or shortcut like 'gmail', 'hotmail', 'outlook'" }
                    },
                    required: ["target"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "browser_read",
                description: "Read the current Playwright browser page's visible text and numbered interactive elements ([1], [2], ...) so you can inspect emails/pages and click/type accurately.",
                parameters: {
                    type: "object",
                    properties: {}
                }
            }
        },
        {
            type: "function",
            function: {
                name: "browser_click",
                description: "Click a button, link, or item in the Playwright browser by numbered ID from browser_read (e.g. '3') or visible text/label (e.g. 'Compose', 'Reply', 'Send').",
                parameters: {
                    type: "object",
                    properties: {
                        target: { type: "string", description: "Element number from browser_read or visible label/text" }
                    },
                    required: ["target"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "browser_type",
                description: "Type or fill text into an input field in the Playwright browser by element number, label, or placeholder.",
                parameters: {
                    type: "object",
                    properties: {
                        target: { type: "string", description: "Optional element number, label, or placeholder (omit to type into focused element)" },
                        text: { type: "string", description: "Text to type" },
                        press_enter: { type: "boolean", description: "Whether to press Enter afterward" }
                    },
                    required: ["text"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "browser_key",
                description: "Press a keyboard key or shortcut in the Playwright browser (e.g. 'Enter', 'Escape', 'Tab', 'Control+Enter').",
                parameters: {
                    type: "object",
                    properties: {
                        key: { type: "string", description: "Key name" }
                    },
                    required: ["key"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "list_spotify_playlists",
                description: "List the user's own Spotify library playlists (private, personal, and saved).",
                parameters: {
                    type: "object",
                    properties: {
                        refresh: { type: "boolean", description: "Set true to bypass cache and fetch fresh playlists from Spotify" }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "manage_applications",
                description: "Launch, install, or close ANY installed Windows app/browser by name (chrome, spotify, discord, steam, or anything else installed) — checks a remembered path, then PATH, then searches for it. Prefer this over web_search/open_url for open/close requests, even for an unrecognized app name; only fall back to web_search if this reports it couldn't find the app.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["launch", "close", "install"] },
                        app: { type: "string", description: "App/browser name exactly as the user said it" },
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
                description: "Open Spotify (when requested or not already running) and play a song, artist, playlist, genre, random music, or the user's suggested songs. For 'open spotify and play X', call this directly with open_app=true instead of manage_applications. Pass specific songs the user suggests in 'songs', or set use_suggested=true when they ask for songs they previously suggested. Pass 'random' for random music.",
                parameters: {
                    type: "object",
                    properties: {
                        query: { type: "string", description: "Song/artist/genre/playlist query, keeping words like 'playlist', 'random', or 'a random song' intact" },
                        songs: { type: "array", items: { type: "string" }, description: "Optional list of specific song titles/artists suggested by the user to queue and play" },
                        type: { type: "string", enum: ["song", "artist", "playlist"], description: "Result type (default 'playlist' for genres/vibes)" },
                        use_suggested: { type: "boolean", description: "Set true when the user asks to play songs they previously suggested or saved" },
                        save_suggested: { type: "boolean", description: "Set true when the user is suggesting/saving these songs for future playback" },
                        open_app: { type: "boolean", description: "Set true when the user asked to open/launch Spotify as well as play" }
                    },
                    required: ["query"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "spotify_control",
                description: "Control Spotify playback: play, pause, resume, toggle, skip next/previous track. Use for 'play/pause/resume/skip/next song' etc.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["play", "pause", "resume", "play_pause", "next", "previous"] }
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
                description: "Fetch full text from an HTTP/HTTPS URL. Omit the url (or pass 'page'/'this'/'current') to read whatever page is currently open in the browser — reads the REAL URL from the browser's address bar, so it works even for pages JARVIS never opened. Falls back to OCR only if no browser tab can be read. Never pass screenshot paths or local files.",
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
                description: "Capture the screen and OCR visible text, if no image is already attached to this message."
            }
        },
        {
            type: "function",
            function: {
                name: "recall_recent_input",
                description: "Summary of clicks/keystrokes recorded since the RECORD toggle was turned on — use when the user is teaching/showing something by clicking and typing. Says recording is off if not enabled."
            }
        },
        {
            type: "function",
            function: {
                name: "click_element",
                description: "Find and click something by plain description (e.g. 'the search bar') in ONE call — picks the right window (by app name or 'left'/'right' position) and finds the element, remembering position for next time. USE THIS FIRST for any click request instead of manually chaining list_windows + inspect_ui_elements + ui_click. Fall back to those only if this can't find a match.",
                parameters: {
                    type: "object",
                    properties: {
                        description: { type: "string", description: "Plain description of what to click, e.g. 'search bar', 'close button'" },
                        window: { type: "string", description: "Optional: app/process name, window title substring, or 'left'/'right' position. Omit to use whatever window is focused." }
                    },
                    required: ["description"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "list_windows",
                description: "List every visible window (title, process, position/size), including taskbar and minimized apps. Use when the user refers to a window by position/description ('the left browser') instead of naming the app, or asks what's open. Pass the exact title to inspect_ui_elements next."
            }
        },
        {
            type: "function",
            function: {
                name: "inspect_ui_elements",
                description: "Get exact positions/names of clickable elements in a window via accessibility APIs — real data, not a guess. Call BEFORE ui_click when the target has no remembered position yet. Empty result means limited accessibility support (e.g. some Electron apps) — fall back to asking the user to teach the position.",
                parameters: {
                    type: "object",
                    properties: {
                        app: { type: "string", description: "Process name to inspect, e.g. 'chrome'. Ignored if windowTitle given. Omit both for the focused window." },
                        windowTitle: { type: "string", description: "Exact/partial window title — required when more than one window could match, or for something with no useful process name (get from list_windows). Takes priority over 'app'." }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "ui_click",
                description: "Click at screen coordinates (from a screenshot or inspect_ui_elements). Always pass 'name' — a short label for the element. If that name was clicked before in the same window, its remembered position is reused automatically; otherwise this x/y is saved under that name for next time.",
                parameters: {
                    type: "object",
                    properties: {
                        x: { type: "number", description: "X pixel coordinate (used if this named element hasn't been learned yet)" },
                        y: { type: "number", description: "Y pixel coordinate (used if this named element hasn't been learned yet)" },
                        name: { type: "string", description: "Short stable label for this element so its position is remembered and reused" },
                        windowTitle: { type: "string", description: "Exact window title this element belongs to — pass whenever more than one window of the same app could exist, so a position from a DIFFERENT window isn't reused by mistake." }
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
                description: "Open a URL in the user's browser, e.g. for 'open result 2'/'open that link' or 'open in chrome'. Look up the URL from the most recent search/page results, and pass 'browser' if a specific browser (chrome, firefox, edge, brave) was requested.",
                parameters: {
                    type: "object",
                    properties: {
                        url: { type: "string", description: "The full URL to open in the browser" },
                        browser: { type: "string", description: "Optional specific browser name (e.g. 'chrome', 'firefox', 'edge', 'brave')" }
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
                description: "Bring an already-open window to front, restoring it first if minimized. Use for 'open/switch to/bring back X' whenever it's already running (even minimized) — do NOT use manage_applications to relaunch it, that starts a duplicate instance instead of restoring the existing one. Call before send_hotkey, since hotkeys go to whatever has focus.",
                parameters: {
                    type: "object",
                    properties: {
                        windowTitle: { type: "string", description: "Exact/partial window title from list_windows. Preferred over 'app' when known." },
                        app: { type: "string", description: "Process/app name if the exact window title isn't known" }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "send_hotkey",
                description: "Send a keyboard shortcut to the focused window, e.g. 'ctrl+tab', 'ctrl+w', 'alt+tab', 'escape'. ALWAYS call focus_window first to ensure the right window is focused — this sends to whatever already has focus, not a window merely mentioned.",
                parameters: {
                    type: "object",
                    properties: {
                        keys: { type: "string", description: "Key combo as modifier+key, e.g. 'ctrl+tab', 'alt+tab', 'ctrl+w', 'escape', 'f5'" }
                    },
                    required: ["keys"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "scroll",
                description: "Scroll up/down. Mouse-wheel follows CURSOR POSITION, not keyboard focus — pass x/y inside the specific scrollable panel to move when there's more than one on the page; omit to scroll wherever the cursor already is. Call capture_screen afterward to confirm what's visible — do NOT assume the target became visible.",
                parameters: {
                    type: "object",
                    properties: {
                        direction: { type: "string", enum: ["up", "down"] },
                        amount: { type: "number", description: "Wheel notches to scroll (default 3); use 10-15 for 'scroll down until you see X'" },
                        x: { type: "number", description: "Cursor X before scrolling, from a screenshot or inspect_ui_elements" },
                        y: { type: "number", description: "Cursor Y before scrolling, from a screenshot or inspect_ui_elements" }
                    },
                    required: ["direction"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "list_models",
                description: "List available LLM models in LM Studio and show which one is currently active.",
                parameters: {
                    type: "object",
                    properties: {}
                }
            }
        },
        {
            type: "function",
            function: {
                name: "switch_model",
                description: "Load and switch JARVIS to a different LM Studio model by name/ID.",
                parameters: {
                    type: "object",
                    properties: {
                        model: { type: "string", description: "Target model ID or partial name from list_models" }
                    },
                    required: ["model"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "set_reminder",
                description: "Set a one-shot timer/reminder (delay_seconds) or daily recurring reminder/skill schedule (daily_time in HH:MM).",
                parameters: {
                    type: "object",
                    properties: {
                        message: { type: "string", description: "What to remind the user about" },
                        delay_seconds: { type: "number", description: "Delay in seconds for a one-shot reminder" },
                        daily_time: { type: "string", description: "Optional 24-hour time like '08:30' for a daily recurring reminder" },
                        skill_name: { type: "string", description: "Optional custom skill name to execute when triggered" }
                    },
                    required: ["message"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "list_reminders",
                description: "List all active reminders and scheduled routines.",
                parameters: { type: "object", properties: {} }
            }
        },
        {
            type: "function",
            function: {
                name: "cancel_reminder",
                description: "Cancel an active reminder by number, text snippet, or 'all'.",
                parameters: {
                    type: "object",
                    properties: {
                        target: { type: "string", description: "Reminder number, text match, or 'all'" }
                    },
                    required: ["target"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "read_clipboard",
                description: "Read the text currently copied to the Windows clipboard.",
                parameters: { type: "object", properties: {} }
            }
        },
        {
            type: "function",
            function: {
                name: "write_clipboard",
                description: "Copy text to the Windows clipboard.",
                parameters: {
                    type: "object",
                    properties: {
                        text: { type: "string", description: "Text to copy to clipboard" }
                    },
                    required: ["text"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "calendar_add",
                description: "Add an event, meeting, or appointment to the user's calendar.",
                parameters: {
                    type: "object",
                    properties: {
                        title: { type: "string", description: "Event title" },
                        when: { type: "string", description: "Natural date/time string like 'today 3pm', 'tomorrow 10:30am', or ISO datetime" },
                        notes: { type: "string", description: "Optional event notes" }
                    },
                    required: ["title", "when"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "calendar_today",
                description: "Show today's and upcoming calendar events from local calendar and configured ICS feed.",
                parameters: { type: "object", properties: {} }
            }
        },
        {
            type: "function",
            function: {
                name: "morning_briefing",
                description: "Generate a concise spoken briefing with current time, weather, today's calendar events, active reminders, and unread email summary.",
                parameters: {
                    type: "object",
                    properties: {
                        location: { type: "string", description: "Optional city name for weather lookup" }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "pc_health",
                description: "Check live Windows PC stats: CPU usage, RAM, disk space, battery, and top resource-using processes.",
                parameters: { type: "object", properties: {} }
            }
        },
        {
            type: "function",
            function: {
                name: "power_control",
                description: "Control PC power/system state: 'mute', 'unmute', 'lock', 'brightness' (0-100), 'sleep', or 'restart'. Sleep/restart require user confirmation.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["mute", "unmute", "lock", "sleep", "restart", "brightness"] },
                        value: { type: "number", description: "Brightness percentage 0-100 when action is 'brightness'" }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "screenshot_to_clipboard",
                description: "Capture the current screen and copy the image directly to the Windows clipboard.",
                parameters: { type: "object", properties: {} }
            }
        },
        {
            type: "function",
            function: {
                name: "search_user_files",
                description: "Search files by name across the user's Desktop, Documents, Downloads, or workspace.",
                parameters: {
                    type: "object",
                    properties: {
                        query: { type: "string", description: "Filename keywords to search for" },
                        folder: { type: "string", description: "Optional folder hint: desktop, documents, downloads, or path" }
                    },
                    required: ["query"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "read_user_file",
                description: "Extract and read text content from a local file (.txt, .md, .json, .csv, .pdf, .docx, code files).",
                parameters: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Full file path returned by search_user_files" }
                    },
                    required: ["path"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "youtube_play",
                description: "Search YouTube and open/play the top matching video in the browser.",
                parameters: {
                    type: "object",
                    properties: {
                        query: { type: "string", description: "Video search query or YouTube URL" }
                    },
                    required: ["query"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "youtube_control",
                description: "Control an open YouTube video in the browser.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["play_pause", "skip_ad", "mute", "fullscreen", "next"] }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "youtube_summarize",
                description: "Extract title, channel, description, and captions from the active YouTube video tab to summarize it.",
                parameters: { type: "object", properties: {} }
            }
        },
        {
            type: "function",
            function: {
                name: "clipboard_history",
                description: "List recent clipboard entries or restore an older copied item back onto the clipboard.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["list", "restore"] },
                        index: { type: "number", description: "1-based index to restore when action is 'restore'" }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "workspace_mode",
                description: "Activate, list, or save a multi-app workspace mode (e.g. 'coding', 'study', 'chill'), or snap a window left/right.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["activate", "list", "save", "snap"] },
                        name: { type: "string", description: "Workspace mode name or window keyword when snapping" },
                        side: { type: "string", enum: ["left", "right", "maximize"], description: "Window snap position when action is 'snap'" },
                        apps: { type: "array", items: { type: "string" }, description: "Apps to launch when saving a preset" },
                        spotify_query: { type: "string", description: "Optional Spotify playlist/query for workspace preset" },
                        volume: { type: "number", description: "Optional system volume 0-100" }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "trigger_webhook",
                description: "Trigger, save, or list custom smart-home / webhook actions or Home Assistant services.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["trigger", "save", "list"] },
                        name: { type: "string", description: "Webhook/device/scene name" },
                        url: { type: "string", description: "HTTP URL when saving a new webhook" },
                        method: { type: "string", enum: ["GET", "POST"] }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "triage_inbox",
                description: "Categorize recent unread or inbox emails into Urgent/Action, Direct, Receipts & Bills, and Newsletters & Promos.",
                parameters: {
                    type: "object",
                    properties: {
                        account: { type: "string", description: "Optional email account name ('gmail', 'hotmail')" },
                        count: { type: "number", description: "Number of recent emails to triage (default 15)" },
                        unread_only: { type: "boolean", description: "True for unread only (default true)" }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "calendar_upcoming",
                description: "List upcoming calendar events over the next N days (default 7) from local calendar and ICS feed.",
                parameters: {
                    type: "object",
                    properties: {
                        days: { type: "number", description: "Number of days ahead to show (default 7)" }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "calendar_delete",
                description: "Delete a local calendar event by number, title keyword, ID, or 'all'.",
                parameters: {
                    type: "object",
                    properties: {
                        target: { type: "string", description: "Event number, title keyword, id, or 'all'" }
                    },
                    required: ["target"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "manage_todos",
                description: "Add, list, toggle/complete, or delete tasks on the user's persistent todo list.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["add", "list", "complete", "toggle", "delete"] },
                        content: { type: "string", description: "Task description when adding" },
                        target: { type: "string", description: "Task number, text match, id, or 'completed'/'all' when completing/deleting" }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "focus_timer",
                description: "Start, stop, or check status of a Pomodoro / deep-work focus session timer.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["start", "stop", "status"] },
                        minutes: { type: "number", description: "Duration in minutes (default 25)" },
                        task: { type: "string", description: "Optional focus task label" }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "run_routine",
                description: "Run or list chained multi-step routines (e.g. 'morning_start', 'night_mode', 'focus_time') or save a new routine.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["run", "list", "save"] },
                        name: { type: "string", description: "Routine name (e.g. 'night_mode', 'morning_start', 'focus_time')" },
                        description: { type: "string" },
                        steps: { type: "array", items: { type: "object" } }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "search_knowledge_base",
                description: "Search inside local documents/notes/PDFs/DOCX by content (RAG), re-index folders, or add/list indexed folders.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["search", "index", "add_folder", "list_folders"] },
                        query: { type: "string", description: "Content query when action is 'search'" },
                        folder: { type: "string", description: "Folder path when action is 'add_folder'" }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "app_volume",
                description: "Adjust or mute/unmute the Windows audio volume of a specific running application (e.g. 'chrome', 'spotify', 'discord').",
                parameters: {
                    type: "object",
                    properties: {
                        app: { type: "string", description: "App process name keyword (e.g. 'chrome', 'spotify')" },
                        level: { type: "number", description: "Optional volume level 0-100" },
                        mute: { type: "boolean", description: "Optional true to mute, false to unmute" }
                    },
                    required: ["app"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "kill_process",
                description: "Terminate a running Windows process by name or PID. Always requires user confirmation.",
                parameters: {
                    type: "object",
                    properties: {
                        target: { type: "string", description: "Process name (e.g. 'notepad') or numeric PID" }
                    },
                    required: ["target"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "manage_triggers",
                description: "Create, list, or delete event-driven routine triggers (schedule time/days, battery_below %, ram_above %, or app_launched).",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["list", "add", "delete"] },
                        name: { type: "string" },
                        type: { type: "string", enum: ["schedule", "battery_below", "ram_above", "app_launched"] },
                        routine_name: { type: "string", description: "Routine to run when triggered" },
                        time: { type: "string", description: "24h HH:MM for schedule trigger" },
                        threshold: { type: "number", description: "Percentage threshold for battery_below or ram_above" },
                        app_process: { type: "string", description: "App/window keyword for app_launched" },
                        target: { type: "string", description: "Trigger name/id/number when deleting" }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "git_status",
                description: "Show current git branch, dirty/changed files, and recent commits for the workspace.",
                parameters: { type: "object", properties: {} }
            }
        },
        {
            type: "function",
            function: {
                name: "git_diff",
                description: "Inspect current unstaged/staged git diff for the workspace or a specific file.",
                parameters: {
                    type: "object",
                    properties: {
                        file: { type: "string", description: "Optional relative file path" }
                    }
                }
            }
        },
        {
            type: "function",
            function: {
                name: "browser_tabs",
                description: "List, switch, open, or close tabs in the automation browser.",
                parameters: {
                    type: "object",
                    properties: {
                        action: { type: "string", enum: ["list", "switch", "new", "close"] },
                        target: { type: "string", description: "1-based tab index, title/URL keyword, or URL for new tab" }
                    },
                    required: ["action"]
                }
            }
        },
        {
            type: "function",
            function: {
                name: "news_digest",
                description: "Fetch and summarize headlines from configured RSS/Atom feeds in Settings.",
                parameters: { type: "object", properties: {} }
            }
        },
        {
            type: "function",
            function: {
                name: "switch_persona",
                description: "Switch JARVIS response persona/mode ('jarvis_formal', 'concise_operator', 'coding_pair', 'tutor').",
                parameters: {
                    type: "object",
                    properties: {
                        persona: { type: "string", description: "Persona id or name" }
                    },
                    required: ["persona"]
                }
            }
        }
    ];
}

async function executeCheckEmails(args: any): Promise<string> {
    const config = loadConfig();
    return await runCheckEmails(config, args);
}

async function executeReadEmail(args: any): Promise<string> {
    const config = loadConfig();
    return await runReadEmail(config, args);
}

function stageEmailConfirmation(draft: IDraftEmailPayload, heading: string): string {
    const resolvedTo = resolveEmailRecipient(draft.to);
    const stagedDraft: IDraftEmailPayload = { ...draft, to: resolvedTo };
    pendingConfirmation = {
        kind: 'email',
        summary: `Send email to ${resolvedTo} | Subject: "${stagedDraft.subject}"`,
        draft: stagedDraft,
        createdAt: Date.now()
    };
    return `${heading}\nTo: ${resolvedTo}\nSubject: ${stagedDraft.subject}\nBody:\n${stagedDraft.body}\n\nSay "yes" or "send it" to confirm, or "cancel" to discard.`;
}

async function executeDraftEmail(args: any): Promise<string> {
    const to = String(args?.to || '').trim();
    const subject = String(args?.subject || '').trim();
    const body = String(args?.body || '').trim();
    if (!to || !body) return 'Please provide both a recipient and message body for the email draft, Sir.';
    return stageEmailConfirmation({
        ...(args?.account ? { account: String(args.account) } : {}),
        to,
        subject: subject || '(No Subject)',
        body
    }, 'Here is the email draft:');
}

async function executeReplyEmail(args: any): Promise<string> {
    const body = String(args?.body || '').trim();
    if (!body) return 'Please tell me what you want the reply to say, Sir.';

    const config = loadConfig();
    const idx = Number(args?.index);
    let target = getLastReadEmail();
    if (Number.isFinite(idx) && idx >= 1) {
        const item = getLastEmailList()[idx - 1];
        if (!item) return `I don't see email #${idx} in your last list, Sir. Run check_emails first.`;
        await runReadEmail(config, { index: idx });
        target = getLastReadEmail();
    }
    if (!target) {
        return 'Please check or read an email first so I know who to reply to, Sir.';
    }

    const replySubject = /^re:/i.test(target.subject) ? target.subject : `Re: ${target.subject}`;
    return stageEmailConfirmation({
        account: (typeof args?.account === 'string' && args.account) ? args.account : target.account,
        to: target.fromAddress || target.from,
        subject: replySubject,
        body,
        ...(target.messageId ? { inReplyTo: target.messageId, references: target.messageId } : {})
    }, `Here is the reply draft to ${target.from}:`);
}

async function executeSendEmail(args: any): Promise<string> {
    const config = loadConfig();
    const to = String(args?.to || '').trim();
    const subject = String(args?.subject || '(No Subject)').trim();
    const body = String(args?.body || '').trim();
    if (!to || !body) return 'Please provide both a recipient and message body, Sir.';

    const payload: IDraftEmailPayload = {
        ...(args?.account ? { account: String(args.account) } : {}),
        to,
        subject,
        body
    };

    if (args?.confirm === true) {
        pendingConfirmation = null;
        return await sendEmailViaSmtp(config, payload);
    }
    return stageEmailConfirmation(payload, 'I prepared this email for your approval:');
}

function executeManageContacts(args: any): string {
    const action = String(args?.action || 'list').toLowerCase();
    if (action === 'save') {
        const name = String(args?.name || '').trim();
        const email = String(args?.email || '').trim();
        if (!name || !email || !email.includes('@')) {
            return 'Please provide both a contact name and valid email address, Sir.';
        }
        const saved = saveContact(name, email);
        return `Saved contact ${saved.name} (${saved.email}), Sir.`;
    }
    const contacts = loadContacts();
    if (contacts.length === 0) return 'You have no saved email contacts yet, Sir.';
    return `Saved contacts:\n` + contacts.map((c, i) => `${i + 1}. ${c.name} — ${c.email}`).join('\n');
}

async function tryClickViaOcr(
    description: string,
    resolvedWindow: IOpenWindow | null,
    windows: IOpenWindow[],
    elementKey: string,
    isShortLabel: boolean
): Promise<string | null> {
    if (Date.now() - lastOcrTimestamp > 10000 || lastOcrLines.length === 0) {
        await extractScreenText();
    }
    if (lastOcrLines.length === 0) return null;

    const candidates = resolvedWindow && resolvedWindow.x !== null && resolvedWindow.y !== null && resolvedWindow.w !== null && resolvedWindow.h !== null
        ? lastOcrLines.filter(l => {
            const cx = l.x + l.width / 2;
            const cy = l.y + l.height / 2;
            return cx >= resolvedWindow.x! && cx <= resolvedWindow.x! + resolvedWindow.w! &&
                   cy >= resolvedWindow.y! && cy <= resolvedWindow.y! + resolvedWindow.h!;
        })
        : lastOcrLines;

    let bestLine: IOcrLine | null = null;
    let bestScore = 0;
    for (const line of candidates) {
        const score = scoreElementNameMatch(line.text, description);
        if (score > bestScore) {
            bestScore = score;
            bestLine = line;
        }
    }

    if (!bestLine || bestScore < 25) return null;
    const clickX = Math.round(bestLine.x + bestLine.width / 2);
    const clickY = Math.round(bestLine.y + bestLine.height / 2);
    const anchorWindow = resolvedWindow || findWindowContainingPoint(clickX, clickY, windows);
    if (anchorWindow?.title) await focusWindowAndSettle(anchorWindow.title);
    await performMouseClick(clickX, clickY);
    if (isShortLabel) {
        saveUIElement(elementKey, clickX, clickY, undefined, anchorWindow?.title, anchorWindow?.x ?? undefined, anchorWindow?.y ?? undefined);
    }
    lastUIClickAttempt = { name: elementKey, x: clickX, y: clickY, timestamp: Date.now() };
    return `Clicked visible text "${bestLine.text}" at (${clickX}, ${clickY}) via screen OCR, Sir.`;
}

function pushNotification(title: string, message: string): void {
    jarvisNotifications.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title,
        message,
        timestamp: new Date().toISOString()
    });
    if (jarvisNotifications.length > 30) jarvisNotifications.shift();
}

async function pollEmailWatcherOnce(): Promise<void> {
    if (!emailWatcherEnabled) return;
    const config = loadConfig();
    const unread = await checkUnreadSummaryForWatcher(config);
    for (const item of unread) {
        const key = `${item.account}:${item.uid}`;
        if (!seenWatcherEmailKeys.has(key)) {
            seenWatcherEmailKeys.add(key);
            pushNotification(`New ${item.account} email`, `From ${item.from}: ${item.subject}`);
            console.log(chalk.magenta(`[Email Watcher]: New ${item.account} email from ${item.from} — "${item.subject}"`));
        }
    }
}

function setEmailWatcherEnabled(enabled: boolean): void {
    emailWatcherEnabled = enabled;
    if (emailWatcherTimer) {
        clearInterval(emailWatcherTimer);
        emailWatcherTimer = null;
    }
    if (enabled) {
        pollEmailWatcherOnce().catch(() => {});
        emailWatcherTimer = setInterval(() => {
            pollEmailWatcherOnce().catch(() => {});
        }, 3 * 60 * 1000);
    }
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
                const genericBrowser = !appKey || appKey === 'browser' || appKey === 'default' || appKey === 'web';
                if (genericBrowser) {
                    await openInBrowser(targetUrl);
                    return `Opened ${targetUrl} in your default browser, Sir.`;
                }
                const specific = await openUrlInSpecificBrowser(targetUrl, app);
                if (!specific.launched) {
                    return specific.message;
                }
                return `Launched ${app} (${specific.executable}) to ${targetUrl}`;
            }
            const similarKey = findSimilarSavedAppKey(appKey, appPaths);
            if (appPaths[appKey] || similarKey) {
                const p = appPaths[appKey] || appPaths[similarKey!];
                if (!isRestrictedWindowsAppsPath(p)) {
                    try {
                        await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process '${p.replace(/'/g, "''")}'"`, { windowsHide: true });
                        if (similarKey && !appPaths[appKey]) saveAppPath(app, p); // learn this spelling too, so it's an exact hit next time
                        return `Launched ${app} from memory, Sir.`;
                    } catch (err) {
                        console.log(chalk.yellow(`[App Launch]: Saved path "${p}" failed for ${app}, falling back to other launch methods.`));
                    }
                }
            }
            const uris: any = { 'spotify': 'spotify:', 'discord': 'discord:' };
            if (uris[appKey]) {
                await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process '${uris[appKey]}'"`, { windowsHide: true });
                saveAppPath(app, uris[appKey]);
                return `Launched ${app}, Sir.`;
            }
            const windowsAppsAlias = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', executable);
            if (fs.existsSync(windowsAppsAlias)) {
                await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process '${windowsAppsAlias.replace(/'/g, "''")}'"`, { windowsHide: true });
                saveAppPath(app, windowsAppsAlias);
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
async function searchSpotifyApi(
    query: string,
    type: 'track' | 'artist' | 'playlist',
    options?: { pickRandom?: boolean | undefined; excludeId?: string | undefined }
): Promise<{ id: string, name?: string, artist?: string } | null> {
    const token = await getSpotifyAccessToken();
    if (!token) return null;
    try {
        const response = await axios.get('https://api.spotify.com/v1/search', {
            params: { q: query, type, limit: type === 'playlist' || options?.pickRandom ? 10 : 5 },
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });

        if (type === 'playlist') {
            let items = (response.data?.playlists?.items || []).filter((p: any) => p && p.id);
            if (options?.excludeId) {
                const filtered = items.filter((p: any) => p.id !== options.excludeId);
                if (filtered.length > 0) items = filtered;
            }
            if (items.length > 0) {
                const randomChoice = items[Math.floor(Math.random() * Math.min(items.length, 5))];
                return { id: randomChoice.id, name: randomChoice.name };
            }
            return null;
        }

        const items = (type === 'track' ? response.data?.tracks?.items : response.data?.artists?.items) || [];
        if (items.length > 0) {
            const picked = options?.pickRandom
                ? items[Math.floor(Math.random() * items.length)]
                : items[0];
            const artist = type === 'track'
                ? (picked.artists || []).map((a: any) => a.name).filter(Boolean).join(', ')
                : undefined;
            return { id: picked.id, name: picked.name, artist: artist || undefined };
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

// Searches Spotify for up to `limit` playable tracks, returning their URIs and metadata.
async function searchSpotifyTracks(
    query: string,
    limit = 10
): Promise<Array<{ id: string; uri: string; name: string; artist?: string }>> {
    const token = (await getSpotifyUserAccessToken()) || (await getSpotifyAccessToken());
    if (!token) return [];
    try {
        const response = await axios.get('https://api.spotify.com/v1/search', {
            params: { q: query, type: 'track', limit },
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });
        const items = response.data?.tracks?.items || [];
        return items
            .filter((t: any) => t && t.id)
            .map((t: any) => {
                const artist = (t.artists || []).map((a: any) => a.name).filter(Boolean).join(', ');
                return {
                    id: t.id,
                    uri: `spotify:track:${t.id}`,
                    name: t.name || query,
                    ...(artist ? { artist } : {})
                };
            });
    } catch {
        return [];
    }
}

// Artist URIs (spotify:artist:ID) only open the artist page on launch - they don't auto-play.
// Fetching top tracks lets us queue real playable tracks when context playback isn't available.
async function getArtistTopTrackIds(artistId: string): Promise<string[]> {
    const token = (await getSpotifyUserAccessToken()) || (await getSpotifyAccessToken());
    if (!token) return [];
    try {
        const response = await axios.get(`https://api.spotify.com/v1/artists/${artistId}/top-tracks`, {
            params: { market: 'US' },
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });
        const tracks = response.data?.tracks || [];
        return tracks.map((t: any) => t?.id).filter(Boolean);
    } catch {
        return [];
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

// Resolves a launchable Spotify.exe path (skipping restricted WindowsApps container
// paths, which fail under Start-Process; the LocalAppData AppExecutionAlias works).
async function getSpotifyExecutablePath(): Promise<string> {
    const appPaths = loadAppPaths();
    const cached = appPaths['spotify'];
    if (cached && cached.toLowerCase().endsWith('.exe') && !isRestrictedWindowsAppsPath(cached) && fs.existsSync(cached)) {
        return cached;
    }

    const candidates = [
        path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'Spotify.exe'),
        path.join(process.env.APPDATA || '', 'Spotify', 'Spotify.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Spotify', 'Spotify.exe'),
        path.join(process.env.PROGRAMFILES || '', 'Spotify', 'Spotify.exe'),
        path.join(process.env['PROGRAMFILES(X86)'] || '', 'Spotify', 'Spotify.exe')
    ];
    for (const candidate of candidates) {
        if (candidate && fs.existsSync(candidate)) {
            return candidate;
        }
    }
    return '';
}

function toSpotifyUriComponent(text: string): string {
    return encodeURIComponent(text).replace(/'/g, '%27');
}

// RELIABLE PLAYBACK SWITCH: Kill running Spotify, then relaunch with --uri flag
// (falling back to the spotify: protocol handler if exe launch fails).
async function launchSpotifyUri(uri: string): Promise<void> {
    const exePath = await getSpotifyExecutablePath();
    console.log(chalk.cyan(`[Spotify]: Launching URI: ${uri}`));
    try {
        await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Stop-Process -Name Spotify -Force -ErrorAction SilentlyContinue"`, { windowsHide: true });
    } catch (e) {} // Spotify may not be running — that's fine
    await new Promise(r => setTimeout(r, 1200));

    if (exePath) {
        try {
            console.log(chalk.cyan(`[Spotify]: Relaunching via exe: ${exePath} --uri=${uri}`));
            await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath '${exePath.replace(/'/g, "''")}' -ArgumentList '--uri=${uri.replace(/'/g, "''")}'"`, { windowsHide: true });
            return;
        } catch (err) {
            console.log(chalk.yellow(`[Spotify]: Exe launch failed, falling back to protocol handler.`));
        }
    }
    console.log(chalk.cyan(`[Spotify]: Relaunching via protocol handler: ${uri}`));
    await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process '${uri.replace(/'/g, "''")}'"`, { windowsHide: true });
}

// Ensures Spotify desktop is open before Web API playback so "open spotify and play ..."
// always brings up Spotify visibly and gives Spotify Connect time to register.
async function ensureSpotifyOpenForPlayback(focusIfRunning = false): Promise<void> {
    const windows = await getOpenWindows();
    const spotifyWin = windows.find(w => w.process.toLowerCase() === 'spotify');
    if (spotifyWin) {
        if (focusIfRunning || spotifyWin.minimized) {
            await focusWindow(undefined, 'Spotify');
        }
        return;
    }

    try {
        await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process 'spotify:'"`, { windowsHide: true });
    } catch (e) {
        const exePath = await getSpotifyExecutablePath();
        if (exePath) {
            await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process '${exePath.replace(/'/g, "''")}'"`, { windowsHide: true });
        }
    }

    const token = await getSpotifyUserAccessToken();
    if (!token) {
        await new Promise(r => setTimeout(r, 1500));
        return;
    }
    for (let i = 0; i < 10; i++) {
        await new Promise(r => setTimeout(r, 600));
        const deviceId = await getSpotifyDeviceId();
        if (deviceId) break;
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
        if (!res.data || res.data.is_playing === false) return false;
        if (expected.context_uri) {
            if (res.data.context?.uri === expected.context_uri) return true;
            if (expected.context_uri.includes(':collection')) {
                if (typeof res.data.context?.uri === 'string' && res.data.context.uri.includes('collection')) {
                    return true;
                }
                const trackId = res.data.item?.id;
                if (trackId) {
                    try {
                        const containsRes = await axios.get('https://api.spotify.com/v1/me/tracks/contains', {
                            params: { ids: trackId },
                            headers: { 'Authorization': `Bearer ${token}` },
                            timeout: 5000
                        });
                        if (Array.isArray(containsRes.data) && containsRes.data[0] === true) {
                            return true;
                        }
                    } catch {}
                }
            }
            if (expected.context_uri.startsWith('spotify:artist:')) {
                const artists = res.data.item?.artists || [];
                if (artists.some((a: any) => a?.uri === expected.context_uri)) return true;
            }
            return false;
        }
        if (expected.uris && expected.uris.length > 0) {
            return expected.uris.includes(res.data.item?.uri);
        }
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
let likedCollectionContextSupported: boolean | null = null;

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

    if (likedCollectionContextSupported !== false) {
        const userId = await getSpotifyUserId(token);
        if (userId) {
            const played = await playViaSpotifyWebApi({ context_uri: `spotify:user:${userId}:collection` });
            if (played) {
                likedCollectionContextSupported = true;
                lastSpotifyQuery = 'liked songs';
                return "Now playing through your Liked Songs playlist, Sir.";
            }
            likedCollectionContextSupported = false;
            console.log(chalk.yellow(`[Spotify]: Liked Songs collection context unverified — using real track queue.`));
        }
    }

    try {
        const allUris: string[] = [];
        let total = 0;
        let offset = 0;
        const maxTracks = 500;

        while (offset < maxTracks) {
            const tracksRes = await axios.get('https://api.spotify.com/v1/me/tracks', {
                params: { limit: 50, offset },
                headers: { 'Authorization': `Bearer ${token}` },
                timeout: 8000
            });
            total = tracksRes.data?.total || 0;
            const items = tracksRes.data?.items || [];
            if (items.length === 0) break;
            for (const item of items) {
                if (item?.track?.uri) allUris.push(item.track.uri);
            }
            offset += items.length;
            if (offset >= total) break;
        }

        if (allUris.length === 0) return "Your Liked Songs library appears to be empty, Sir.";

        let played = await playViaSpotifyWebApi({ uris: allUris.slice(0, 200) });
        if (!played && allUris.length > 50) {
            played = await playViaSpotifyWebApi({ uris: allUris.slice(0, 50) });
        }
        lastSpotifyQuery = 'liked songs';
        if (played) {
            const countLabel = allUris.length >= total ? `your full Liked Songs playlist (${allUris.length} songs)` : `${Math.min(allUris.length, 200)} of your ${total} Liked Songs`;
            return `Now playing ${countLabel}, Sir.`;
        }
        return `I sent the command to play your Liked Songs, Sir, but I couldn't confirm playback actually started — please check Spotify.`;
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

async function getCurrentlyPlayingTrack(): Promise<{ title: string; artist?: string; uri?: string } | null> {
    const token = await getSpotifyUserAccessToken();
    if (!token) return null;
    try {
        const res = await axios.get('https://api.spotify.com/v1/me/player/currently-playing', {
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });
        const item = res.data?.item;
        if (!item?.id) return null;
        const artist = (item.artists || []).map((a: any) => a.name).filter(Boolean).join(', ');
        return {
            title: item.name,
            artist: artist || undefined,
            uri: item.uri || `spotify:track:${item.id}`
        };
    } catch {
        return null;
    }
}

async function resolveTrackByQuery(
    query: string,
    pickRandom = false
): Promise<{ id: string; uri: string; title: string; artist?: string; label: string } | null> {
    const trackRes = await searchSpotifyApi(query, 'track', { pickRandom });
    if (trackRes?.id) {
        const title = trackRes.name || query;
        const label = trackRes.artist ? `${title} by ${trackRes.artist}` : title;
        return {
            id: trackRes.id,
            uri: `spotify:track:${trackRes.id}`,
            title,
            ...(trackRes.artist ? { artist: trackRes.artist } : {}),
            label
        };
    }
    const fallbackId = await findSpotifyTrack(query);
    if (fallbackId) {
        return { id: fallbackId, uri: `spotify:track:${fallbackId}`, title: query, label: query };
    }
    return null;
}

async function playTrackQueue(
    songsToPlay: string[],
    options: { shuffle?: boolean | undefined; openApp?: boolean | undefined; saveSuggested?: boolean | undefined } = {}
): Promise<string> {
    const uniqueQueries = songsToPlay.map(s => s.trim()).filter(Boolean);
    if (uniqueQueries.length === 0) return 'Please tell me which songs you want me to play, Sir.';

    await ensureSpotifyOpenForPlayback(Boolean(options.openApp));

    const resolved: Array<{ id: string; uri: string; title: string; artist?: string; label: string }> = [];
    for (const q of uniqueQueries) {
        const track = await resolveTrackByQuery(q);
        if (track) resolved.push(track);
    }

    if (resolved.length === 0) {
        const fallbackQuery = uniqueQueries[0];
        await launchSpotifyUri(`spotify:search:${toSpotifyUriComponent(fallbackQuery)}`);
        return `I opened Spotify and searched for "${fallbackQuery}", Sir.`;
    }

    if (options.saveSuggested) {
        addSuggestedSongsToProfile(resolved.map(t => ({ title: t.title, artist: t.artist, uri: t.uri })));
    }

    const queue = options.shuffle ? [...resolved].sort(() => Math.random() - 0.5) : resolved;
    const uris = queue.map(t => t.uri);
    lastSpotifyQuery = queue[0].label;

    const playedDirectly = await playViaSpotifyWebApi({ uris });
    if (!playedDirectly) {
        await launchSpotifyUri(uris[0]);
    }
    const confidenceHint = playedDirectly ? '' : ` I've sent the switch command, but please check it actually took — say "wrong" if it didn't.`;
    const preview = queue.slice(0, 3).map(t => `"${t.label}"`).join(', ') + (queue.length > 3 ? ` (+${queue.length - 3} more)` : '');
    return `Opened Spotify and queued ${queue.length} song${queue.length > 1 ? 's' : ''}: ${preview}, Sir.${confidenceHint}`;
}

async function playSuggestedSongs(options: { shuffle?: boolean | undefined; openApp?: boolean | undefined } = {}): Promise<string> {
    const profile = loadUserProfile();
    let saved = profile.suggested_songs || [];

    // Fallback: pull any song facts previously saved in actionMemories if suggested_songs is empty
    if (saved.length === 0 && actionMemories.length > 0) {
        const memorySongs = actionMemories
            .filter(m => (m.toolName === 'spotify_play' || /song|music/i.test(String(m.args?.topic || '') + ' ' + m.outcome)) && typeof m.args?.query === 'string')
            .map(m => String(m.args.query))
            .filter(q => !/\brandom\b/i.test(q));
        if (memorySongs.length > 0) {
            return await playTrackQueue(memorySongs, { shuffle: options.shuffle, openApp: options.openApp });
        }
    }

    if (saved.length === 0) {
        return `You haven't saved any suggested songs yet, Sir. Say something like "save songs: Changes by 2Pac, Lose Yourself" or "open spotify and play <song>" and I'll remember and play them for you!`;
    }

    await ensureSpotifyOpenForPlayback(Boolean(options.openApp));

    const ordered = options.shuffle ? [...saved].sort(() => Math.random() - 0.5) : [...saved];
    const uris: string[] = [];
    const labels: string[] = [];
    let profileUpdated = false;

    for (const entry of ordered) {
        if (entry.uri) {
            uris.push(entry.uri);
            labels.push(entry.artist ? `${entry.title} by ${entry.artist}` : entry.title);
        } else {
            const lookup = entry.artist ? `${entry.title} ${entry.artist}` : entry.title;
            const resolved = await resolveTrackByQuery(lookup);
            if (resolved) {
                entry.uri = resolved.uri;
                entry.title = resolved.title;
                if (resolved.artist) entry.artist = resolved.artist;
                profileUpdated = true;
                uris.push(resolved.uri);
                labels.push(resolved.label);
            }
        }
    }

    if (profileUpdated) {
        profile.updatedAt = new Date().toISOString();
        saveUserProfile(profile);
    }

    if (uris.length === 0) {
        return `I found your suggested songs list, Sir, but couldn't resolve any playable tracks on Spotify right now.`;
    }

    lastSpotifyQuery = labels[0];
    const playedDirectly = await playViaSpotifyWebApi({ uris });
    if (!playedDirectly) {
        await launchSpotifyUri(uris[0]);
    }
    const confidenceHint = playedDirectly ? '' : ` I've sent the switch command, but please check it actually took — say "wrong" if it didn't.`;
    const preview = labels.slice(0, 3).map(l => `"${l}"`).join(', ') + (labels.length > 3 ? ` (+${labels.length - 3} more)` : '');
    return `Playing your suggested songs (${uris.length}): ${preview}, Sir.${confidenceHint}`;
}

async function executeSpotifyPlay(args: any): Promise<string> {
    const requestedQuery = String(args.query || '').trim();
    const openApp = Boolean(args.open_app);
    const wantsShuffle = /\b(random|shuffle)\b/i.test(requestedQuery);

    // 1. Play previously suggested/saved songs ("play songs I suggested", "play my suggested songs")
    if (args.use_suggested || /\b(?:songs?\s+i\s+suggested|my\s+suggested\s+songs?|suggested\s+songs?|songs?\s+i\s+told\s+you)\b/i.test(requestedQuery)) {
        return await playSuggestedSongs({ shuffle: wantsShuffle, openApp: true });
    }

    // 2. Play an explicit array of suggested songs
    if (Array.isArray(args.songs) && args.songs.length > 0) {
        return await playTrackQueue(args.songs.map(String), {
            shuffle: wantsShuffle,
            openApp: true,
            saveSuggested: Boolean(args.save_suggested)
        });
    }

    // "Liked Songs" means the user's actual Spotify library, not a searchable
    // playlist/genre — route it to the real user-auth flow before any of the
    // genre-pool/search logic below gets a chance to treat it as a search term.
    // Default is continuous playback through the whole playlist ("play my liked
    // songs", "my liked songs playlist"); only an explicit singular "a/one/random
    // song|track" (and no "playlist" in the same phrase) means just one track.
    if (/\bliked songs?\b/i.test(requestedQuery)) {
        await ensureSpotifyOpenForPlayback(openApp);
        const wantsSingleSong = /\b(?:a|one|single|random)\s+(?:song|track)\b/i.test(requestedQuery)
            && !/\bplaylist\b/i.test(requestedQuery);
        return wantsSingleSong ? await playRandomLikedSong() : await playLikedSongsPlaylist();
    }

    // Detect "random" anywhere in the query, not just as an exact standalone word
    const wantsRandom = /\brandom\b/i.test(requestedQuery);
    const isDifferentPlaylist = /\b(?:different|another|switch|change|something else|new|other)\s*(?:playlist|music|songs?)?\s*$/i.test(requestedQuery);
    const wantsSingleRandomSong = wantsRandom
        && /\b(?:song|track)\b/i.test(requestedQuery)
        && !/\b(?:playlist|songs|tracks|music)\b/i.test(requestedQuery);

    let query = requestedQuery;
    if (wantsRandom || isDifferentPlaylist) {
        // Extract any genre hint from the query (e.g. "random coding music" → "coding")
        const genreHint = requestedQuery
            .replace(/\b(?:open|spotify|and|random|play|me|a|some|something|different|another|switch|change|new|other|playlist|music|songs?|tracks?|one)\b/gi, '')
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
        const varietyGenres = [
            'hip hop hits', '90s rap classics', 'top pop hits', 'indie rock mix',
            'r&b soul vibes', 'classic rock hits', '2000s throwback hits',
            'jazz classics', 'acoustic chill', 'edm party hits'
        ];

        // Pick the genre pool based on what the user asked for.
        // A bare "random" with no genre hint picks across all music styles.
        let pool: string[];
        if (/coding|programming|code|dev|hacker/i.test(genreHint)) {
            pool = codingGenres;
        } else if (/chill|lofi|lo-fi|relax|study|ambient/i.test(genreHint)) {
            pool = chillGenres;
        } else if (/synth|cyber|electro|energy|house/i.test(genreHint)) {
            pool = energyGenres;
        } else if (genreHint.length >= 2) {
            pool = [`${genreHint} hits`, `${genreHint} mix`, `${genreHint} playlist`];
        } else {
            pool = [...varietyGenres, ...codingGenres, ...chillGenres, ...energyGenres];
        }

        const available = pool.filter(g => !lastPlayedPlaylist || g.toLowerCase() !== (lastPlayedPlaylist.genre || '').toLowerCase());
        query = available[Math.floor(Math.random() * available.length)] || pool[0];
        console.log(chalk.cyan(`[Spotify]: Random genre selected: "${query}" (from hint: "${genreHint || 'any'}")`));
    } else if (/^(the song|that song|the track|that track|it|this song)$/i.test(requestedQuery)) {
        query = lastSpotifyQuery;
    }

    if (!query) return 'Please provide a song, artist, or playlist to play.';
    lastSpotifyQuery = query;

    const isPlaylistQuery = !wantsSingleRandomSong && (
        wantsRandom || isDifferentPlaylist || args.type === 'playlist' ||
        /\b(?:lofi|lo-fi|chill|beats|playlist|mix|radio|instrumental|ambient|study|sleep|workout|gym|party|jazz|classical|edm|synthwave|pop hits|rock hits|coding|vibe|programming|hacker)\b/i.test(query) ||
        /\b(?:music|songs|vibes|tunes)\b/i.test(query)
    );

    const isArtistQuery = args.type === 'artist' && !isPlaylistQuery;

    try {
        await ensureSpotifyOpenForPlayback(openApp);

        let uri: string = '';
        let titleFound = '';
        let isSavedFavorite = false;
        let playedDirectly = false;

        if (isPlaylistQuery) {
            console.log(chalk.cyan(`[Spotify]: Searching for playlist for '${query}'...`));
            const profile = loadUserProfile();
            const favPlaylists = (profile.favorite_playlists || []).map(f => ({ id: f.id, name: f.name, genre: f.genre }));

            let selectedPlaylistId = '';
            let selectedPlaylistName = '';
            const wantsMyLibrary = /\b(my|saved|favorite|personal|library)\b/i.test(requestedQuery);

            if (wantsMyLibrary && favPlaylists.length > 0) {
                const favMatch = findBestUserPlaylistMatch(requestedQuery, favPlaylists, lastPlayedPlaylist?.id);
                if (favMatch) {
                    selectedPlaylistId = favMatch.id;
                    selectedPlaylistName = favMatch.name;
                    isSavedFavorite = true;
                    console.log(chalk.cyan(`[Spotify]: Matched saved favorite playlist: "${favMatch.name}"`));
                }
            }

            // Check the user's real Spotify library (/v1/me/playlists) — handles private & custom playlists
            if (!selectedPlaylistId) {
                const lib = await fetchUserSpotifyPlaylists(() => getSpotifyUserAccessToken());
                if (lib.items.length > 0) {
                    const libMatch = findBestUserPlaylistMatch(requestedQuery, lib.items, lastPlayedPlaylist?.id);
                    if (libMatch) {
                        selectedPlaylistId = libMatch.id;
                        selectedPlaylistName = libMatch.name;
                        isSavedFavorite = true;
                        console.log(chalk.cyan(`[Spotify]: Matched user Spotify library playlist: "${libMatch.name}" (${libMatch.id})`));
                    }
                } else if (wantsMyLibrary && lib.needsScopeRelogin) {
                    const specificName = normalizePlaylistQuery(requestedQuery);
                    if (specificName) {
                        const windows = await getOpenWindows();
                        const spotifyWin = windows.find(w => w.process.toLowerCase() === 'spotify' && !w.minimized) || null;
                        if (spotifyWin) {
                            const ocrClicked = await tryClickViaOcr(specificName, spotifyWin, windows, `spotify_${specificName}`, false);
                            if (ocrClicked) {
                                return `${ocrClicked} (To control your private playlists without clicking, say "connect spotify" once to grant playlist-read access.)`;
                            }
                        }
                    }
                    return `I need playlist-read permission on your Spotify account first, Sir. Say "connect spotify" or open http://127.0.0.1:${PORT}/spotify/login in your browser once, and I'll be able to play any playlist in your library.`;
                }
            }

            if (!selectedPlaylistId) {
                const playlistRes = await searchSpotifyApi(query, 'playlist', { excludeId: lastPlayedPlaylist?.id });
                if (playlistRes && playlistRes.id) {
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

            // Visual OCR fallback for personalized Home cards (e.g. Daily Mix) not returned by API
            if (!selectedPlaylistId) {
                const specificName = normalizePlaylistQuery(requestedQuery);
                if (specificName) {
                    const windows = await getOpenWindows();
                    const spotifyWin = windows.find(w => w.process.toLowerCase() === 'spotify' && !w.minimized) || null;
                    if (spotifyWin) {
                        const ocrClicked = await tryClickViaOcr(specificName, spotifyWin, windows, `spotify_${specificName}`, false);
                        if (ocrClicked) return ocrClicked;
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

                playedDirectly = await playViaSpotifyWebApi({
                    context_uri: `spotify:playlist:${selectedPlaylistId}`,
                    offset: { position: 0 }
                });

                if (!playedDirectly) {
                    // API track lookup handles private playlists that the public embed scraper cannot read
                    let uris = await getPlaylistTrackUrisViaApi(
                        selectedPlaylistId,
                        async () => (await getSpotifyUserAccessToken()) || (await getSpotifyAccessToken())
                    );
                    if (uris.length === 0) {
                        const tracks = await getPlaylistTracksViaEmbed(selectedPlaylistId);
                        console.log(chalk.cyan(`[Spotify]: Extracted ${tracks.length} tracks from playlist embed`));
                        uris = tracks.map(t => `spotify:track:${t.id}`);
                        if (tracks[0]?.title) {
                            lastPlayedPlaylist.firstTrackTitle = ` (starting with "${tracks[0].title}")`;
                        }
                    }
                    if (uris.length > 0) {
                        playedDirectly = await playViaSpotifyWebApi({ uris });
                        if (!playedDirectly) uri = uris[0];
                    } else {
                        uri = `spotify:playlist:${selectedPlaylistId}`;
                    }
                }
            } else {
                const trackRes = await searchSpotifyApi(`${query} beats`, 'track', { pickRandom: wantsRandom });
                if (trackRes?.id) {
                    titleFound = trackRes.artist ? `${trackRes.name} by ${trackRes.artist}` : (trackRes.name || query);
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
            const artistName = artistRes?.name || query;
            if (artistId) {
                titleFound = artistName;
                // 1. Try playing the artist's context directly via Spotify Web API.
                playedDirectly = await playViaSpotifyWebApi({ context_uri: `spotify:artist:${artistId}` });

                // 2. If artist context wasn't verified/supported, build a real track queue for the artist.
                if (!playedDirectly) {
                    const topIds = await getArtistTopTrackIds(artistId);
                    let artistUris = topIds.map(id => `spotify:track:${id}`);
                    if (artistUris.length === 0) {
                        const searchedTracks = await searchSpotifyTracks(`artist:"${artistName}"`, 10);
                        const fallbackTracks = searchedTracks.length > 0 ? searchedTracks : await searchSpotifyTracks(artistName, 10);
                        artistUris = fallbackTracks.map(t => t.uri);
                    }
                    if (artistUris.length > 0) {
                        playedDirectly = await playViaSpotifyWebApi({ uris: artistUris });
                        if (!playedDirectly) uri = artistUris[0];
                    } else {
                        uri = `spotify:artist:${artistId}`;
                    }
                }
            } else {
                const tracks = await searchSpotifyTracks(query, 10);
                if (tracks.length > 0) {
                    titleFound = tracks[0].artist ? `${tracks[0].name} by ${tracks[0].artist}` : tracks[0].name;
                    const uris = tracks.map(t => t.uri);
                    playedDirectly = await playViaSpotifyWebApi({ uris });
                    if (!playedDirectly) uri = uris[0];
                } else {
                    uri = `spotify:search:${toSpotifyUriComponent(query)}`;
                }
            }
        } else {
            console.log(chalk.cyan(`[Spotify]: Searching for track '${query}'...`));
            const resolved = await resolveTrackByQuery(query, wantsRandom);
            if (resolved) {
                titleFound = resolved.label;
                if (args.save_suggested) {
                    addSuggestedSongsToProfile([{ title: resolved.title, artist: resolved.artist, uri: resolved.uri }]);
                }
                playedDirectly = await playViaSpotifyWebApi({ uris: [resolved.uri] });
                if (!playedDirectly) uri = resolved.uri;
            } else {
                uri = `spotify:search:${toSpotifyUriComponent(query)}`;
            }
        }

        if (!playedDirectly) {
            await launchSpotifyUri(uri);
        }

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

const BROWSER_EXE_MAP: Record<string, { exe: string; paths: string[] }> = {
    chrome: {
        exe: 'chrome.exe',
        paths: [
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
            path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe')
        ]
    },
    'google chrome': {
        exe: 'chrome.exe',
        paths: [
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
            path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe')
        ]
    },
    firefox: {
        exe: 'firefox.exe',
        paths: [
            'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
            'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe',
            path.join(process.env.LOCALAPPDATA || '', 'Mozilla Firefox', 'firefox.exe')
        ]
    },
    'mozilla firefox': {
        exe: 'firefox.exe',
        paths: [
            'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
            'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe'
        ]
    },
    edge: {
        exe: 'msedge.exe',
        paths: [
            'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
            'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
        ]
    },
    msedge: {
        exe: 'msedge.exe',
        paths: [
            'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
            'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
        ]
    },
    'microsoft edge': {
        exe: 'msedge.exe',
        paths: [
            'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
            'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
        ]
    },
    brave: {
        exe: 'brave.exe',
        paths: [
            'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
            'C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
            path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')
        ]
    }
};

async function resolveBrowserExecutable(browserName: string): Promise<string | null> {
    const key = browserName.toLowerCase().trim();
    const appPaths = loadAppPaths();
    const saved = appPaths[key];
    if (saved && /\.exe$/i.test(saved) && fs.existsSync(saved)) {
        return saved;
    }

    const spec = BROWSER_EXE_MAP[key];
    if (spec) {
        for (const candidate of spec.paths) {
            if (candidate && fs.existsSync(candidate)) {
                saveAppPath(key, candidate);
                return candidate;
            }
        }
        try {
            const { stdout } = await execPromise(`where ${spec.exe}`);
            const first = stdout.trim().split(/\r?\n/)[0]?.trim();
            if (first && fs.existsSync(first)) {
                saveAppPath(key, first);
                return first;
            }
        } catch {}
    }

    const discovered = await findInstalledAppPath(key);
    if (discovered && fs.existsSync(discovered)) {
        saveAppPath(key, discovered);
        return discovered;
    }
    return null;
}

async function openUrlInSpecificBrowser(url: string, browserName: string): Promise<{ launched: boolean; executable: string; message: string }> {
    const exe = await resolveBrowserExecutable(browserName);
    if (!exe) {
        return {
            launched: false,
            executable: browserName,
            message: `Could not find "${browserName}" executable on PATH or standard install directories, Sir.`
        };
    }
    const escapedExe = exe.replace(/'/g, "''");
    const escapedUrl = url.replace(/'/g, "''");
    console.log(chalk.cyan(`[Browser]: Launching URL "${url}" explicitly in "${exe}"...`));
    await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath '${escapedExe}' -ArgumentList '${escapedUrl}'"`, { windowsHide: true });
    return {
        launched: true,
        executable: exe,
        message: `Opened ${url} in ${browserName}, Sir.`
    };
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

        // Only open a browser tab when explicitly requested by the user/tool,
        // not during background multi-step agent searches.
        const wantsBrowser = args?.open_browser === true || /^(?:open|show|launch)\s+(?:google|in\s+browser)\b/i.test(rawQuery);
        if (wantsBrowser) {
            const googleSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(cleanQuery)}`;
            openInBrowser(googleSearchUrl).catch((err) => {
                console.log(chalk.yellow(`[Browser]: Could not open Google search in browser: ${err.message}`));
            });
        }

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

        const { results } = await searchWebMultiEngine(cleanQuery);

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

    const webmailAlias = resolveWebmailOrAliasUrl(raw);
    if (webmailAlias) return webmailAlias;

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
        const requestedBrowser = typeof args?.browser === 'string' ? args.browser.trim() : '';

        if (requestedBrowser && !/^(?:default|browser|web)$/i.test(requestedBrowser)) {
            const specific = await openUrlInSpecificBrowser(url, requestedBrowser);
            if (!specific.launched) {
                return specific.message;
            }
        } else {
            console.log(chalk.blue(`[Browser]: Opening "${url}" in default browser...`));
            await openInBrowser(url);
        }
        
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

async function extractScreenText(): Promise<{ text: string; lines: IOcrLine[]; screenshotPath: string; screenshotUrl: string }> {
    const screenshotFile = `screen_${Date.now()}.png`;
    const screenshotPath = path.join(publicDir, 'audio', screenshotFile);
    await screenshot({ filename: screenshotPath });
    
    if (!fs.existsSync(screenshotPath)) {
        throw new Error(`Screenshot was not created at ${screenshotPath}`);
    }
    
    const screenshotUrl = `/audio/${screenshotFile}`;
    let extractedText = '';
    let extractedLines: IOcrLine[] = [];

    // Run native Windows 11 WinRT OCR (returning both full text and clickable line bounding boxes)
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

    $lineObjs = @()
    foreach ($line in $result.Lines) {
        $words = $line.Words
        if ($words -and $words.Count -gt 0) {
            $minX = [double]::MaxValue
            $minY = [double]::MaxValue
            $maxX = 0.0
            $maxY = 0.0
            foreach ($w in $words) {
                $r = $w.BoundingRect
                if ($r.X -lt $minX) { $minX = $r.X }
                if ($r.Y -lt $minY) { $minY = $r.Y }
                if (($r.X + $r.Width) -gt $maxX) { $maxX = $r.X + $r.Width }
                if (($r.Y + $r.Height) -gt $maxY) { $maxY = $r.Y + $r.Height }
            }
            $lineObjs += [PSCustomObject]@{
                text = $line.Text
                x = [Math]::Round($minX)
                y = [Math]::Round($minY)
                width = [Math]::Round($maxX - $minX)
                height = [Math]::Round($maxY - $minY)
            }
        }
    }
    [PSCustomObject]@{
        text = $result.Text
        lines = $lineObjs
    } | ConvertTo-Json -Compress -Depth 4
} catch {
}
`;
        const tempPs = path.join(publicDir, 'audio', `ocr_${Date.now()}.ps1`);
        fs.writeFileSync(tempPs, psScript, 'utf8');
        try {
            const { stdout } = await execPromise(`powershell -NoProfile -ExecutionPolicy Bypass -File "${tempPs}"`, { maxBuffer: 10 * 1024 * 1024 });
            const trimmed = stdout.trim();
            const parsed = safeJsonParse(trimmed);
            if (parsed && typeof parsed.text === 'string') {
                extractedText = parsed.text.trim();
                extractedLines = Array.isArray(parsed.lines) ? parsed.lines : [];
            } else {
                extractedText = trimmed;
            }
            lastOcrLines = extractedLines;
            lastOcrTimestamp = Date.now();
            if (extractedText.length > 0) {
                console.log(chalk.green(`[OCR]: Extracted ${extractedText.length} characters (${extractedLines.length} lines) from active screen.`));
            }
        } finally {
            if (fs.existsSync(tempPs)) fs.unlinkSync(tempPs);
        }
    } catch (e: any) {
        console.log(chalk.yellow(`[OCR]: WinRT OCR extraction skipped (${e.message})`));
    }

    return { text: extractedText, lines: extractedLines, screenshotPath, screenshotUrl };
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
            } else {
                const pwPage = await getActivePlaywrightPageInfo();
                if (pwPage?.url) {
                    url = pwPage.url;
                    console.log(chalk.blue(`[Web]: Read active tab URL from Playwright browser: ${url}`));
                } else if (lastOpenedUrl) {
                    url = lastOpenedUrl;
                } else if (lastSearchResults.length > 0) {
                    url = lastSearchResults[0].url;
                }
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
        const keyLinks = extractKeyLinksFromHtml($, url, 10);
        if (keyLinks.length > 0) {
            lastPageLinks = { sourceUrl: url, links: keyLinks, timestamp: Date.now() };
        }
        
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

        const truncated = cleanedText.length > 3500 ? cleanedText.substring(0, 3500) + '\n\n[...Content truncated for length...]' : cleanedText;
        const linksSection = keyLinks.length > 0
            ? `\n\nKEY LINKS ON PAGE:\n` + keyLinks.map(l => `- ${l.text}: ${l.url}`).join('\n')
            : '';
        return `WEBPAGE TITLE: ${title}\nURL: ${url}\n\nCONTENT:\n${truncated}${linksSection}`;
    } catch (error: any) {
        console.log(chalk.red(`[Web]: Failed to read webpage: ${error.message}`));
        return `Failed to read webpage (${args?.url}): ${error.message}`;
    }
}

// --- AGENTIC ENGINEERING & SYSTEM TOOLS ---

function getConfiguredSpeechLengthScale(): number {
    const raw = Number(loadConfig().speech_length_scale);
    if (Number.isFinite(raw) && raw >= 0.5 && raw <= 1.8) return raw;
    return 0.90;
}

async function generateSpeech(text: string, outputFilePath: string): Promise<void> {
    return generatePiperSpeech(text, outputFilePath, {
        audioDir,
        getLengthScale: getConfiguredSpeechLengthScale,
        getConfiguredVoice: () => loadConfig().piper_voice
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

async function handleDeterministicMemoryCommand(userInput: string): Promise<string | null> {
    if (shouldShowSuggestedSongsRequest(userInput)) {
        const saved = loadUserProfile().suggested_songs || [];
        if (saved.length === 0) {
            return `You don't have any suggested songs saved yet, Sir. Say "save songs: <song 1>, <song 2>" or "I suggest <song>" to add some.`;
        }
        const list = saved.map((s, i) => `${i + 1}. ${s.artist ? `${s.title} by ${s.artist}` : s.title}`).join('\n');
        return `Your suggested songs (${saved.length}):\n${list}`;
    }

    if (shouldClearSuggestedSongsRequest(userInput)) {
        const profile = loadUserProfile();
        profile.suggested_songs = [];
        profile.updatedAt = new Date().toISOString();
        saveUserProfile(profile);
        return `Cleared your suggested songs list, Sir.`;
    }

    if (shouldSaveCurrentSongRequest(userInput)) {
        const current = await getCurrentlyPlayingTrack();
        if (current) {
            addSuggestedSongsToProfile([current]);
            const label = current.artist ? `${current.title} by ${current.artist}` : current.title;
            return `Saved "${label}" to your suggested songs, Sir.`;
        }
        if (lastSpotifyQuery && !/\brandom\b/i.test(lastSpotifyQuery)) {
            const resolved = await resolveTrackByQuery(lastSpotifyQuery);
            if (resolved) {
                addSuggestedSongsToProfile([{ title: resolved.title, artist: resolved.artist, uri: resolved.uri }]);
                return `Saved "${resolved.label}" to your suggested songs, Sir.`;
            }
        }
        return `I couldn't detect a specific song playing right now, Sir. Tell me the song name like "save songs: <song name>".`;
    }

    const inlineSongs = extractInlineSuggestedSongs(userInput);
    if (inlineSongs) {
        const toSave: Array<{ title: string; artist?: string | undefined; uri?: string | undefined }> = [];
        const labels: string[] = [];
        for (const q of inlineSongs) {
            const resolved = await resolveTrackByQuery(q);
            if (resolved) {
                toSave.push({ title: resolved.title, artist: resolved.artist, uri: resolved.uri });
                labels.push(resolved.label);
            } else {
                toSave.push({ title: q });
                labels.push(q);
            }
        }
        addSuggestedSongsToProfile(toSave);
        return `Saved ${labels.length} suggested song${labels.length > 1 ? 's' : ''}: ${labels.map(l => `"${l}"`).join(', ')}, Sir. Say "open spotify and play songs I suggested" anytime!`;
    }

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

        if (step.tool === 'run_command' || step.tool === 'system_control') stepRes = await executeRunCommand(WORKSPACE_ROOT, step.args, stageCommandConfirmation);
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

async function buildSystemPromptWithMemory(
    config: IConfig,
    currentInput?: string,
    activeGroups?: Set<string>,
    isRecoveryTurn = false
): Promise<string> {
    let base = getPrivateSystemPrompt(config.system_prompt) + getPersonaPromptAddon(config.persona);

    const groups = activeGroups ?? (currentInput ? computeActiveToolGroups(currentInput) : new Set<string>());
    const includeAll = !currentInput;
    const queryWords = (currentInput || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(w => w.length > 2);
    const hasActiveFocusedApp = Boolean(lastFocusedApp && (Date.now() - lastFocusedApp.timestamp < 5 * 60 * 1000));
    const needsOpenWindows = includeAll || groups.has('ui_automation') || hasActiveFocusedApp;
    const openWindows = needsOpenWindows ? await getOpenWindows() : [];

    // 1. User Profile
    const profile = loadUserProfile();
    if (profile.name || (profile.notes && profile.notes.length > 0) || (profile.favorite_playlists && profile.favorite_playlists.length > 0) || (profile.suggested_songs && profile.suggested_songs.length > 0)) {
        base += `\n\n### 👤 USER PROFILE & PREFERENCES:\n`;
        if (profile.name) base += `- Name: ${profile.name}\n`;
        if (profile.notes && profile.notes.length > 0) base += `- Notes: ${profile.notes.join('; ')}\n`;
        if (profile.favorite_playlists && profile.favorite_playlists.length > 0) {
            base += `- Favorite Saved Playlists: ` + profile.favorite_playlists.map(p => `"${p.name}" (${p.genre})`).join(', ') + `\n`;
        }
        if (profile.suggested_songs && profile.suggested_songs.length > 0) {
            base += `- User's Suggested Songs: ` + profile.suggested_songs.map(s => `"${s.artist ? `${s.title} by ${s.artist}` : s.title}"`).join(', ') + `\n`;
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

    const hasVisionContext = includeAll || isVisualQuery(currentInput || '') || (latestLiveFrame && (Date.now() - latestLiveFrame.timestamp < 15000));

    base += `\n\n### 💬 CONVERSATION & AUTONOMOUS AGENT INSTRUCTIONS:
- Maintain continuous context across the conversation history.
- Return only the user-facing answer after tools finish. Do not output raw thinking tags.
- For "open/launch/start app X", call 'manage_applications' with action="launch" directly (only search the web if it reports the app wasn't found).
- For web searches, call 'web_search' — unless ### RECENTLY OPENED APP applies and no other destination is named; for "open 1/2/3", call 'open_url'. For a specific URL, call 'read_web_page'.`;

    if (includeAll || groups.has('dev')) {
        base += `\n- 💻 CODING AGENT: Use 'git_status'/'git_diff' for repo checks, 'view_file', 'grep_search', 'list_dir', 'find_by_name' to inspect, 'write_to_file'/'replace_file_content' to edit, and 'run_command' to build/test. Self-heal failures step-by-step.`;
    }
    if (includeAll || groups.has('memory')) {
        base += `\n- 🧠 MEMORY & SKILLS: Use 'learn_skill', 'run_skill', 'learn_rule', 'remember_fact', 'recall_fact', 'forget_memory', and 'switch_persona'.`;
    }
    if (hasVisionContext) {
        base += `\n- 👁️ VISION: When a screen image is attached, answer directly from what you see — DO NOT call 'capture_screen' or 'read_web_page'. If no image is attached and the user asks about their screen, call 'capture_screen'.`;
    }
    if (includeAll || groups.has('ui_automation')) {
        base += `\n- 🖥️ DESKTOP UI:
  * For ANY "click X" request, call 'click_element' FIRST (one call handles window lookup, UI Automation, and OCR text fallback). Only fall back to 'inspect_ui_elements'/'ui_click'/'capture_screen' if it explicitly reports no match.
  * For "scroll down/up", call 'scroll' (pass x/y inside nested panels), then 'capture_screen' to confirm.
  * For switching/restoring already-open windows, call 'focus_window'; call 'focus_window' BEFORE 'send_hotkey'.
  * For multi-step click-type-decide chains, always click the search field again before 'ui_type', then call 'capture_screen' before deciding the next step.`;
    }
    if (includeAll || groups.has('email') || groups.has('browser')) {
        base += `\n- 📧 EMAIL & BROWSER:
  * For Gmail/Hotmail/Outlook IMAP/SMTP: use 'check_emails', 'triage_inbox', 'read_email', 'draft_email', 'reply_email', 'send_email', and 'manage_contacts'. Always draft/confirm before sending unless already approved.
  * For interactive webmail/website control: use 'browser_open', 'browser_read', 'browser_click', 'browser_type', 'browser_key', and 'browser_tabs' (list/switch/new/close).`;
    }
    if (includeAll || groups.has('models')) {
        base += `\n- 🧩 MODELS: Use 'list_models' to inspect LM Studio models, 'switch_model' to load/switch models, and 'switch_persona' to change tone.`;
    }
    if (includeAll || groups.has('productivity')) {
        base += `\n- ⏰ CALENDAR, TODOS & BRIEFING: Use 'calendar_add'/'calendar_today'/'calendar_upcoming'/'calendar_delete' for schedule, 'manage_todos' for tasks, 'focus_timer' for Pomodoro sessions, 'morning_briefing' and 'news_digest' for daily summaries, 'search_knowledge_base'/'manage_triggers' for notes/automations, 'set_reminder'/'list_reminders'/'cancel_reminder' for timers/daily schedules, and 'read_clipboard'/'write_clipboard'/'clipboard_history' for clipboard management.`;
    }
    if (includeAll || groups.has('system')) {
        base += `\n- 🖥️ SYSTEM, WORKSPACES & FILES: Use 'pc_health' for stats, 'power_control' for mute/lock/brightness/sleep/restart, 'app_volume' for per-app audio, 'kill_process' to stop apps, 'screenshot_to_clipboard', 'workspace_mode'/'run_routine' for presets or snapping windows left/right, 'manage_triggers'/'trigger_webhook' for smart home/automations, and 'search_user_files'/'read_user_file'/'search_knowledge_base' (PDF, DOCX, TXT, code) for local files.`;
    }
    if (includeAll || groups.has('media')) {
        base += `\n- ▶️ YOUTUBE: Use 'youtube_play' to search and play a video, 'youtube_control' for play/pause/skip_ad/mute/fullscreen/next, and 'youtube_summarize' to read video details and captions.`;
    }

    if (lastUploadedDocument && (Date.now() - lastUploadedDocument.uploadedAt < 30 * 60 * 1000)) {
        base += `\n\n### 📄 ATTACHED LOCAL DOCUMENT ("${lastUploadedDocument.name}"):\n${lastUploadedDocument.content.slice(0, 5000)}`;
    }

    if (lastSearchResults.length > 0) {
        const resultsList = lastSearchResults.map(r => `${r.index}. ${r.title} — ${r.url}`).join('\n');
        base += `\n\n### 🔍 LAST SEARCH RESULTS (for "open N" commands):\n${resultsList}`;
    }

    if (lastPageLinks && lastPageLinks.links.length > 0 && (Date.now() - lastPageLinks.timestamp < 5 * 60 * 1000)) {
        const linkList = lastPageLinks.links.map((l, i) => `${i + 1}. ${l.text} — ${l.url}`).join('\n');
        base += `\n\n### 🔗 LINKS FROM LAST READ WEBPAGE (${lastPageLinks.sourceUrl}):\n${linkList}`;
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
    if (includeAll || groups.has('ui_automation')) {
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
    }

    // Covers the turn-by-turn version of the click-type-decide workflow: "click the
    // google bookmark" (one turn) ... "click the search bar" (next turn) ... "cats"
    // (a bare follow-up with no command verb at all) — that last one has nothing
    // else to go on, so without this hint the model just chats back instead of typing.
    if (lastUIClickAttempt && (Date.now() - lastUIClickAttempt.timestamp < 2 * 60 * 1000)) {
        base += `\n\n### ⌨️ LAST CLICKED ELEMENT: "${lastUIClickAttempt.name}" at (${lastUIClickAttempt.x}, ${lastUIClickAttempt.y})\nIf the user's NEXT message is plain text with no separate command verb (e.g. just "cats", "lofi", "wikipedia.com" — not "open X", "play X", or a question), assume it's what they want typed into this element: call 'ui_type' with that exact text, then 'capture_screen' to confirm what happened. If their message clearly asks for something else instead, ignore this and handle that normally.`;
    }

    if (isRecoveryTurn) {
        const recent = recentToolHistory.filter(t => Date.now() - t.timestamp < 5 * 60 * 1000).slice(-3);
        const traceLines = recent.map((t, idx) => `${idx + 1}. ${t.toolName}(${JSON.stringify(t.args)}) -> ${t.outcome.slice(0, 180)}`).join('\n');
        base += `\n\n### 🛠️ SELF-CORRECTION & RECOVERY MODE:\nThe user reports your previous action failed, didn't work, or opened/did the wrong thing.\nRecent tool calls:\n${traceLines || '(none recorded)'}\nINSTRUCTIONS TO FIGURE IT OUT:\n- Diagnose what went wrong using inspection tools ('list_windows' to check open windows, 'capture_screen' to inspect the display, 'run_command' for PowerShell/CLI inspection or direct launch).\n- DO NOT repeat the exact same tool call and arguments that just failed.\n- Try an alternative approach or more explicit arguments (for example, pass 'browser' to 'open_url', use 'focus_window', or run a direct PowerShell command), then verify the outcome before replying.`;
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
        const res = await callLmStudioChat(config, {
            model: selectModelForTurn(config, { isSimpleChat: true }),
            max_tokens: 400,
            temperature: 0.4,
            stream: false,
            messages: [
                { role: 'system', content: 'Answer the user directly in ONE short plain sentence. Do not use tools. Do not reason step by step — just answer.' },
                ...historyMessages
            ]
        });
        return res.message.content.trim();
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

async function buildMorningBriefing(config: IConfig, location?: string): Promise<string> {
    const now = new Date();
    const dateLine = now.toLocaleString('en-US', {
        weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true
    });

    const weatherPromise = (async (): Promise<string> => {
        try {
            if (location && location.trim()) {
                const card = await fetchWeatherCard(location.trim());
                if (card) {
                    return `${card.location}: ${card.current.temperature}, ${card.current.condition}, humidity ${card.current.humidity}, wind ${card.current.wind}.`;
                }
            }
            const res = await axios.get('https://wttr.in/?format=%l:+%C,+%t,+%h+humidity,+wind+%w', { timeout: 4000 });
            if (typeof res.data === 'string' && res.data.trim()) {
                return res.data.trim();
            }
        } catch {}
        return 'Weather unavailable offline.';
    })();

    const calendarPromise = getTodaysCalendarSummary(config.calendar_ics_url, getGoogleCalendarConfig(config)).catch(() => 'Calendar unavailable.');
    const emailPromise = (async (): Promise<string> => {
        if (!config.email && (!config.emails || Object.keys(config.emails).length === 0)) {
            return 'No email account configured.';
        }
        try {
            return await Promise.race([
                runCheckEmails(config, { unread_only: true, limit: 5 }),
                new Promise<string>((resolve) => setTimeout(() => resolve('Email check timed out.'), 6000))
            ]);
        } catch {
            return 'Could not check emails.';
        }
    })();

    const [weatherText, calendarText, emailText, rssRes] = await Promise.all([
        weatherPromise,
        calendarPromise,
        emailPromise,
        Array.isArray(config.rss_feeds) && config.rss_feeds.length > 0
            ? fetchRssDigest(config.rss_feeds, 3).catch(() => null)
            : Promise.resolve(null)
    ]);
    const remindersText = listRemindersText();

    const sections = [
        `Good day, Sir. It is ${dateLine}.`,
        `Weather: ${weatherText}`,
        `Schedule: ${calendarText}`,
        `Reminders: ${remindersText}`,
        `Inbox: ${emailText}`
    ];
    if (rssRes && rssRes.items.length > 0) {
        sections.push(rssRes.text);
    }
    return sections.join('\n\n');
}

async function setSystemVolumeLevel(level: number): Promise<void> {
    const clamped = Math.max(0, Math.min(100, Math.round(level)));
    const script = `$obj = New-Object -ComObject WScript.Shell; for($i=0; $i -lt 50; $i++) { $obj.SendKeys([char]174) }; for($i=0; $i -lt ${Math.floor(clamped / 2)}; $i++) { $obj.SendKeys([char]175) }`;
    await execPromise(`powershell -Command "${script}"`);
}

async function executeWorkspaceMode(args: any): Promise<string> {
    const action = String(args?.action || 'activate').toLowerCase();
    const presets = loadWorkspacePresets();

    if (action === 'list') {
        const list = Object.values(presets);
        return `Workspace presets (${list.length}):\n` + list.map((p, i) =>
            `${i + 1}. ${p.name}${p.apps?.length ? ` [apps: ${p.apps.join(', ')}]` : ''}${p.spotifyQuery ? ` [music: "${p.spotifyQuery}"]` : ''}`
        ).join('\n');
    }
    if (action === 'snap') {
        const side = (String(args?.side || 'left').toLowerCase()) as 'left' | 'right' | 'maximize';
        return await snapWindowSide(String(args?.name || ''), side);
    }
    if (action === 'save') {
        return saveWorkspacePreset({
            name: String(args?.name || 'custom'),
            ...(Array.isArray(args?.apps) ? { apps: args.apps.map(String) } : {}),
            ...(typeof args?.spotify_query === 'string' ? { spotifyQuery: args.spotify_query } : {}),
            ...(typeof args?.volume === 'number' ? { volume: args.volume } : {})
        });
    }

    const rawName = String(args?.name || '').trim().toLowerCase();
    const key = Object.keys(presets).find(k => rawName === k || rawName.includes(k) || k.includes(rawName));
    if (!key) {
        return `No workspace mode named "${args?.name || ''}". Available: ${Object.keys(presets).join(', ')}.`;
    }
    const preset = presets[key];
    const logLines: string[] = [];

    if (preset.apps && preset.apps.length > 0) {
        for (const appName of preset.apps) {
            try {
                logLines.push(await executeManageApplications({ action: 'launch', app_name: appName }));
            } catch {}
        }
    }
    if (preset.snapLeft || preset.snapRight) {
        await new Promise(r => setTimeout(r, 900));
        if (preset.snapLeft) logLines.push(await snapWindowSide(preset.snapLeft, 'left'));
        if (preset.snapRight) logLines.push(await snapWindowSide(preset.snapRight, 'right'));
    }
    if (typeof preset.volume === 'number') {
        await setSystemVolumeLevel(preset.volume);
        logLines.push(`Volume set to ${preset.volume}%.`);
    }
    if (preset.spotifyQuery) {
        logLines.push(await executeSpotifyPlay({ query: preset.spotifyQuery, open_app: true }));
    }
    return `Activated "${preset.name}" workspace mode, Sir.\n${logLines.join('\n')}`;
}

async function executeRunRoutine(args: any, config: IConfig): Promise<string> {
    const action = String(args?.action || 'run').toLowerCase();
    if (action === 'list') return listRoutinesText();
    if (action === 'save') {
        const steps = Array.isArray(args?.steps) ? args.steps : [];
        return saveRoutinePreset({
            name: String(args?.name || 'custom_routine'),
            ...(typeof args?.description === 'string' ? { description: args.description } : {}),
            steps
        });
    }

    const routines = loadRoutines();
    const rawName = String(args?.name || '').trim().toLowerCase().replace(/\s+/g, '_');
    const key = Object.keys(routines).find(k => k === rawName || rawName.includes(k) || k.includes(rawName));
    if (!key) {
        return `No routine named "${args?.name || ''}". Available routines: ${Object.keys(routines).join(', ')}.`;
    }

    const routine = routines[key];
    const logs: string[] = [];
    for (const step of routine.steps) {
        try {
            if (step.type === 'workspace') {
                logs.push(await executeWorkspaceMode({ action: 'activate', name: String(step.value || 'coding') }));
            } else if (step.type === 'spotify_play') {
                logs.push(await executeSpotifyPlay({ query: String(step.value || 'focus'), open_app: true }));
            } else if (step.type === 'spotify_pause') {
                logs.push(await executeSpotifyControl({ action: 'pause' }));
            } else if (step.type === 'volume') {
                const lvl = Number(step.value ?? 35);
                await setSystemVolumeLevel(lvl);
                logs.push(`Volume set to ${lvl}%.`);
            } else if (step.type === 'brightness') {
                const lvl = Number(step.value ?? 50);
                logs.push(await executePowerControl('set_brightness', lvl));
            } else if (step.type === 'briefing') {
                logs.push(await buildMorningBriefing(config));
            } else if (step.type === 'focus') {
                const mins = Number(step.value ?? 25);
                const started = startFocusSession(mins, routine.name);
                emitProgressEvent({ type: 'focus_update', focus: getFocusStatus() });
                logs.push(started.reply);
            } else if (step.type === 'webhook') {
                logs.push(await triggerWebhookOrSmartHome(String(step.value || ''), {
                    url: config.home_assistant_url,
                    token: config.home_assistant_token
                }));
            } else if (step.type === 'lock') {
                logs.push(await executePowerControl('lock'));
            }
        } catch (e: any) {
            logs.push(`Step ${step.type} skipped: ${e.message}`);
        }
    }
    return `Completed routine "${routine.name}", Sir.\n\n${logs.join('\n\n')}`;
}

async function executeSingleToolCall(
    toolName: string,
    toolArgs: any,
    userInput: string,
    config: IConfig
): Promise<{ result: string; screenshotUrl?: string | undefined; screenshotPath?: string | undefined; weatherCard?: IWeatherCard | undefined; cards?: IRichCards | undefined }> {
    let result = "";
    let turnScreenshotUrl: string | undefined;
    let turnScreenshotPath: string | undefined;
    let weatherCard: IWeatherCard | undefined;
    let cards: IRichCards | undefined;

    if (toolName === 'check_emails') result = await executeCheckEmails(toolArgs);
    else if (toolName === 'read_email') {
        result = await executeReadEmail(toolArgs);
        const lastRead = getLastReadEmail();
        if (lastRead) {
            const suggestedEvent = extractEmailEventSuggestion(lastRead.subject, lastRead.text);
            if (suggestedEvent) {
                cards = {
                    ...(cards || {}),
                    emailEvent: { ...suggestedEvent, account: lastRead.account }
                };
            }
        }
    }
    else if (toolName === 'triage_inbox') result = await runTriageInbox(config, toolArgs);
    else if (toolName === 'draft_email') result = await executeDraftEmail(toolArgs);
    else if (toolName === 'reply_email') result = await executeReplyEmail(toolArgs);
    else if (toolName === 'send_email') result = await executeSendEmail(toolArgs);
    else if (toolName === 'manage_contacts') result = executeManageContacts(toolArgs);
    else if (toolName === 'browser_open') result = await browserOpen(String(toolArgs.target || toolArgs.url || ''));
    else if (toolName === 'browser_read') result = await browserReadPage();
    else if (toolName === 'browser_click') result = await browserClick(String(toolArgs.target || ''));
    else if (toolName === 'browser_type') result = await browserType(typeof toolArgs.target === 'string' ? toolArgs.target : undefined, String(toolArgs.text || ''), Boolean(toolArgs.press_enter));
    else if (toolName === 'browser_key') result = await browserPressKey(String(toolArgs.key || 'Enter'));
    else if (toolName === 'browser_tabs') result = await browserTabs((toolArgs.action || 'list') as 'list' | 'switch' | 'new' | 'close', typeof toolArgs.target === 'string' ? toolArgs.target : undefined);
    else if (toolName === 'list_models') {
        const listed = await listLmStudioModels(config);
        if (listed.error) result = `Could not list LM Studio models (${listed.baseUrl}): ${listed.error}`;
        else if (listed.models.length === 0) result = `No models reported at ${listed.baseUrl}. Make sure a model is loaded in LM Studio.`;
        else result = `Available LM Studio models:\n` + listed.models.map(m => `${m === listed.current ? '* ' : '- '}${m}`).join('\n') + `\n\nActive model: ${listed.current}`;
    }
    else if (toolName === 'switch_model') {
        result = await switchLmStudioModel(config, String(toolArgs.model || ''), (newModel) => {
            const latestCfg = loadConfig();
            latestCfg.model = newModel;
            saveConfig(latestCfg);
        });
    }
    else if (toolName === 'manage_applications') result = await executeManageApplications(toolArgs);
    else if (toolName === 'spotify_play') {
        if (/\bopen\s+spotify\b/i.test(userInput) && toolArgs.open_app === undefined) {
            toolArgs.open_app = true;
        }
        result = await executeSpotifyPlay(toolArgs);
        const nowPlaying = await getCurrentlyPlayingTrack().catch(() => null);
        cards = {
            ...(cards || {}),
            spotify: {
                title: nowPlaying?.title || lastPlayedPlaylist?.firstTrackTitle || lastPlayedPlaylist?.name || lastSpotifyQuery || String(toolArgs.query || 'Spotify'),
                ...(nowPlaying?.artist ? { artist: nowPlaying.artist } : {}),
                actionLabel: 'Playing'
            }
        };
    }
    else if (toolName === 'spotify_control') {
        result = await executeSpotifyControl(toolArgs);
        const nowPlaying = await getCurrentlyPlayingTrack().catch(() => null);
        cards = {
            ...(cards || {}),
            spotify: {
                title: nowPlaying?.title || lastPlayedPlaylist?.firstTrackTitle || lastSpotifyQuery || 'Spotify',
                ...(nowPlaying?.artist ? { artist: nowPlaying.artist } : {}),
                actionLabel: String(toolArgs.action || 'Updated')
            }
        };
    }
    else if (toolName === 'list_spotify_playlists') {
        const lib = await fetchUserSpotifyPlaylists(() => getSpotifyUserAccessToken(), Boolean(toolArgs.refresh));
        if (lib.needsScopeRelogin) {
            result = `I need playlist-read access on your Spotify account first, Sir. Say "connect spotify" or open http://127.0.0.1:${PORT}/spotify/login in your browser once.`;
        } else if (lib.items.length === 0) {
            result = lib.error ? `Couldn't fetch Spotify playlists: ${lib.error}` : `No playlists found in your Spotify library, Sir.`;
        } else {
            result = `Your Spotify playlists (${lib.items.length}):\n` + lib.items.slice(0, 20).map((p, i) => `${i + 1}. ${p.name}`).join('\n');
        }
    }
    else if (toolName === 'remember_fact') result = await executeRememberFact(toolArgs, getMemoryStoreState());
    else if (toolName === 'recall_fact') result = await executeRecallFact(toolArgs, actionMemories);
    else if (toolName === 'web_search') {
        const searchResult = await executeWebSearch(toolArgs);
        result = searchResult.text;
        weatherCard = searchResult.weatherCard;
    }
    else if (toolName === 'read_web_page') {
        result = await executeReadWebPage(toolArgs);
    }
    else if (toolName === 'open_url') {
        result = await executeOpenUrl(toolArgs);
    }
    else if (toolName === 'view_file' || toolName === 'read_file') {
        result = await executeViewFile(WORKSPACE_ROOT, toolArgs);
    }
    else if (toolName === 'write_to_file' || toolName === 'write_file' || toolName === 'create_file') {
        result = await executeWriteToFile(WORKSPACE_ROOT, toolArgs);
    }
    else if (toolName === 'replace_file_content' || toolName === 'edit_file') {
        result = await executeReplaceFileContent(WORKSPACE_ROOT, toolArgs);
    }
    else if (toolName === 'run_command' || toolName === 'system_control') {
        result = await executeRunCommand(WORKSPACE_ROOT, toolArgs, stageCommandConfirmation);
    }
    else if (toolName === 'grep_search') {
        result = await executeGrepSearch(WORKSPACE_ROOT, toolArgs);
    }
    else if (toolName === 'find_by_name') {
        result = await executeFindByName(WORKSPACE_ROOT, toolArgs);
    }
    else if (toolName === 'learn_skill') {
        result = await executeLearnSkill(toolArgs);
    }
    else if (toolName === 'run_skill') {
        result = await executeRunSkill(toolArgs);
    }
    else if (toolName === 'learn_rule') {
        result = await executeLearnRule(toolArgs);
    }
    else if (toolName === 'forget_memory') {
        result = await executeForgetMemory(toolArgs, getMemoryStoreState());
    }
    else if (toolName === 'list_dir' || toolName === 'list_files') {
        result = await executeListDir(WORKSPACE_ROOT, toolArgs);
    }
    else if (toolName === 'capture_screen') {
        const ocr = await extractScreenText();
        turnScreenshotUrl = ocr.screenshotUrl;
        turnScreenshotPath = ocr.screenshotPath;
        if (ocr.text) {
            const clickableLines = ocr.lines
                .slice(0, 35)
                .map((l, i) => `[${i + 1}] "${l.text}" at (${Math.round(l.x + l.width / 2)}, ${Math.round(l.y + l.height / 2)})`)
                .join('\n');
            result = `SCREEN CONTENT (Visible on user's display):\n\n${ocr.text.substring(0, 3000)}` +
                (clickableLines ? `\n\nCLICKABLE OCR TEXT TARGETS:\n${clickableLines}` : '');
        } else {
            result = `Screenshot captured. Saved to: ${ocr.screenshotPath}. URL: ${ocr.screenshotUrl}`;
        }
    } else if (toolName === 'recall_recent_input') {
        result = isInputRecordingActive()
            ? summarizeRecentInput()
            : 'Input recording is currently OFF (the user hasn\'t enabled the RECORD toggle in the UI), so I have no observed clicks/keystrokes to report.';
    } else if (toolName === 'list_windows') {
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
    } else if (toolName === 'inspect_ui_elements') {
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
    } else if (toolName === 'ui_click') {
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
            // If a windowTitle hint was given but matched no real open window, the hint
            // itself is unverified (often a generic guess like "firefox" rather than an
            // actual title) - saving it anyway lets it substring-match EVERY window of
            // that app forever (any real Firefox title contains "firefox"). That's
            // exactly how a stale "address bar" position got saved with windowTitle
            // "firefox" and was later replayed against a totally different Firefox
            // window/tab, landing on whatever happened to be there instead (observed:
            // a GitHub tab). Skip persisting rather than save a scope we can't verify.
            if (windowTitleArg && !anchorWindow) {
                console.log(chalk.yellow(`[UI Click]: Not persisting "${elementName}" — windowTitle hint "${windowTitleArg}" didn't match any open window.`));
            } else {
                saveUIElement(elementName, toolArgs.x, toolArgs.y, undefined, anchorWindow?.title, anchorWindow?.x ?? undefined, anchorWindow?.y ?? undefined);
                if (isCorrectingThisElement) {
                    console.log(chalk.yellow(`[UI Click]: Overwriting stale remembered position for "${elementName}" (was ${known!.x},${known!.y}) with correction (${toolArgs.x},${toolArgs.y})`));
                } else if (isWindowMismatch) {
                    console.log(chalk.yellow(`[UI Click]: Remembered position for "${elementName}" belonged to a different window ("${staleWindowTitle}") — learning a fresh one for "${windowTitleArg}".`));
                }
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
    } else if (toolName === 'click_element') {
        result = await executeClickElement(toolArgs, userInput);
    } else if (toolName === 'ui_type') {
        const clearAndType = `^a{DEL}${toolArgs.text.replace(/'/g, "''")}{ENTER}`;
        await execPromise(`powershell -Command "$obj = New-Object -ComObject WScript.Shell; $obj.SendKeys('${clearAndType}')"`);
        result = `Typed: ${toolArgs.text}`;
    } else if (toolName === 'focus_window') {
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
    } else if (toolName === 'send_hotkey') {
        const sendKeysCombo = toSendKeysCombo(String(toolArgs.keys || ''));
        if (!sendKeysCombo) {
            result = `"${toolArgs.keys}" isn't a recognized key combo.`;
        } else {
            await execPromise(`powershell -Command "$obj = New-Object -ComObject WScript.Shell; $obj.SendKeys('${sendKeysCombo.replace(/'/g, "''")}')"`);
            result = `Sent ${toolArgs.keys} to the focused window.`;
        }
    } else if (toolName === 'scroll') {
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
    } else if (toolName === 'set_volume') {
        await setSystemVolumeLevel(Number(toolArgs.level || 50));
        result = `Volume set to ${toolArgs.level}%`;
    } else if (toolName === 'get_system_info') {
        if (toolArgs.type === 'time' || toolArgs.location) {
            result = getWorldTime(toolArgs.location || userInput);
        } else if (toolArgs.type === 'date') {
            result = `Today's date is ${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}, Sir.`;
        } else {
            result = "All systems operational.";
        }
    } else if (toolName === 'set_reminder') {
        const msg = String(toolArgs.message || '').trim();
        const delaySec = typeof toolArgs.delay_seconds === 'number' ? toolArgs.delay_seconds : parseDelaySeconds(userInput) ?? undefined;
        const dailyTime = typeof toolArgs.daily_time === 'string' ? toolArgs.daily_time : undefined;
        const skillName = typeof toolArgs.skill_name === 'string' ? toolArgs.skill_name : undefined;
        result = createReminder({ message: msg, delaySeconds: delaySec, dailyTime, skillName }).reply;
    } else if (toolName === 'list_reminders') {
        result = listRemindersText();
    } else if (toolName === 'cancel_reminder') {
        result = cancelReminder(String(toolArgs.target || ''));
    } else if (toolName === 'read_clipboard') {
        result = await readClipboardText();
    } else if (toolName === 'write_clipboard') {
        result = await writeClipboardText(String(toolArgs.text || ''));
    } else if (toolName === 'calendar_add') {
        const added = await addCalendarEventWithSync(
            String(toolArgs.title || 'Event'),
            String(toolArgs.when || ''),
            typeof toolArgs.notes === 'string' ? toolArgs.notes : undefined,
            getGoogleCalendarConfig(config)
        );
        result = added.reply;
    } else if (toolName === 'calendar_today') {
        result = await getTodaysCalendarSummary(config.calendar_ics_url, getGoogleCalendarConfig(config));
    } else if (toolName === 'calendar_upcoming') {
        result = await getUpcomingCalendarSummary(typeof toolArgs.days === 'number' ? toolArgs.days : 7, config.calendar_ics_url, getGoogleCalendarConfig(config));
    } else if (toolName === 'calendar_delete') {
        result = await deleteCalendarEventWithSync(String(toolArgs.target || ''), getGoogleCalendarConfig(config));
    } else if (toolName === 'manage_todos') {
        const action = String(toolArgs.action || 'list').toLowerCase();
        if (action === 'add') result = addTodo(String(toolArgs.content || '')).reply;
        else if (action === 'complete') result = toggleTodo(String(toolArgs.target || ''), 'completed');
        else if (action === 'toggle') result = toggleTodo(String(toolArgs.target || ''));
        else if (action === 'delete') result = deleteTodo(String(toolArgs.target || ''));
        else result = listTodosText();
    } else if (toolName === 'focus_timer') {
        const action = String(toolArgs.action || 'status').toLowerCase();
        if (action === 'start') {
            const started = startFocusSession(typeof toolArgs.minutes === 'number' ? toolArgs.minutes : 25, typeof toolArgs.task === 'string' ? toolArgs.task : 'Deep work');
            emitProgressEvent({ type: 'focus_update', focus: getFocusStatus() });
            result = started.reply;
        } else if (action === 'stop') {
            result = stopFocusSession();
            emitProgressEvent({ type: 'focus_update', focus: getFocusStatus() });
        } else {
            result = getFocusStatus().text;
        }
    } else if (toolName === 'morning_briefing') {
        result = await buildMorningBriefing(config, typeof toolArgs.location === 'string' ? toolArgs.location : undefined);
    } else if (toolName === 'pc_health') {
        const health = await getPcHealthStats();
        result = health.text;
        if (health.stats) {
            cards = { ...(cards || {}), pcHealth: health.stats };
        }
    } else if (toolName === 'power_control') {
        const action = String(toolArgs.action || '').trim().toLowerCase() as PowerAction;
        if (isPowerActionDestructive(action)) {
            pendingConfirmation = {
                kind: 'power',
                summary: `Put PC to ${action}`,
                powerAction: action,
                createdAt: Date.now()
            };
            result = `Please confirm, Sir: are you sure you want me to ${action} this PC? Say "yes" or "confirm" to proceed, or "cancel" to abort.`;
        } else {
            const val = typeof toolArgs.value === 'number' ? toolArgs.value : undefined;
            result = await executePowerControl(action, val);
        }
    } else if (toolName === 'screenshot_to_clipboard') {
        const ocr = await extractScreenText();
        turnScreenshotUrl = ocr.screenshotUrl;
        turnScreenshotPath = ocr.screenshotPath;
        result = await copyImageToClipboard(ocr.screenshotPath);
    } else if (toolName === 'search_user_files') {
        const q = String(toolArgs.query || '');
        const found = searchUserFiles(
            q,
            typeof toolArgs.folder === 'string' ? toolArgs.folder : undefined
        );
        result = found.text;
        if (found.matches.length > 0) {
            cards = { ...(cards || {}), fileSearch: { query: q, matches: found.matches.slice(0, 10) } };
        }
    } else if (toolName === 'read_user_file') {
        result = await readUserDocument(String(toolArgs.path || ''));
    } else if (toolName === 'youtube_play') {
        result = await youtubePlay(String(toolArgs.query || ''));
    } else if (toolName === 'youtube_control') {
        const action = String(toolArgs.action || 'play_pause') as 'play_pause' | 'skip_ad' | 'mute' | 'fullscreen' | 'next';
        result = await youtubeControl(action);
    } else if (toolName === 'youtube_summarize') {
        result = await youtubeSummarize();
    } else if (toolName === 'clipboard_history') {
        const action = String(toolArgs.action || 'list').toLowerCase();
        result = action === 'restore'
            ? await restoreClipboardHistoryItem(Number(toolArgs.index || 1))
            : getClipboardHistoryText();
    } else if (toolName === 'workspace_mode') {
        result = await executeWorkspaceMode(toolArgs);
    } else if (toolName === 'run_routine') {
        result = await executeRunRoutine(toolArgs, config);
    } else if (toolName === 'search_knowledge_base') {
        const action = String(toolArgs.action || 'search').toLowerCase();
        const lmBase = getLmStudioBaseUrl(config);
        if (action === 'add_folder') {
            result = addKbFolder(String(toolArgs.folder || ''));
        } else if (action === 'list_folders') {
            result = `Indexed knowledge base folders:\n` + loadKbFolders().map((f, i) => `${i + 1}. ${f}`).join('\n');
        } else if (action === 'index') {
            const stats = await indexKnowledgeFolders(undefined, true, lmBase);
            result = `Indexed ${stats.indexedFiles} file(s) (${stats.totalChunks} total chunks) across ${stats.folders.length} folder(s), Sir.`;
        } else {
            const kb = await searchKnowledgeBase(String(toolArgs.query || ''), 5, undefined, lmBase);
            result = kb.text;
        }
    } else if (toolName === 'news_digest') {
        const rss = await fetchRssDigest(config.rss_feeds || []);
        result = rss.text;
    } else if (toolName === 'switch_persona') {
        const pid = resolvePersonaId(String(toolArgs.persona || ''));
        if (!pid) {
            result = `Unknown persona "${toolArgs.persona}". Available: ${listPersonas().map(p => p.id).join(', ')}.`;
        } else {
            const latestCfg = loadConfig();
            latestCfg.persona = pid;
            saveConfig(latestCfg);
            result = `Switched active persona to "${pid}", Sir.`;
        }
    } else if (toolName === 'app_volume') {
        result = await setAppVolumeOrMute(String(toolArgs.app || ''), {
            level: typeof toolArgs.level === 'number' ? toolArgs.level : undefined,
            mute: typeof toolArgs.mute === 'boolean' ? toolArgs.mute : undefined
        });
    } else if (toolName === 'kill_process') {
        const target = String(toolArgs.target || '').trim();
        if (!target) {
            result = 'Please tell me which process name or PID to close, Sir.';
        } else {
            pendingConfirmation = {
                kind: 'process',
                summary: `Terminate process "${target}"`,
                processTarget: target,
                createdAt: Date.now()
            };
            result = `Please confirm, Sir: are you sure you want me to terminate "${target}"? Say "yes" or "confirm" to proceed, or "cancel" to abort.`;
        }
    } else if (toolName === 'manage_triggers') {
        const action = String(toolArgs.action || 'list').toLowerCase();
        if (action === 'add') {
            const created = saveTriggerRule({
                name: String(toolArgs.name || ''),
                type: (toolArgs.type || 'schedule') as any,
                routineName: String(toolArgs.routine_name || 'morning_start'),
                ...(typeof toolArgs.time === 'string' ? { time: toolArgs.time } : {}),
                ...(typeof toolArgs.threshold === 'number' ? { threshold: toolArgs.threshold } : {}),
                ...(typeof toolArgs.app_process === 'string' ? { appProcess: toolArgs.app_process } : {})
            });
            result = created.reply;
        } else if (action === 'delete') {
            result = deleteTriggerRule(String(toolArgs.target || ''));
        } else {
            result = listTriggersText();
        }
    } else if (toolName === 'git_status') {
        const gs = await getGitStatusSummary(WORKSPACE_ROOT);
        result = gs.summaryText;
        if (gs.isRepo) {
            cards = { ...(cards || {}), gitStatus: gs };
        }
    } else if (toolName === 'git_diff') {
        result = await getGitDiffText(WORKSPACE_ROOT, typeof toolArgs.file === 'string' ? toolArgs.file : undefined);
    } else if (toolName === 'trigger_webhook') {
        const action = String(toolArgs.action || 'trigger').toLowerCase();
        if (action === 'list') {
            result = listWebhooksText();
        } else if (action === 'save') {
            result = saveWebhookAction({
                name: String(toolArgs.name || ''),
                url: String(toolArgs.url || ''),
                method: toolArgs.method === 'GET' ? 'GET' : 'POST'
            });
        } else {
            result = await triggerWebhookOrSmartHome(String(toolArgs.name || ''), {
                url: config.home_assistant_url,
                token: config.home_assistant_token
            });
        }
    } else {
        result = `Unknown tool: ${toolName}`;
    }

    if (pendingConfirmation?.kind === 'email' && pendingConfirmation.draft) {
        cards = {
            ...(cards || {}),
            emailDraft: {
                to: pendingConfirmation.draft.to,
                subject: pendingConfirmation.draft.subject,
                body: pendingConfirmation.draft.body,
                ...(pendingConfirmation.draft.account ? { account: pendingConfirmation.draft.account } : {})
            }
        };
    }

    return { result, screenshotUrl: turnScreenshotUrl, screenshotPath: turnScreenshotPath, weatherCard, cards };
}

function parseToolArgsSafe(rawArguments: any): any {
    const rawStr = typeof rawArguments === 'string' ? rawArguments : JSON.stringify(rawArguments || {});
    try {
        return sanitizeToolArgs(safeJsonParse(rawStr));
    } catch {
        const queryMatch = rawStr.match(/"query":\s*"(.*?)"/);
        const urlMatch = rawStr.match(/"url":\s*"(.*?)"/);
        if (queryMatch) return { query: queryMatch[1] };
        if (urlMatch) return { url: urlMatch[1] };
        throw new Error('Invalid tool arguments format from LLM');
    }
}

function createSentenceTtsStreamer(enabled: boolean) {
    let buffer = '';
    let seq = 0;
    let queuedCount = 0;
    let emittedCount = 0;
    let aborted = false;
    let chain: Promise<void> = Promise.resolve();

    const stripClosedTags = (txt: string) =>
        txt
            .replace(/<THINKING>[\s\S]*?<\/THINKING>/gi, '')
            .replace(/<TOOL_CALL>[\s\S]*?<\/TOOL_CALL>/gi, '');

    const hasUnclosedTag = (txt: string) =>
        /(?:<THINKING>|<TOOL_CALL>)(?![\s\S]*(?:<\/THINKING>|<\/TOOL_CALL>))/i.test(txt);

    const enqueue = (sentenceText: string) => {
        if (aborted) return;
        const clean = removePrivateThought(sentenceText).trim();
        if (!clean || !/[a-zA-Z0-9]/.test(clean)) return;
        queuedCount++;
        const file = `tts_chunk_${Date.now()}_${seq++}.wav`;
        const outPath = path.join(audioDir, file);
        chain = chain
            .then(() => {
                if (aborted) return;
                return generateSpeech(clean, outPath);
            })
            .then(() => {
                if (aborted) return;
                emittedCount++;
                emitProgressEvent({ type: 'audio_chunk', url: `/audio/${file}`, text: clean });
            })
            .catch(() => {});
    };

    return {
        push(delta: string) {
            if (!enabled || aborted || !delta) return;
            buffer = stripClosedTags(buffer + delta);
            if (hasUnclosedTag(buffer)) return;

            // For the very first chunk, also break on early clause boundaries (, ; : —)
            // once >= 22 chars so voice synthesis starts right away instead of waiting
            // for an entire long sentence to finish streaming.
            if (queuedCount === 0) {
                const clauseMatch = buffer.match(/^([\s\S]{22,}?(?:[.!?;:—]|,(?=\s)))(?:\s+|$)/);
                if (clauseMatch) {
                    buffer = buffer.slice(clauseMatch[0].length);
                    enqueue(clauseMatch[1]);
                }
            }

            let match: RegExpMatchArray | null;
            while ((match = buffer.match(/^([\s\S]*?(?:[.!?](?:\s+|$)|\n+))/)) !== null) {
                const candidate = match[1];
                if (candidate.trim().length < 8) break;
                buffer = buffer.slice(match[0].length);
                enqueue(candidate);
            }
        },
        abort() {
            aborted = true;
            buffer = '';
        },
        async flush(): Promise<boolean> {
            if (!enabled || aborted) return false;
            const tail = stripClosedTags(buffer).trim();
            buffer = '';
            if (tail && queuedCount > 0) {
                enqueue(tail);
            }
            if (queuedCount === 0) return false;
            await chain;
            return emittedCount > 0;
        }
    };
}

async function handleToolCalls(
    message: any,
    userInput: string,
    config: IConfig,
    depth = 0,
    priorChainMessages: any[] = [],
    activeGroups?: Set<string>,
    signal?: AbortSignal | undefined,
    priorToolSignatures: Set<string> = new Set(),
    isRecoveryTurn = false
): Promise<{text: string, streamedAudio?: boolean, screenshotUrl?: string | undefined, screenshotPath?: string | undefined, weatherCard?: IWeatherCard | undefined, cards?: IRichCards | undefined}> {
    const rawToolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const normalizedToolCalls = rawToolCalls
        .map((tc: any, idx: number) => {
            const functionName = tc?.function?.name;
            const functionArgs = tc?.function?.arguments;
            if (!functionName) return null;
            return {
                id: tc?.id || `tool-${Date.now()}-${idx}`,
                type: 'function',
                function: {
                    name: functionName,
                    arguments: typeof functionArgs === 'string' ? functionArgs : JSON.stringify(functionArgs || {})
                }
            };
        })
        .filter(Boolean) as Array<{ id: string; type: string; function: { name: string; arguments: string } }>;

    if (normalizedToolCalls.length === 0) {
        return { text: 'Operational, Sir.' };
    }

    const instantReturnTools = new Set([
        'spotify_play', 'spotify_control', 'list_spotify_playlists', 'manage_applications',
        'set_volume', 'app_volume', 'remember_fact', 'recall_fact', 'open_url', 'run_skill',
        'learn_skill', 'learn_rule', 'forget_memory', 'get_system_info',
        'draft_email', 'reply_email', 'triage_inbox', 'manage_contacts', 'list_models', 'switch_model', 'switch_persona',
        'set_reminder', 'list_reminders', 'cancel_reminder', 'write_clipboard', 'clipboard_history',
        'calendar_add', 'calendar_today', 'calendar_upcoming', 'calendar_delete', 'manage_todos', 'focus_timer',
        'power_control', 'kill_process', 'screenshot_to_clipboard',
        'youtube_play', 'youtube_control', 'workspace_mode', 'run_routine', 'manage_triggers', 'trigger_webhook',
        'git_status', 'browser_tabs', 'news_digest'
    ]);

    const toolResultMessages: any[] = [];
    const executedOutputs: Array<{ name: string; result: string }> = [];
    let turnScreenshotUrl: string | undefined;
    let turnScreenshotPath: string | undefined;
    let weatherCard: IWeatherCard | undefined;
    let cards: IRichCards | undefined;

    for (const tc of normalizedToolCalls) {
        if (signal?.aborted) {
            const abortErr = new Error('Request aborted');
            abortErr.name = 'AbortError';
            throw abortErr;
        }
        const toolName = tc.function.name;
        const toolArgs = parseToolArgsSafe(tc.function.arguments);
        const toolSig = `${toolName}:${JSON.stringify(toolArgs).toLowerCase().trim()}`;
        if (priorToolSignatures.has(toolSig) && (isRecoveryTurn || ['web_search', 'read_web_page'].includes(toolName))) {
            console.log(chalk.yellow(`[Tool - Step ${depth + 1}]: Skipping repeated ${toolName} call.`));
            const dupMsg = isRecoveryTurn
                ? `Blocked repeating ${toolName}(${JSON.stringify(toolArgs)}) because the user just reported that attempt failed or did the wrong thing. Use diagnostic tools ('list_windows', 'capture_screen', 'run_command') or choose a different tool/argument.`
                : `You already executed ${toolName} with those exact arguments in this turn. Summarize the facts already gathered or try a different query/URL instead of repeating it.`;
            executedOutputs.push({ name: toolName, result: dupMsg });
            toolResultMessages.push({ role: 'tool', tool_call_id: tc.id, content: dupMsg });
            continue;
        }
        priorToolSignatures.add(toolSig);
        console.log(chalk.yellow(`[Tool - Step ${depth + 1}]: Executing ${toolName}`));
        emitProgressEvent({ type: 'tool', tool: toolName, step: depth + 1, text: `Step ${depth + 1}: Running ${toolName}...` });

        const toolExecStartedAt = Date.now();
        const out = await executeSingleToolCall(toolName, toolArgs, userInput, config);
        const toolDurationMs = Date.now() - toolExecStartedAt;
        const toolOk = isToolResultSuccessful(out.result);
        recentToolHistory.push({
            toolName,
            args: toolArgs,
            argsKey: toolSig,
            outcome: out.result,
            timestamp: Date.now()
        });
        if (recentToolHistory.length > MAX_RECENT_TOOL_HISTORY) {
            recentToolHistory = recentToolHistory.slice(-MAX_RECENT_TOOL_HISTORY);
        }
        recordAuditEntry({
            toolName,
            args: toolArgs,
            outcomePreview: out.result,
            durationMs: toolDurationMs,
            success: toolOk,
            replayInput: userInput
        });
        if (out.screenshotUrl) turnScreenshotUrl = out.screenshotUrl;
        if (out.screenshotPath) turnScreenshotPath = out.screenshotPath;
        if (out.weatherCard) weatherCard = out.weatherCard;
        if (out.cards) cards = { ...(cards || {}), ...out.cards };

        if (toolOk) {
            lastSuccessfulAction = {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                capturedFromInput: userInput,
                toolName,
                args: toolArgs,
                outcome: out.result,
                timestamp: new Date().toISOString()
            };
        }

        console.log(chalk.blue(`[Tool Result - Step ${depth + 1}]: ${toolName} (${Date.now() - toolExecStartedAt}ms, ${out.result.length} chars): ${out.result.substring(0, 160)}...`));
        executedOutputs.push({ name: toolName, result: out.result });
        toolResultMessages.push({ role: 'tool', tool_call_id: tc.id, content: truncateToolOutput(out.result) });
    }

    // Only instant-return if every tool in this batch is an instant-return tool (and not in recovery mode).
    if (!isRecoveryTurn && executedOutputs.every(o => instantReturnTools.has(o.name))) {
        const combined = executedOutputs.map(o => o.result).join('\n\n');
        chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: combined });
        pruneChatHistory();
        return { text: combined, screenshotUrl: turnScreenshotUrl, screenshotPath: turnScreenshotPath, weatherCard, cards };
    }

    const assistantContextMessage: any = {
        role: 'assistant',
        content: message.content || '',
        tool_calls: normalizedToolCalls
    };
    const nextChainMessages = [...priorChainMessages, assistantContextMessage, ...toolResultMessages];

    const MAX_AGENT_STEPS = 8;
    const isDeepChain = depth >= MAX_AGENT_STEPS;
    const resolvedGroups = activeGroups || computeActiveToolGroups(userInput);
    const synthesisSystemPrompt = isDeepChain
        ? await buildSystemPromptWithMemory(config, userInput, resolvedGroups, isRecoveryTurn) + '\n\nIMPORTANT: You have reached the maximum step limit. DO NOT call any more tools. Immediately write ONE short sentence telling the user what was accomplished.'
        : await buildSystemPromptWithMemory(config, userInput, resolvedGroups, isRecoveryTurn);

    const lastResultLen = executedOutputs[executedOutputs.length - 1]?.result.length || 0;
    const synthesisHistory = lastResultLen > 2000 ? chatHistory.slice(-2) : chatHistory;
    const synthesisMessages = [
        { role: 'system', content: synthesisSystemPrompt },
        ...synthesisHistory,
        { role: 'user', content: userInput },
        ...nextChainMessages
    ];

    const toolsForSynthesis = isDeepChain
        ? []
        : selectRelevantTools(userInput, getToolDefinitions(), resolvedGroups);

    const synthesisModel = selectModelForTurn(config, {
        isCoding: resolvedGroups.has('dev'),
        depth: depth + 1
    });

    let displayContent = '';
    let streamedAudio = false;

    try {
        emitProgressEvent({ type: 'status', text: `Thinking (${synthesisModel})...` });
        if (signal?.aborted) {
            const abortErr = new Error('Request aborted');
            abortErr.name = 'AbortError';
            throw abortErr;
        }
        const synthesisCallStartedAt = Date.now();
        const synthTts = createSentenceTtsStreamer(config.stream !== false && sseClients.size > 0);
        const llmRes = await callLmStudioChat(config, {
            model: synthesisModel,
            messages: synthesisMessages,
            tools: toolsForSynthesis,
            tool_choice: isDeepChain ? undefined : 'auto',
            max_tokens: isDeepChain ? 6144 : 1800,
            stream: config.stream !== false,
            signal,
            onToken: (delta) => {
                emitProgressEvent({ type: 'token', delta });
                synthTts.push(delta);
            },
            onToolCallDelta: () => synthTts.abort()
        });
        console.log(chalk.dim(`[Timing]: synthesis LLM call at step ${depth + 1} (${llmRes.modelUsed}) took ${Date.now() - synthesisCallStartedAt}ms`));

        const finalRawMessage = llmRes.message;
        const finalFinishReason = llmRes.finish_reason;

        if (isRunawayReasoning(finalFinishReason, finalRawMessage)) {
            synthTts.abort();
            console.log(chalk.yellow(`[LLM]: Ran out of tokens mid-reasoning with no answer at step ${depth + 1} — retrying with a small direct-answer prompt.`));
            const retryText = await retryForDirectAnswer(config, [
                ...synthesisHistory,
                { role: 'user', content: userInput },
                ...nextChainMessages
            ]);
            if (retryText) {
                finalRawMessage.content = retryText;
                finalRawMessage.tool_calls = [];
            }
        }

        if (depth < MAX_AGENT_STEPS) {
            const finalHasNativeToolCalls = Array.isArray(finalRawMessage.tool_calls) && finalRawMessage.tool_calls.length > 0;
            const rawContent = typeof finalRawMessage.content === 'string' ? finalRawMessage.content : '';
            const followUpToolCall = !finalHasNativeToolCalls ? extractTextToolCall(rawContent) : null;

            if (finalHasNativeToolCalls) {
                synthTts.abort();
                const followUpResult = await handleToolCalls(finalRawMessage, userInput, config, depth + 1, nextChainMessages, resolvedGroups, signal, priorToolSignatures, isRecoveryTurn);
                return {
                    text: followUpResult.text,
                    ...(followUpResult.streamedAudio ? { streamedAudio: true } : {}),
                    screenshotUrl: followUpResult.screenshotUrl || turnScreenshotUrl,
                    screenshotPath: followUpResult.screenshotPath || turnScreenshotPath,
                    weatherCard: followUpResult.weatherCard || weatherCard,
                    cards: { ...(cards || {}), ...(followUpResult.cards || {}) }
                };
            } else if (followUpToolCall) {
                synthTts.abort();
                const followUpResult = await handleToolCalls({
                    tool_calls: [{ id: `text-tool-${Date.now()}`, type: 'function', function: followUpToolCall }],
                    content: ''
                }, userInput, config, depth + 1, nextChainMessages, resolvedGroups, signal, priorToolSignatures, isRecoveryTurn);
                return {
                    text: followUpResult.text,
                    ...(followUpResult.streamedAudio ? { streamedAudio: true } : {}),
                    screenshotUrl: followUpResult.screenshotUrl || turnScreenshotUrl,
                    screenshotPath: followUpResult.screenshotPath || turnScreenshotPath,
                    weatherCard: followUpResult.weatherCard || weatherCard,
                    cards: { ...(cards || {}), ...(followUpResult.cards || {}) }
                };
            }
        }

        if (signal?.aborted) {
            synthTts.abort();
            const abortErr = new Error('Request aborted');
            abortErr.name = 'AbortError';
            throw abortErr;
        }
        streamedAudio = await synthTts.flush();
        displayContent = removePrivateThought(finalRawMessage.content || '');
    } catch (e: any) {
        if (signal?.aborted || isAbortError(e)) {
            throw e;
        }
        console.log(chalk.yellow(`[Tool]: Agent step synthesis failed (${e.message}), providing direct tool output.`));
    }

    const lastResult = executedOutputs.map(o => o.result).join('\n\n');
    if (!displayContent) {
        displayContent = lastResult.length > 50 ? lastResult : `Executed ${executedOutputs.map(o => o.name).join(', ')} successfully, Sir.`;
    }

    chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: displayContent });
    pruneChatHistory();
    return { text: displayContent, ...(streamedAudio ? { streamedAudio: true } : {}), screenshotUrl: turnScreenshotUrl, screenshotPath: turnScreenshotPath, weatherCard, cards };
}

app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.static(publicDir));

function isLoopbackIp(ip: string | undefined): boolean {
    if (!ip) return true;
    return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

app.use('/api', (req, res, next) => {
    if (isLoopbackIp(req.ip || req.socket?.remoteAddress)) {
        next();
        return;
    }
    const cfg = loadConfig();
    const expected = (cfg.mobile_access_token || '').trim();
    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const provided = bearer || queryToken;
    if (!expected || provided !== expected) {
        res.status(401).json({ error: 'Unauthorized remote access. Set and enter your JARVIS mobile access token.' });
        return;
    }
    next();
});

app.get('/mobile', (_req, res) => {
    res.sendFile(path.join(publicDir, 'mobile.html'));
});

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
    return /\b(?:that'?s (?:not (?:it|right|correct|working)|wrong)|thats (?:not (?:it|right|correct|working)|wrong)|(?:it|that|this)(?:'s| is| was)?\s*(?:not|n't)\s*(?:work(?:ing)?|right|playing|opening|it)|did ?n'?t work|didnt work|does ?n'?t work|doesnt work|not work(?:ing)?|did ?n'?t open|didnt open|wrong (?:song|playlist|track|music|one|app|application|browser|window|tab|page|link|url|site|file|program)|not (?:vibing|it|this one|right|correct)|you opened|opened (?:the wrong|something else|in \w+)|that'?s not (?:chrome|firefox|edge|brave|spotify)|thats not (?:chrome|firefox|edge|brave|spotify)|default browser|nope|not that one|try (?:something|another|again)|something else|different (?:playlist|song|track|music|browser|app|window)|still (?:not|wrong)|not this (?:one|song|playlist|track)|figure it out)\b/i.test(query);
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

app.get('/api/status', async (req, res) => {
    const cfg = loadConfig();
    const listed = await listLmStudioModels(cfg, 1200).catch(() => ({
        baseUrl: getLmStudioBaseUrl(cfg),
        models: [] as string[],
        current: cfg.model,
        error: 'unreachable'
    }));
    res.json({
        discoveryActive: discoveryState.active,
        candidates: discoveryState.candidates,
        app: discoveryState.app,
        hasLiveVision: !!(latestLiveFrame && Date.now() - latestLiveFrame.timestamp < 60000),
        emailWatcherEnabled,
        hasPendingConfirmation: Boolean(pendingConfirmation && Date.now() - pendingConfirmation.createdAt < 5 * 60 * 1000),
        lmConnected: !listed.error && listed.models.length > 0,
        lmModel: cfg.model,
        lmLoadedCount: listed.models.length
    });
});

app.post('/api/chat/abort', (_req, res) => {
    const hadActive = Boolean(activeChatAbortController);
    if (activeChatAbortController) {
        try {
            activeChatAbortController.abort();
        } catch {}
        activeChatAbortController = null;
        emitProgressEvent({ type: 'status', text: 'Generation stopped' });
    }
    res.json({ aborted: hadActive });
});

app.get('/api/notifications', (req, res) => {
    const unread = jarvisNotifications.splice(0, jarvisNotifications.length);
    res.json({ notifications: unread, emailWatcherEnabled });
});

app.get('/api/watchers', (req, res) => {
    res.json({ emailWatcherEnabled });
});

app.post('/api/watchers', (req, res) => {
    const enabled = Boolean(req.body?.emailWatcherEnabled);
    setEmailWatcherEnabled(enabled);
    res.json({ emailWatcherEnabled });
});

app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
    sseClients.add(res);
    req.on('close', () => {
        sseClients.delete(res);
    });
});

app.get('/api/models', async (req, res) => {
    const config = loadConfig();
    const listed = await listLmStudioModels(config);
    res.json(listed);
});

app.post('/api/models/switch', async (req, res) => {
    const config = loadConfig();
    const target = String(req.body?.model || '').trim();
    const reply = await switchLmStudioModel(config, target, (newModel) => {
        const latestCfg = loadConfig();
        latestCfg.model = newModel;
        saveConfig(latestCfg);
    });
    res.json({ text: reply, model: loadConfig().model });
});

app.get('/api/reminders', (req, res) => {
    res.json({ text: listRemindersText() });
});

app.post('/api/reminders', (req, res) => {
    const msg = String(req.body?.message || '').trim();
    const delaySeconds = typeof req.body?.delaySeconds === 'number' ? req.body.delaySeconds : undefined;
    const dailyTime = typeof req.body?.dailyTime === 'string' ? req.body.dailyTime : undefined;
    const created = createReminder({ message: msg, delaySeconds, dailyTime });
    res.json(created);
});

app.delete('/api/reminders/:target', (req, res) => {
    res.json({ text: cancelReminder(req.params.target) });
});

app.get('/api/settings', (req, res) => {
    const cfg = loadConfig();
    res.json({
        wake_word: cfg.wake_word || 'jarvis',
        speech_length_scale: getConfiguredSpeechLengthScale(),
        piper_voice: cfg.piper_voice || 'jarvis-high.onnx',
        available_piper_voices: listPiperVoices(),
        whisper_model: cfg.whisper_model || 'ggml-tiny.en.bin',
        fast_model: cfg.fast_model || '',
        heavy_model: cfg.heavy_model || '',
        reasoning_effort: cfg.reasoning_effort || 'medium',
        calendar_ics_url_set: Boolean(cfg.calendar_ics_url),
        google_client_id: cfg.google_client_id || '',
        google_client_secret_set: Boolean(cfg.google_client_secret),
        google_calendar_id: cfg.google_calendar_id || 'primary',
        google_connected: Boolean(cfg.google_client_id && cfg.google_client_secret && isGoogleCalendarConnected()),
        proactive_alerts: cfg.proactive_alerts !== false,
        persist_clipboard: cfg.persist_clipboard !== false,
        voice_barge_in: cfg.voice_barge_in === true,
        home_assistant_url: cfg.home_assistant_url || '',
        home_assistant_token_set: Boolean(cfg.home_assistant_token),
        telegram_allowed_chat_id: cfg.telegram_allowed_chat_id || '',
        telegram_bot_token_set: Boolean(cfg.telegram_bot_token),
        telegram_status: getTelegramBridgeStatus(),
        mobile_access_token_set: Boolean(cfg.mobile_access_token),
        persona: cfg.persona || 'jarvis_formal',
        rss_feeds: Array.isArray(cfg.rss_feeds) ? cfg.rss_feeds : [],
        model: cfg.model
    });
});

app.post('/api/settings', (req, res) => {
    const cfg = loadConfig();
    const body = req.body || {};
    if (typeof body.wake_word === 'string' && body.wake_word.trim()) {
        cfg.wake_word = body.wake_word.trim().toLowerCase().slice(0, 40);
    }
    if (body.speech_length_scale !== undefined) {
        const parsed = Number(body.speech_length_scale);
        if (Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 1.8) {
            cfg.speech_length_scale = Number(parsed.toFixed(2));
        }
    }
    if (typeof body.piper_voice === 'string' && body.piper_voice.trim()) {
        cfg.piper_voice = path.basename(body.piper_voice.trim());
    }
    if (typeof body.whisper_model === 'string' && body.whisper_model.trim()) {
        cfg.whisper_model = path.basename(body.whisper_model.trim());
    }
    if (typeof body.fast_model === 'string') {
        if (body.fast_model.trim()) cfg.fast_model = body.fast_model.trim();
        else delete cfg.fast_model;
    }
    if (typeof body.heavy_model === 'string') {
        if (body.heavy_model.trim()) cfg.heavy_model = body.heavy_model.trim();
        else delete cfg.heavy_model;
    }
    if (body.reasoning_effort === 'low' || body.reasoning_effort === 'medium' || body.reasoning_effort === 'high') {
        cfg.reasoning_effort = body.reasoning_effort;
    }
    if (typeof body.calendar_ics_url === 'string' && body.calendar_ics_url.trim()) {
        cfg.calendar_ics_url = body.calendar_ics_url.trim();
    } else if (body.clear_calendar_ics_url === true) {
        delete cfg.calendar_ics_url;
    }
    if (typeof body.google_client_id === 'string') {
        if (body.google_client_id.trim()) cfg.google_client_id = body.google_client_id.trim();
        else delete cfg.google_client_id;
    }
    if (typeof body.google_client_secret === 'string' && body.google_client_secret.trim()) {
        cfg.google_client_secret = body.google_client_secret.trim();
    }
    if (typeof body.google_calendar_id === 'string') {
        if (body.google_calendar_id.trim()) cfg.google_calendar_id = body.google_calendar_id.trim();
        else delete cfg.google_calendar_id;
    }
    if (typeof body.proactive_alerts === 'boolean') {
        cfg.proactive_alerts = body.proactive_alerts;
    }
    if (typeof body.persist_clipboard === 'boolean') {
        cfg.persist_clipboard = body.persist_clipboard;
    }
    if (typeof body.voice_barge_in === 'boolean') {
        cfg.voice_barge_in = body.voice_barge_in;
    }
    if (typeof body.home_assistant_url === 'string') {
        if (body.home_assistant_url.trim()) cfg.home_assistant_url = body.home_assistant_url.trim();
        else delete cfg.home_assistant_url;
    }
    if (typeof body.home_assistant_token === 'string' && body.home_assistant_token.trim()) {
        cfg.home_assistant_token = body.home_assistant_token.trim();
    }
    if (typeof body.telegram_allowed_chat_id === 'string') {
        if (body.telegram_allowed_chat_id.trim()) cfg.telegram_allowed_chat_id = body.telegram_allowed_chat_id.trim();
        else delete cfg.telegram_allowed_chat_id;
    }
    if (typeof body.telegram_bot_token === 'string' && body.telegram_bot_token.trim()) {
        cfg.telegram_bot_token = body.telegram_bot_token.trim();
    }
    if (typeof body.persona === 'string') {
        const resolvedPersona = resolvePersonaId(body.persona);
        if (resolvedPersona) cfg.persona = resolvedPersona;
    }
    if (Array.isArray(body.rss_feeds)) {
        cfg.rss_feeds = body.rss_feeds.map(String).map((s: string) => s.trim()).filter((s: string) => /^https?:\/\//i.test(s));
    }
    saveConfig(cfg);
    syncTelegramBridge();
    res.json({
        status: 'ok',
        settings: {
            wake_word: cfg.wake_word || 'jarvis',
            speech_length_scale: getConfiguredSpeechLengthScale(),
            piper_voice: cfg.piper_voice || 'jarvis-high.onnx',
            available_piper_voices: listPiperVoices(),
            whisper_model: cfg.whisper_model || 'ggml-tiny.en.bin',
            fast_model: cfg.fast_model || '',
            heavy_model: cfg.heavy_model || '',
            reasoning_effort: cfg.reasoning_effort || 'medium',
            calendar_ics_url_set: Boolean(cfg.calendar_ics_url),
            google_client_id: cfg.google_client_id || '',
            google_client_secret_set: Boolean(cfg.google_client_secret),
            google_calendar_id: cfg.google_calendar_id || 'primary',
            google_connected: Boolean(cfg.google_client_id && cfg.google_client_secret && isGoogleCalendarConnected()),
            proactive_alerts: cfg.proactive_alerts !== false,
            persist_clipboard: cfg.persist_clipboard !== false,
            voice_barge_in: cfg.voice_barge_in === true,
            home_assistant_url: cfg.home_assistant_url || '',
            home_assistant_token_set: Boolean(cfg.home_assistant_token),
            telegram_allowed_chat_id: cfg.telegram_allowed_chat_id || '',
            telegram_bot_token_set: Boolean(cfg.telegram_bot_token),
            telegram_status: getTelegramBridgeStatus(),
            mobile_access_token_set: Boolean(cfg.mobile_access_token),
            persona: cfg.persona || 'jarvis_formal',
            rss_feeds: Array.isArray(cfg.rss_feeds) ? cfg.rss_feeds : [],
            model: cfg.model
        }
    });
});

app.get('/api/personas', (_req, res) => {
    res.json({ current: loadConfig().persona || 'jarvis_formal', personas: listPersonas() });
});

app.get('/api/audit', (_req, res) => {
    res.json({ entries: loadAuditLog() });
});

app.delete('/api/audit', (_req, res) => {
    clearAuditLog();
    res.json({ status: 'ok' });
});

app.post('/api/settings/generate-mobile-token', (_req, res) => {
    const cfg = loadConfig();
    const token = crypto.randomBytes(16).toString('hex');
    cfg.mobile_access_token = token;
    saveConfig(cfg);
    res.json({ token });
});

app.get('/api/calendar.ics', (_req, res) => {
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="jarvis_calendar.ics"');
    res.send(exportLocalCalendarAsIcs());
});

// --- Local Knowledge Base (RAG) APIs ---
app.get('/api/knowledge', (_req, res) => {
    res.json({ folders: loadKbFolders() });
});

app.post('/api/knowledge/index', async (req, res) => {
    try {
        const force = Boolean(req.body?.force);
        const lmBase = getLmStudioBaseUrl(loadConfig());
        const stats = await indexKnowledgeFolders(undefined, force, lmBase);
        res.json({ ...stats, text: `Indexed ${stats.indexedFiles} file(s), ${stats.totalChunks} chunks total.` });
    } catch (e: any) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/knowledge/folder', (req, res) => {
    const folder = String(req.body?.folder || '').trim();
    const text = addKbFolder(folder);
    res.json({ text, folders: loadKbFolders() });
});

app.delete('/api/knowledge/folder', (req, res) => {
    const folder = String(req.body?.folder || req.query.folder || '').trim();
    const text = removeKbFolder(folder);
    res.json({ text, folders: loadKbFolders() });
});

app.get('/api/knowledge/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    const lmBase = getLmStudioBaseUrl(loadConfig());
    const result = await searchKnowledgeBase(q, 6, undefined, lmBase);
    res.json(result);
});

// --- Routine Triggers APIs ---
app.get('/api/triggers', (_req, res) => {
    res.json({ triggers: loadTriggers(), routines: Object.keys(loadRoutines()) });
});

app.post('/api/triggers', (req, res) => {
    try {
        const body = req.body || {};
        const created = saveTriggerRule({
            name: String(body.name || ''),
            type: body.type || 'schedule',
            routineName: String(body.routineName || 'morning_start'),
            ...(typeof body.time === 'string' && body.time ? { time: body.time } : {}),
            ...(Array.isArray(body.days) ? { days: body.days.map(Number) } : {}),
            ...(typeof body.threshold === 'number' ? { threshold: body.threshold } : {}),
            ...(typeof body.appProcess === 'string' && body.appProcess ? { appProcess: body.appProcess } : {})
        });
        res.json({ ...created, triggers: loadTriggers() });
    } catch (e: any) {
        res.status(400).json({ error: e.message });
    }
});

app.delete('/api/triggers/:target', (req, res) => {
    const text = deleteTriggerRule(req.params.target);
    res.json({ text, triggers: loadTriggers() });
});

app.post('/api/process/kill', async (req, res) => {
    const target = String(req.body?.target || '').trim();
    const confirm = Boolean(req.body?.confirm);
    if (!target) {
        res.status(400).json({ error: 'Target process name or PID required.' });
        return;
    }
    if (!confirm) {
        pendingConfirmation = {
            kind: 'process',
            summary: `Terminate process "${target}"`,
            processTarget: target,
            createdAt: Date.now()
        };
        res.json({ text: `Confirm killing process "${target}"?`, pending: true });
        return;
    }
    res.json({ text: await killProcessSafe(target) });
});

app.post('/api/git/diff', async (req, res) => {
    const file = typeof req.body?.file === 'string' ? req.body.file : undefined;
    res.json({ diff: await getGitDiffText(WORKSPACE_ROOT, file) });
});

// --- Multi-Chat Sessions & Export ---
app.get('/api/chats', (req, res) => {
    const sessions = Object.values(chatSessionsStore.sessions)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(s => ({ id: s.id, title: s.title, createdAt: s.createdAt, updatedAt: s.updatedAt, messageCount: s.messages.length }));
    res.json({ activeId: chatSessionsStore.activeId, sessions, activeMessages: chatHistory });
});

app.post('/api/chats', (req, res) => {
    saveChatHistory();
    const created = createDefaultChatSession([]);
    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
        created.title = req.body.title.trim().slice(0, 60);
    }
    chatSessionsStore.sessions[created.id] = created;
    chatSessionsStore.activeId = created.id;
    chatHistory = [];
    saveChatHistory();
    res.json({ activeId: created.id, session: created });
});

app.post('/api/chats/:id/switch', (req, res) => {
    const id = req.params.id;
    if (!chatSessionsStore.sessions[id]) {
        res.status(404).json({ error: 'Chat session not found.' });
        return;
    }
    saveChatHistory();
    chatSessionsStore.activeId = id;
    chatHistory = loadChatHistory();
    saveChatHistory();
    res.json({ activeId: id, messages: chatHistory });
});

app.delete('/api/chats/:id', (req, res) => {
    const id = req.params.id;
    if (!chatSessionsStore.sessions[id]) {
        res.status(404).json({ error: 'Chat session not found.' });
        return;
    }
    delete chatSessionsStore.sessions[id];
    const remaining = Object.values(chatSessionsStore.sessions).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (remaining.length === 0) {
        const fresh = createDefaultChatSession([]);
        chatSessionsStore.sessions[fresh.id] = fresh;
        chatSessionsStore.activeId = fresh.id;
    } else if (chatSessionsStore.activeId === id) {
        chatSessionsStore.activeId = remaining[0].id;
    }
    chatHistory = loadChatHistory();
    saveChatHistory();
    res.json({ activeId: chatSessionsStore.activeId, messages: chatHistory });
});

app.get('/api/chats/:id/export', (req, res) => {
    const session = chatSessionsStore.sessions[req.params.id];
    if (!session) {
        res.status(404).send('Chat session not found');
        return;
    }
    const mdLines = [
        `# ${session.title}`,
        `Exported: ${new Date().toLocaleString()}`,
        '',
        ...session.messages.map(m => `### ${m.role.toUpperCase()}\n${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}\n`)
    ];
    const safeName = session.title.replace(/[^a-z0-9_-]+/gi, '_').slice(0, 40) || 'jarvis_chat';
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.md"`);
    res.send(mdLines.join('\n'));
});

// --- Schedule, Calendar, Todos, Focus & Clipboard APIs ---
app.get('/api/schedule', async (req, res) => {
    const cfg = loadConfig();
    const events = await listCalendarEventsStructured(14, cfg.calendar_ics_url, new Date(), getGoogleCalendarConfig(cfg)).catch(() => []);
    res.json({
        events,
        reminders: loadReminders(),
        todos: loadTodos(),
        focus: getFocusStatus()
    });
});

app.post('/api/calendar', async (req, res) => {
    try {
        const cfg = loadConfig();
        const title = String(req.body?.title || '').trim();
        const when = String(req.body?.when || 'today').trim();
        const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;
        res.json(await addCalendarEventWithSync(title, when, notes, getGoogleCalendarConfig(cfg)));
    } catch (e: any) {
        res.status(400).json({ error: e.message });
    }
});

app.delete('/api/calendar/:target', async (req, res) => {
    const cfg = loadConfig();
    res.json({ text: await deleteCalendarEventWithSync(req.params.target, getGoogleCalendarConfig(cfg)) });
});

app.post('/api/todos', (req, res) => {
    try {
        res.json(addTodo(String(req.body?.content || '')));
    } catch (e: any) {
        res.status(400).json({ error: e.message });
    }
});

app.patch('/api/todos/:target', (req, res) => {
    const status = req.body?.status === 'completed' || req.body?.status === 'pending' ? req.body.status : undefined;
    res.json({ text: toggleTodo(req.params.target, status) });
});

app.delete('/api/todos/:target', (req, res) => {
    res.json({ text: deleteTodo(req.params.target) });
});

app.get('/api/focus', (req, res) => {
    res.json(getFocusStatus());
});

app.post('/api/focus/start', (req, res) => {
    const minutes = typeof req.body?.minutes === 'number' ? req.body.minutes : 25;
    const task = typeof req.body?.task === 'string' ? req.body.task : 'Deep work';
    const started = startFocusSession(minutes, task);
    const status = getFocusStatus();
    emitProgressEvent({ type: 'focus_update', focus: status });
    res.json({ ...started, focus: status });
});

app.post('/api/focus/stop', (req, res) => {
    const text = stopFocusSession();
    const status = getFocusStatus();
    emitProgressEvent({ type: 'focus_update', focus: status });
    res.json({ text, focus: status });
});

app.get('/api/clipboard', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const items = query ? searchClipboardHistory(query, 20) : getClipboardHistoryEntries();
    res.json({ items });
});

app.post('/api/clipboard/restore', async (req, res) => {
    if (typeof req.body?.text === 'string' && req.body.text.trim()) {
        res.json({ text: await writeClipboardText(req.body.text) });
        return;
    }
    const idx = Number(req.body?.index || 1);
    res.json({ text: await restoreClipboardHistoryItem(idx) });
});

app.delete('/api/clipboard', (req, res) => {
    clearClipboardHistory();
    res.json({ text: 'Cleared clipboard history, Sir.' });
});

app.post('/api/confirm-pending', async (req, res) => {
    const confirm = Boolean(req.body?.confirm);
    if (!pendingConfirmation || Date.now() - pendingConfirmation.createdAt > 5 * 60 * 1000) {
        pendingConfirmation = null;
        res.json({ text: 'No active pending action to confirm, Sir.' });
        return;
    }
    const current = pendingConfirmation;
    pendingConfirmation = null;
    if (!confirm) {
        res.json({ text: `Cancelled: ${current.summary}` });
        return;
    }
    const cfg = loadConfig();
    const outcome = current.kind === 'email' && current.draft
        ? await sendEmailViaSmtp(cfg, current.draft)
        : current.kind === 'command' && current.command
            ? await executeRunCommand(WORKSPACE_ROOT, { command: current.command, cwd: current.cwd, confirm: true }, stageCommandConfirmation)
            : current.kind === 'power' && current.powerAction
                ? await executePowerControl(current.powerAction)
                : current.kind === 'process' && current.processTarget !== undefined
                    ? await killProcessSafe(current.processTarget)
                    : 'Done, Sir.';
    res.json({ text: outcome });
});

app.post('/api/open-path', async (req, res) => {
    const targetPath = path.resolve(String(req.body?.path || '').trim());
    if (!targetPath || !fs.existsSync(targetPath)) {
        res.status(404).json({ error: 'File or folder not found.' });
        return;
    }
    try {
        const isDir = fs.statSync(targetPath).isDirectory();
        if (isDir) {
            await execFilePromise('explorer.exe', [targetPath]);
        } else {
            await execFilePromise('explorer.exe', [`/select,${targetPath}`]);
        }
        res.json({ status: 'ok' });
    } catch (e: any) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/spotify/quick', async (req, res) => {
    const action = String(req.body?.action || 'play_pause');
    const mapped = action === 'previous' ? 'previous' : action === 'next' ? 'next' : 'play_pause';
    const text = await executeSpotifyControl({ action: mapped });
    const nowPlaying = await getCurrentlyPlayingTrack().catch(() => null);
    res.json({ text, nowPlaying });
});

app.post('/api/upload-context', async (req, res) => {
    try {
        const name = String(req.body?.name || 'document.txt').trim();
        const encoding = req.body?.encoding === 'base64' ? 'base64' : 'utf8';
        const rawContent = String(req.body?.content || '');
        if (!rawContent.trim()) {
            res.status(400).json({ error: 'Uploaded document was empty.' });
            return;
        }
        const extracted = encoding === 'base64'
            ? await extractDocumentBufferText(name, Buffer.from(rawContent, 'base64'))
            : rawContent;
        if (!extracted.trim()) {
            res.status(400).json({ error: 'No readable text found in document.' });
            return;
        }
        lastUploadedDocument = {
            name,
            content: extracted.slice(0, 25000),
            uploadedAt: Date.now()
        };
        res.json({
            status: 'ok',
            name,
            chars: lastUploadedDocument.content.length,
            message: `Loaded "${name}" (${lastUploadedDocument.content.length} chars) into JARVIS context. Ask any question about it!`
        });
    } catch (e: any) {
        res.status(500).json({ error: `Failed to process document: ${e.message}` });
    }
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
function getGoogleRedirectUri(): string {
    return `http://127.0.0.1:${PORT}/google/callback`;
}

app.get('/google/login', (_req, res) => {
    const cfg = loadConfig();
    if (!cfg.google_client_id || !cfg.google_client_secret) {
        res.status(400).send('Google Client ID and Client Secret must be saved in JARVIS Settings first.');
        return;
    }
    res.redirect(getGoogleAuthUrl(cfg.google_client_id, getGoogleRedirectUri()));
});

app.get('/google/callback', async (req, res) => {
    const { code, error } = req.query;
    if (error || !code) {
        res.status(400).send(`Google Calendar authorization failed: ${error || 'no code returned'}.`);
        return;
    }
    const cfg = loadConfig();
    if (!cfg.google_client_id || !cfg.google_client_secret) {
        res.status(500).send('Google Client ID / Secret not configured.');
        return;
    }
    try {
        await exchangeGoogleAuthCode(String(code), cfg.google_client_id, cfg.google_client_secret, getGoogleRedirectUri());
        res.send('Google Calendar connected! You can close this tab and return to JARVIS, Sir.');
    } catch (e: any) {
        res.status(500).send(`Google Calendar OAuth failed: ${e.message}`);
    }
});

app.post('/api/google/disconnect', (_req, res) => {
    disconnectGoogleCalendar();
    res.json({ status: 'ok', google_connected: false });
});

app.get('/spotify/login', (req, res) => {
    const config = loadConfig();
    if (!config.spotify_client_id) {
        res.status(500).send('spotify_client_id is not set in config.json.');
        return;
    }
    const params = new URLSearchParams({
        response_type: 'code',
        client_id: config.spotify_client_id,
        scope: 'user-library-read playlist-read-private playlist-read-collaborative user-modify-playback-state user-read-playback-state',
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
        clearUserPlaylistCache();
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
    const config = loadConfig();
    const requestStartedAt = Date.now();
    if (activeChatAbortController) {
        try { activeChatAbortController.abort(); } catch {}
    }
    const turnAbortController = new AbortController();
    activeChatAbortController = turnAbortController;

    try {
        const { message: userInput } = req.body;
        console.log(chalk.green(`\n[Input]: ${userInput}`));

        // Asynchronous implicit learning from conversation
        extractImplicitLearnings(userInput, actionMemories);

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

        // Pending action confirmation ("yes", "send it", "cancel")
        if (pendingConfirmation) {
            if (Date.now() - pendingConfirmation.createdAt > 5 * 60 * 1000) {
                pendingConfirmation = null;
            } else {
                const lowerCmd = userInput.trim().toLowerCase();
                const isConfirm = /^(?:yes|yeah|yep|sure|ok|okay|send it|send|confirm|do it|go ahead|approved?|run it)[.!]*$/i.test(lowerCmd);
                const isCancel = /^(?:no|nope|cancel|stop|never ?mind|abort|don'?t send|discard)[.!]*$/i.test(lowerCmd);
                if (isConfirm) {
                    const currentPending = pendingConfirmation;
                    pendingConfirmation = null;
                    const confirmOutcome = currentPending.kind === 'email' && currentPending.draft
                        ? await sendEmailViaSmtp(config, currentPending.draft)
                        : currentPending.kind === 'command' && currentPending.command
                            ? await executeRunCommand(WORKSPACE_ROOT, { command: currentPending.command, cwd: currentPending.cwd, confirm: true }, stageCommandConfirmation)
                            : currentPending.kind === 'power' && currentPending.powerAction
                                ? await executePowerControl(currentPending.powerAction)
                                : currentPending.kind === 'process' && currentPending.processTarget !== undefined
                                    ? await killProcessSafe(currentPending.processTarget)
                                    : 'Nothing pending to confirm, Sir.';
                    console.log(chalk.cyan(`[JARVIS]: ${confirmOutcome}`));
                    chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: confirmOutcome });
                    pruneChatHistory();
                    const audioFile = `response_${Date.now()}.wav`;
                    const audioPath = path.join(audioDir, audioFile);
                    await generateSpeech(confirmOutcome, audioPath);
                    res.json({ text: confirmOutcome, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
                    return;
                }
                if (isCancel) {
                    pendingConfirmation = null;
                    const cancelText = 'Cancelled that pending action, Sir.';
                    console.log(chalk.cyan(`[JARVIS]: ${cancelText}`));
                    chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: cancelText });
                    pruneChatHistory();
                    const audioFile = `response_${Date.now()}.wav`;
                    const audioPath = path.join(audioDir, audioFile);
                    await generateSpeech(cancelText, audioPath);
                    res.json({ text: cancelText, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
                    return;
                }
            }
        }

        // Email watcher toggle ("turn on/off email watcher", "watch my emails")
        if (/\b(?:email\s+watcher|email\s+notifications?|watch\s+(?:my\s+)?emails?)\b/i.test(userInput)) {
            const turnOff = /\b(?:turn off|disable|stop|deactivate)\b/i.test(userInput);
            setEmailWatcherEnabled(!turnOff);
            const watcherAck = turnOff
                ? 'Background email notifications are turned off now, Sir.'
                : 'Background email watcher is on now, Sir — I will notify you when new unread emails arrive.';
            console.log(chalk.cyan(`[JARVIS]: ${watcherAck}`));
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: watcherAck });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(watcherAck, audioPath);
            res.json({ text: watcherAck, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Quick webmail launch in Playwright automation browser ("open gmail", "open hotmail", "open outlook")
        const quickWebmailMatch = userInput.trim().match(/^(?:open|launch|go to)\s+(?:my\s+)?(gmail|hotmail|outlook)(?:\s+(?:email|mail|inbox))?[.!?]*$/i);
        if (quickWebmailMatch) {
            const target = quickWebmailMatch[1].toLowerCase();
            let openReply = '';
            try {
                openReply = await browserOpen(target);
            } catch {
                const url = resolveWebmailOrAliasUrl(target) || 'https://mail.google.com';
                await openInBrowser(url);
                openReply = `Opened ${target} in your default browser, Sir.`;
            }
            console.log(chalk.cyan(`[JARVIS]: ${openReply}`));
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: openReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(openReply, audioPath);
            res.json({ text: openReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Direct Spotify & Google Calendar OAuth shortcuts ("connect spotify", "connect google calendar")
        if (/^(?:connect|relink|link|authorize)\s+(?:my\s+)?google\s+calendar[.!?]*$/i.test(userInput.trim())) {
            const loginUrl = `http://127.0.0.1:${PORT}/google/login`;
            await openInBrowser(loginUrl);
            const gMsg = `Opened Google Calendar authorization in your browser (${loginUrl}), Sir. Make sure your Google Client ID & Secret are saved in Settings.`;
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: gMsg });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(gMsg, path.join(audioDir, audioFile));
            res.json({ text: gMsg, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }
        if (/^(?:connect|relink|link|authorize)\s+(?:my\s+)?spotify[.!?]*$/i.test(userInput.trim())) {
            const loginUrl = `http://127.0.0.1:${PORT}/spotify/login`;
            await openInBrowser(loginUrl);
            const connectMsg = `Opened Spotify authorization in your browser (${loginUrl}), Sir. Click Agree once to grant playlist access.`;
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: connectMsg });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(connectMsg, path.join(audioDir, audioFile));
            res.json({ text: connectMsg, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        if (/^(?:list|show|refresh|what\s+are)\s+(?:my\s+)?(?:spotify\s+)?playlists?[.!?]*$/i.test(userInput.trim())) {
            const force = /\brefresh\b/i.test(userInput);
            const lib = await fetchUserSpotifyPlaylists(() => getSpotifyUserAccessToken(), force);
            const listMsg = lib.needsScopeRelogin
                ? `I need playlist-read permission first, Sir. Say "connect spotify" or open http://127.0.0.1:${PORT}/spotify/login once.`
                : lib.items.length === 0
                    ? (lib.error ? `Couldn't load your Spotify playlists: ${lib.error}` : 'Your Spotify library has no playlists yet, Sir.')
                    : `Your Spotify playlists (${lib.items.length}):\n` + lib.items.slice(0, 15).map((p, i) => `${i + 1}. ${p.name}`).join('\n');
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: listMsg });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(listMsg, path.join(audioDir, audioFile));
            res.json({ text: listMsg, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Direct deterministic shortcuts for morning briefing and clipboard screenshot
        const trimmedLower = userInput.trim().toLowerCase();
        if (/^(?:good morning|give me (?:my )?(?:morning )?briefing|morning briefing|daily briefing)[.!?]*$/i.test(trimmedLower)) {
            const briefing = await buildMorningBriefing(config);
            console.log(chalk.cyan(`[JARVIS]: ${briefing}`));
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: briefing });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(briefing, path.join(audioDir, audioFile));
            res.json({ text: briefing, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }
        if (/^(?:take a )?screenshot to (?:the )?clipboard[.!?]*$/i.test(trimmedLower) || /^copy screenshot to clipboard[.!?]*$/i.test(trimmedLower)) {
            const ocr = await extractScreenText();
            const clipMsg = await copyImageToClipboard(ocr.screenshotPath);
            console.log(chalk.cyan(`[JARVIS]: ${clipMsg}`));
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: clipMsg });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(clipMsg, path.join(audioDir, audioFile));
            res.json({ text: clipMsg, audioUrl: `/audio/${audioFile}`, screenshotUrl: ocr.screenshotUrl, screenshotPath: ocr.screenshotPath, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Direct memory & suggested-song save/list commands
        const deterministicReply = await handleDeterministicMemoryCommand(userInput);
        if (deterministicReply !== null) {
            console.log(chalk.cyan(`[JARVIS]: ${deterministicReply}`));
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: deterministicReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(deterministicReply, audioPath);
            res.json({ text: deterministicReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Direct "random" / "play random" / "open spotify and play random" fast-path
        // so saying just "random" always opens Spotify and plays random music without
        // the LLM asking "random what?".
        const trimmedInput = userInput.trim();
        const isDirectRandomMusic = /^(?:(?:open|launch|start)\s+spotify(?:\s+and)?\s+)?(?:play\s*)?(?:me\s+)?(?:a\s+|some\s+|something\s+)?random(?:\s+(?:song|track|music|playlist|songs|tracks|one))?[.!?]*$/i.test(trimmedInput)
            || /^(?:(?:open|launch|start)\s+spotify(?:\s+and)?\s+)?(?:play\s+)?(?:a\s+)?random(?:\s+song|\s+one)?\s+from\s+(?:my\s+)?suggested(?:\s+songs?)?[.!?]*$/i.test(trimmedInput)
            || /^(?:(?:open|launch|start)\s+spotify(?:\s+and)?\s+)?shuffle(?:\s+(?:my\s+)?(?:suggested\s+songs?|music|spotify))?[.!?]*$/i.test(trimmedInput);

        const isDirectSuggestedPlay = /^(?:(?:open|launch|start)\s+spotify(?:\s+and)?\s+)?play\s+(?:the\s+|my\s+)?(?:songs?\s+i\s+suggested|suggested\s+songs?|songs?\s+i\s+told\s+you(?:\s+about)?)[.!?]*$/i.test(trimmedInput);
        const isDirectLikedPlay = /^(?:(?:open|launch|start)\s+spotify(?:\s+and)?\s+)?play\s+(?:the\s+|my\s+|a\s+random\s+)?liked\s+songs?(?:\s+(?:playlist|song|track))?[.!?]*$/i.test(trimmedInput);
        const isDirectMyPlaylistPlay = /^(?:(?:open|launch|start)\s+spotify(?:\s+and)?\s+)?play\s+(?:a\s+random\s+(?:one\s+of\s+)?|the\s+|my\s+)(?:.*?\s+)?playlists?(?:\s+on\s+spotify)?[.!?]*$/i.test(trimmedInput)
            && !/\bliked songs?\b/i.test(trimmedInput);

        if (isDirectRandomMusic || isDirectSuggestedPlay || isDirectLikedPlay || isDirectMyPlaylistPlay) {
            const useSuggested = isDirectSuggestedPlay || /\bsuggested\b/i.test(trimmedInput);
            const spotifyArgs = useSuggested
                ? { query: trimmedInput, use_suggested: true, open_app: true }
                : isDirectMyPlaylistPlay
                    ? { query: trimmedInput, type: 'playlist', open_app: true }
                    : { query: trimmedInput, open_app: true };
            const spotifyResult = await executeSpotifyPlay(spotifyArgs);
            if (isToolResultSuccessful(spotifyResult)) {
                lastSuccessfulAction = {
                    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                    capturedFromInput: userInput,
                    toolName: 'spotify_play',
                    args: spotifyArgs,
                    outcome: spotifyResult,
                    timestamp: new Date().toISOString()
                };
            }
            console.log(chalk.cyan(`[JARVIS]: ${spotifyResult}`));
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: spotifyResult });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(spotifyResult, audioPath);
            res.json({ text: spotifyResult, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Direct workspace mode shortcut ("coding mode", "study mode", "chill mode", "activate coding workspace")
        const wsMatch = trimmedInput.match(/^(?:activate\s+|switch\s+to\s+|start\s+)?([a-z0-9_-]{2,25})\s+(?:workspace\s+)?mode[.!?]*$/i);
        if (wsMatch && wsMatch[1] && !/^(?:conversation|record|recording|learning|wake|dark|light|quiet|silent)$/i.test(wsMatch[1])) {
            const wsPresets = loadWorkspacePresets();
            const candidate = wsMatch[1].toLowerCase();
            if (wsPresets[candidate]) {
                const wsResult = await executeWorkspaceMode({ action: 'activate', name: candidate });
                chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: wsResult });
                pruneChatHistory();
                const audioFile = `response_${Date.now()}.wav`;
                await generateSpeech(wsResult, path.join(audioDir, audioFile));
                res.json({ text: wsResult, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
                return;
            }
        }

        // Direct chained routine shortcuts ("night mode", "morning routine", "focus time", "run routine ...")
        const routineMatch = trimmedInput.match(/^(?:run\s+routine\s+|start\s+|activate\s+)?(morning[_ ]start|night[_ ]mode|focus[_ ]time|morning\s+routine|night\s+mode)[.!?]*$/i);
        if (routineMatch && routineMatch[1]) {
            const normalizedRoutine = routineMatch[1].toLowerCase().replace(/\s+/g, '_').replace('morning_routine', 'morning_start');
            const routineReply = await executeRunRoutine({ action: 'run', name: normalizedRoutine }, config);
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: routineReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(routineReply, path.join(audioDir, audioFile));
            res.json({ text: routineReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Direct calendar read shortcuts ("whats on the calender", "check my calendar", "what's on my schedule this week")
        if (/^(?:what(?:'s|\s+is|\s+are)?\s+(?:on\s+)?(?:the\s+|my\s+)?|check\s+(?:the\s+|my\s+)?|show\s+(?:the\s+|my\s+)?|list\s+(?:the\s+|my\s+)?)(?:calend[ae]r|calandar|schedule|agenda|events?|meetings?|appointments?)(?:\s+(?:for\s+)?(?:today|this\s+week|upcoming|next\s+\d+\s+days?))?[.!?]*$/i.test(trimmedInput)) {
            const gCfg = getGoogleCalendarConfig(config);
            const wantsWeek = /\b(?:week|upcoming|next\s+\d+\s+days?)\b/i.test(trimmedInput);
            const daysMatch = trimmedInput.match(/next\s+(\d+)\s+days?/i);
            const calReply = wantsWeek
                ? await getUpcomingCalendarSummary(daysMatch ? Number(daysMatch[1]) : 7, config.calendar_ics_url, gCfg)
                : await getTodaysCalendarSummary(config.calendar_ics_url, gCfg);
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: calReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(calReply, path.join(audioDir, audioFile));
            res.json({ text: calReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Direct inbox triage shortcut ("triage my inbox", "inbox digest")
        if (/^(?:triage|categorize|group|digest)\s+(?:my\s+)?(?:inbox|emails?)[.!?]*$/i.test(trimmedInput)) {
            const triageReply = await runTriageInbox(config, {});
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: triageReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(triageReply, path.join(audioDir, audioFile));
            res.json({ text: triageReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Direct Git status shortcut ("git status", "repo status")
        if (/^(?:git\s+status|repo\s+status|check\s+git)[.!?]*$/i.test(trimmedInput)) {
            const gs = await getGitStatusSummary(WORKSPACE_ROOT);
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: gs.summaryText });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(gs.summaryText, path.join(audioDir, audioFile));
            res.json({ text: gs.summaryText, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, cards: gs.isRepo ? { gitStatus: gs } : null, recording: isInputRecordingActive() });
            return;
        }

        // Direct per-app volume/mute shortcut ("mute chrome", "unmute spotify", "set spotify volume to 40")
        const appMuteMatch = trimmedInput.match(/^(mute|unmute)\s+([a-z0-9_.-]{2,30})[.!?]*$/i);
        if (appMuteMatch && !/^(?:audio|sound|volume|pc|system|mic|microphone|youtube)$/i.test(appMuteMatch[2])) {
            const muteFlag = appMuteMatch[1].toLowerCase() === 'mute';
            const appReply = await setAppVolumeOrMute(appMuteMatch[2], { mute: muteFlag });
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: appReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(appReply, path.join(audioDir, audioFile));
            res.json({ text: appReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }
        const appVolMatch = trimmedInput.match(/^set\s+([a-z0-9_.-]{2,30})\s+volume\s+to\s+(\d{1,3})%?[.]*$/i);
        if (appVolMatch && !/^(?:system|pc|master)$/i.test(appVolMatch[1])) {
            const appReply = await setAppVolumeOrMute(appVolMatch[1], { level: Number(appVolMatch[2]) });
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: appReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(appReply, path.join(audioDir, audioFile));
            res.json({ text: appReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Direct knowledge-base content search ("search my notes/documents/knowledge base for ...")
        const kbMatch = trimmedInput.match(/^(?:search\s+(?:my\s+)?(?:notes|docs|documents|knowledge\s*base)\s+(?:for|about)\s+)(.+?)[.!?]*$/i);
        if (kbMatch && kbMatch[1]) {
            const kbRes = await searchKnowledgeBase(kbMatch[1], 5, undefined, getLmStudioBaseUrl(config));
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: kbRes.text });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(kbRes.text, path.join(audioDir, audioFile));
            res.json({ text: kbRes.text, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Direct persona switch & RSS news digest shortcuts
        const personaMatch = trimmedInput.match(/^(?:switch|change|set)\s+(?:your\s+)?(?:persona|mode)\s+(?:to\s+)?(.+?)[.!?]*$/i);
        if (personaMatch && personaMatch[1]) {
            const pid = resolvePersonaId(personaMatch[1]);
            const reply = pid
                ? (() => {
                    const latest = loadConfig();
                    latest.persona = pid;
                    saveConfig(latest);
                    return `Switched persona to "${pid}", Sir.`;
                })()
                : `Unknown persona "${personaMatch[1]}". Available: ${listPersonas().map(p => p.id).join(', ')}.`;
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: reply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(reply, path.join(audioDir, audioFile));
            res.json({ text: reply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }
        if (/^(?:news\s+(?:digest|briefing)|rss\s+(?:digest|news)|check\s+(?:my\s+)?rss)[.!?]*$/i.test(trimmedInput)) {
            const rss = await fetchRssDigest(config.rss_feeds || []);
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: rss.text });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(rss.text, path.join(audioDir, audioFile));
            res.json({ text: rss.text, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Direct Focus / Pomodoro timer shortcuts
        if (/^(?:stop|cancel|end)\s+(?:my\s+)?(?:focus|pomodoro)(?:\s+(?:session|timer))?[.!?]*$/i.test(trimmedInput)) {
            const stopReply = stopFocusSession();
            emitProgressEvent({ type: 'focus_update', focus: getFocusStatus() });
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: stopReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(stopReply, path.join(audioDir, audioFile));
            res.json({ text: stopReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }
        if (/^(?:focus|pomodoro)\s+status[.!?]*$/i.test(trimmedInput)) {
            const statusReply = getFocusStatus().text;
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: statusReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(statusReply, path.join(audioDir, audioFile));
            res.json({ text: statusReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }
        const focusStartMatch = trimmedInput.match(/^(?:start\s+(?:a\s+)?)?(?:(\d+)\s*(?:min|minute|minutes)\s+)?(?:focus|pomodoro)(?:\s+(?:session|timer))?(?:\s+(?:for|on)\s+(.+))?[.!?]*$/i);
        if (focusStartMatch && /\b(?:start|pomodoro|focus\s+session|focus\s+timer)\b/i.test(trimmedInput)) {
            const mins = focusStartMatch[1] ? Number(focusStartMatch[1]) : 25;
            const task = focusStartMatch[2] ? focusStartMatch[2].trim() : 'Deep work';
            const started = startFocusSession(mins, task);
            emitProgressEvent({ type: 'focus_update', focus: getFocusStatus() });
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: started.reply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            await generateSpeech(started.reply, path.join(audioDir, audioFile));
            res.json({ text: started.reply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Clipboard-to-AI contextual injection ("explain what I copied", "fix this error from clipboard")
        let effectiveUserInput = userInput;
        if (/\b(?:what\s+i\s+(?:just\s+)?copied|my\s+clipboard|from\s+(?:the\s+)?clipboard)\b/i.test(trimmedInput)
            && !/^(?:read|show|list|clear)\s+(?:my\s+)?clipboard/i.test(trimmedInput)) {
            const clipEntries = getClipboardHistoryEntries();
            const latestClip = clipEntries[0]?.text || await readClipboardText();
            if (latestClip && latestClip !== '(Clipboard is empty)') {
                effectiveUserInput = `${userInput}\n\n[Latest Clipboard Content]:\n${latestClip.slice(0, 3500)}`;
            }
        }

        // Direct LM Studio model listing/switching shortcuts
        if (/^(?:list|show|what)\s+(?:lm\s*studio\s+)?models(?:\s+are\s+available)?[.!?]*$/i.test(trimmedInput)) {
            const listed = await listLmStudioModels(config);
            const modelReply = listed.error
                ? `Could not reach LM Studio at ${listed.baseUrl}: ${listed.error}`
                : listed.models.length === 0
                    ? `No models are currently listed at ${listed.baseUrl}, Sir.`
                    : `Available LM Studio models:\n${listed.models.map(m => `${m === listed.current ? '👉 ' : '• '}${m}`).join('\n')}\n\nActive model: ${listed.current}`;
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: modelReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(modelReply, audioPath);
            res.json({ text: modelReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        const switchModelMatch = trimmedInput.match(/^(?:switch|change)\s+(?:the\s+)?model\s+to\s+(.+?)[.!?]*$/i);
        if (switchModelMatch && switchModelMatch[1]) {
            const switchReply = await switchLmStudioModel(config, switchModelMatch[1], (newModel) => {
                const latestCfg = loadConfig();
                latestCfg.model = newModel;
                saveConfig(latestCfg);
            });
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: switchReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(switchReply, audioPath);
            res.json({ text: switchReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }

        // Direct reminder shortcuts ("remind me in 10 minutes to ...", "list reminders", "cancel reminder ...")
        if (/^(?:list|show|what are my)\s+reminders?[.!?]*$/i.test(trimmedInput)) {
            const listReply = listRemindersText();
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: listReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(listReply, audioPath);
            res.json({ text: listReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }
        const cancelRemMatch = trimmedInput.match(/^(?:cancel|delete|clear)\s+reminders?\s+(.+?)[.!?]*$/i);
        if (cancelRemMatch && cancelRemMatch[1]) {
            const cancelReply = cancelReminder(cancelRemMatch[1]);
            chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: cancelReply });
            pruneChatHistory();
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(cancelReply, audioPath);
            res.json({ text: cancelReply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
            return;
        }
        const remindMatch = trimmedInput.match(/^remind\s+me\s+(?:in\s+.+?\s+to\s+(.+)|(?:every\s+day|daily)\s+(?:at\s+.+?\s+)?to\s+(.+))$/i);
        if (remindMatch) {
            const delaySec = parseDelaySeconds(trimmedInput) ?? undefined;
            const dailyTime = /\b(?:every\s+day|daily)\b/i.test(trimmedInput) ? (parseDailyTime24h(trimmedInput) ?? undefined) : undefined;
            const remMsg = (remindMatch[1] || remindMatch[2] || trimmedInput).trim();
            if (delaySec || dailyTime) {
                const { reply } = createReminder({ message: remMsg, delaySeconds: delaySec, dailyTime });
                chatHistory.push({ role: 'user', content: userInput }, { role: 'assistant', content: reply });
                pruneChatHistory();
                const audioFile = `response_${Date.now()}.wav`;
                const audioPath = path.join(audioDir, audioFile);
                await generateSpeech(reply, audioPath);
                res.json({ text: reply, audioUrl: `/audio/${audioFile}`, screenshotUrl: null, screenshotPath: null, weatherCard: null, recording: isInputRecordingActive() });
                return;
            }
        }

        await compactChatHistoryIfNeeded(config);

        const forceDirectAnswer = isVisualQuery(userInput) || isWatchingSummaryQuery(userInput) || isCasualAcknowledgment(userInput);
        const isSpotifyRetry = isDissatisfactionQuery(userInput) && hasRecentSpotifyActivity();
        const isOpenSpotifyAndPlay = /\b(?:open|launch|start)\s+spotify\b.*\bplay\b/i.test(userInput);
        const isUIClickRetry = isDissatisfactionQuery(userInput) && hasRecentUIClickActivity();
        const freshRecentTools = recentToolHistory.filter(t => Date.now() - t.timestamp < 5 * 60 * 1000);
        const isRecoveryTurn = !forceDirectAnswer && !isSpotifyRetry && !isUIClickRetry
            && isDissatisfactionQuery(userInput)
            && freshRecentTools.length > 0;

        let toolChoice: any = "auto";
        let forcedToolNames: string[] | null = null;
        if (forceDirectAnswer) toolChoice = "none";
        else if (isSpotifyRetry || isOpenSpotifyAndPlay) forcedToolNames = ["spotify_play"];
        else if (isUIClickRetry) forcedToolNames = ["inspect_ui_elements"];
        else if (isFreshClickIntent(userInput)) forcedToolNames = ["click_element"];

        // Compute relevant tool groups; if no keyword matched and not forced, use LM Studio's
        // structured JSON router for a quick intent classification before loading tool schemas.
        let activeGroups = computeActiveToolGroups(userInput);
        if (lastPageLinks && lastPageLinks.links.length > 0 && (Date.now() - lastPageLinks.timestamp < 5 * 60 * 1000)
            && /^(?:yes|yeah|sure|tell me|more|details|read|open|pull)\b/i.test(trimmedInput)) {
            activeGroups.add('web');
        }
        if (isRecoveryTurn) {
            for (const t of freshRecentTools.slice(-3)) {
                for (const g of getGroupsForToolName(t.toolName)) activeGroups.add(g);
            }
            activeGroups.add('ui_automation');
            activeGroups.add('dev');
            activeGroups.add('web');
        }
        if (!forceDirectAnswer && !forcedToolNames && activeGroups.size === 0) {
            emitProgressEvent({ type: 'status', text: 'Routing intent...' });
            const routed = await routeIntentWithLmStudio(config, userInput, turnAbortController.signal);
            if (routed) {
                console.log(chalk.dim(`[Intent Router]: domain=${routed.domain}, needs_tools=${routed.needs_tools}`));
                if (!routed.needs_tools && routed.domain === 'chat') {
                    toolChoice = "none";
                } else {
                    activeGroups = computeActiveToolGroups(userInput, routed.domain);
                }
            }
        }

        const toolAwarePrompt = await buildSystemPromptWithMemory(config, effectiveUserInput, activeGroups, isRecoveryTurn);
        const recoverySeedSignatures = isRecoveryTurn
            ? new Set(freshRecentTools.slice(-3).map(t => t.argsKey))
            : new Set<string>();
        const userMessagePayload = await buildUserMessagePayload(effectiveUserInput);
        const hasImageAttached = Array.isArray(userMessagePayload?.content);

        const allTools = getToolDefinitions();
        const toolsForRequest = forcedToolNames
            ? allTools.filter((t: any) => forcedToolNames!.includes(t.function?.name))
            : toolChoice === "none"
                ? []
                : selectRelevantTools(userInput, allTools, activeGroups);
        if (forcedToolNames) toolChoice = "required";

        const chosenModel = selectModelForTurn(config, {
            needsVision: hasImageAttached,
            isCoding: activeGroups.has('dev'),
            isSimpleChat: toolChoice === "none" && !hasImageAttached
        });

        emitProgressEvent({ type: 'status', text: `Thinking (${chosenModel})...` });
        const llmCallStartedAt = Date.now();
        const chatTts = createSentenceTtsStreamer(config.stream !== false && sseClients.size > 0);

        const llmRes = await callLmStudioChat(config, {
            model: chosenModel,
            messages: [{ role: 'system', content: toolAwarePrompt }, ...chatHistory, userMessagePayload],
            tools: toolsForRequest,
            tool_choice: toolChoice,
            max_tokens: toolsForRequest.length > 0 ? 1200 : 1536,
            stream: config.stream !== false,
            signal: turnAbortController.signal,
            onToken: (delta) => {
                emitProgressEvent({ type: 'token', delta });
                chatTts.push(delta);
            },
            onToolCallDelta: () => chatTts.abort()
        });
        const llmCallMs = Date.now() - llmCallStartedAt;

        const message = llmRes.message;
        if (isRunawayReasoning(llmRes.finish_reason, message)) {
            chatTts.abort();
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
        let cards: IRichCards | null = null;
        let alreadyStreamedAudio = false;

        const hasNativeToolCalls = Array.isArray(message.tool_calls) && message.tool_calls.length > 0;
        const textToolCall = !hasNativeToolCalls && typeof message.content === 'string'
            ? extractTextToolCall(message.content)
            : null;

        let toolPhaseMs = 0;
        if (hasNativeToolCalls) {
            chatTts.abort();
            const toolPhaseStartedAt = Date.now();
            const toolResult = await handleToolCalls(message, userInput, config, 0, [], activeGroups, turnAbortController.signal, recoverySeedSignatures, isRecoveryTurn);
            toolPhaseMs = Date.now() - toolPhaseStartedAt;
            responseText = toolResult.text;
            alreadyStreamedAudio = Boolean(toolResult.streamedAudio);
            screenshotUrl = toolResult.screenshotUrl || null;
            screenshotPath = toolResult.screenshotPath || null;
            weatherCard = toolResult.weatherCard || null;
            cards = toolResult.cards || null;
        } else if (textToolCall) {
            chatTts.abort();
            const toolMessage = {
                tool_calls: [{
                    id: `text-tool-${Date.now()}`,
                    type: 'function',
                    function: textToolCall
                }],
                content: ''
            };
            const toolPhaseStartedAt = Date.now();
            const toolResult = await handleToolCalls(toolMessage, userInput, config, 0, [], activeGroups, turnAbortController.signal, recoverySeedSignatures, isRecoveryTurn);
            toolPhaseMs = Date.now() - toolPhaseStartedAt;
            responseText = toolResult.text;
            alreadyStreamedAudio = Boolean(toolResult.streamedAudio);
            screenshotUrl = toolResult.screenshotUrl || null;
            screenshotPath = toolResult.screenshotPath || null;
            weatherCard = toolResult.weatherCard || null;
            cards = toolResult.cards || null;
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
            alreadyStreamedAudio = await chatTts.flush();
        }
        
        if (turnAbortController.signal.aborted) {
            chatTts.abort();
            const abortedTiming = {
                totalMs: Date.now() - requestStartedAt,
                llmMs: llmCallMs,
                toolMs: toolPhaseMs,
                ttsMs: 0,
                model: chosenModel
            };
            emitProgressEvent({ type: 'done', aborted: true, timing: abortedTiming });
            res.json({ text: 'Generation stopped, Sir.', aborted: true, audioUrl: null, timing: abortedTiming, recording: isInputRecordingActive() });
            return;
        }

        responseText = responseText.trim() || "Operational, Sir.";
        console.log(chalk.cyan(`[JARVIS]: ${responseText}`));

        let finalAudioUrl: string | null = null;
        let ttsMs = 0;
        const ttsStartedAt = Date.now();

        if (alreadyStreamedAudio) {
            ttsMs = Date.now() - ttsStartedAt;
        } else {
            emitProgressEvent({ type: 'status', text: 'Generating voice...' });
            const audioFile = `response_${Date.now()}.wav`;
            const audioPath = path.join(audioDir, audioFile);
            await generateSpeech(responseText, audioPath);
            ttsMs = Date.now() - ttsStartedAt;
            finalAudioUrl = `/audio/${audioFile}`;
        }

        if (!screenshotUrl) {
            const screenMatch = responseText.match(/\/audio\/(screen_\d+\.png)/);
            if (screenMatch) screenshotUrl = `/audio/${screenMatch[1]}`;
        }

        const totalMs = Date.now() - requestStartedAt;
        const timing = { totalMs, llmMs: llmCallMs, toolMs: toolPhaseMs, ttsMs, model: chosenModel };
        emitProgressEvent({ type: 'done', timing });
        console.log(chalk.dim(`[Timing]: total ${totalMs}ms — llm-call ${llmCallMs}ms, tool-phase ${toolPhaseMs}ms, tts ${ttsMs}ms`));
        res.json({ text: responseText, audioUrl: finalAudioUrl, streamedAudio: alreadyStreamedAudio, screenshotUrl, screenshotPath, weatherCard, cards, timing, recording: isInputRecordingActive() });
    } catch (error: any) {
        if (turnAbortController.signal.aborted || isAbortError(error)) {
            const abortedTiming = {
                totalMs: Date.now() - requestStartedAt,
                llmMs: 0,
                toolMs: 0,
                ttsMs: 0,
                model: config.model
            };
            emitProgressEvent({ type: 'done', aborted: true, timing: abortedTiming });
            res.json({ text: 'Generation stopped, Sir.', aborted: true, audioUrl: null, timing: abortedTiming, recording: isInputRecordingActive() });
            return;
        }
        console.error(chalk.red(`[Error]: ${error.message}`));
        res.status(500).json({ error: error.message });
    } finally {
        if (activeChatAbortController === turnAbortController) {
            activeChatAbortController = null;
        }
    }
});

// Cleanup stale temp audio/screenshot artifacts on startup & hourly (preserves audio/cache/)
try {
    const cleaned = cleanupTempMediaFiles(audioDir, 60 * 60 * 1000);
    if (cleaned.deleted > 0) {
        console.log(chalk.dim(`[Cleanup]: Removed ${cleaned.deleted} stale temp media file(s), freed ${(cleaned.bytesFreed / (1024 * 1024)).toFixed(1)} MB.`));
    }
} catch {}
setInterval(() => {
    try { cleanupTempMediaFiles(audioDir, 60 * 60 * 1000); } catch {}
}, 60 * 60 * 1000);

// Background clipboard ring-buffer sampler (lightweight, keeps last 20 unique copies)
setInterval(() => {
    pollClipboardSnapshot().catch(() => {});
}, 4000);

function syncTelegramBridge(): void {
    startTelegramBridge({
        getToken: () => loadConfig().telegram_bot_token,
        getAllowedChatId: () => loadConfig().telegram_allowed_chat_id,
        onMessage: async (text) => {
            const res = await axios.post(`http://127.0.0.1:${PORT}/api/chat`, { message: text }, { timeout: 60000 });
            return String(res.data?.text || 'Operational, Sir.');
        },
        onLog: (msg) => console.log(chalk.cyan(msg))
    });
}

let lastSeenOpenApps = new Set<string>();

// Background reminder, scheduled-skill, focus-timer, routine-triggers, upcoming-calendar & system-health ticker
setInterval(async () => {
    try {
        const cfg = loadConfig();
        const focusDone = popFocusCompletion();
        if (focusDone) {
            pushNotification('Focus Timer', focusDone.message);
            let focusAudioUrl: string | null = null;
            try {
                const audioFile = `focus_${Date.now()}.wav`;
                await generateSpeech(focusDone.message, path.join(audioDir, audioFile));
                focusAudioUrl = `/audio/${audioFile}`;
            } catch {}
            emitProgressEvent({ type: 'focus_update', focus: getFocusStatus() });
            emitProgressEvent({ type: 'notification', title: 'Focus Timer', message: focusDone.message, audioUrl: focusAudioUrl });
            console.log(chalk.magenta(`[Focus Timer]: ${focusDone.message}`));
        }

        // Event-driven routine triggers + system alerts (single consolidated PowerShell snapshot)
        const activeTriggers = loadTriggers().filter(t => t.enabled);
        const needsAppList = activeTriggers.some(t => t.type === 'app_launched');
        const needTelemetry = activeTriggers.length > 0 || cfg.proactive_alerts !== false;
        const telemetry = needTelemetry ? await getFastTelemetrySnapshot(needsAppList) : null;

        if (activeTriggers.length > 0 && telemetry) {
            let newlyOpenedApps: string[] = [];
            if (needsAppList) {
                const currentSet = new Set(telemetry.openProcesses);
                if (lastSeenOpenApps.size > 0) {
                    newlyOpenedApps = [...currentSet].filter(p => !lastSeenOpenApps.has(p));
                }
                lastSeenOpenApps = currentSet;
            }

            const firedTriggers = evaluateTriggers({
                ramUsedPct: telemetry.ramUsedPct,
                batteryPct: telemetry.batteryPct,
                isCharging: telemetry.isCharging,
                newlyOpenedApps
            });
            for (const ft of firedTriggers) {
                const out = await executeRunRoutine({ action: 'run', name: ft.routineName }, cfg);
                const msg = `Trigger "${ft.trigger.name}" ran routine "${ft.routineName}".`;
                pushNotification('Automation Trigger', msg);
                emitProgressEvent({ type: 'notification', title: 'Automation Trigger', message: `${msg}\n${out.slice(0, 200)}` });
                console.log(chalk.cyan(`[Trigger]: ${msg}`));
            }
        }

        const due = popDueReminders();
        for (const rem of due) {
            let alertMsg = rem.message;
            if (rem.skillName) {
                const skillOut = await executeRunSkill({ name: rem.skillName });
                alertMsg = `${rem.message} — ${skillOut}`;
            }
            pushNotification('Reminder', alertMsg);
            let alertAudioUrl: string | null = null;
            try {
                const audioFile = `reminder_${Date.now()}.wav`;
                await generateSpeech(`Reminder, Sir: ${rem.message}`, path.join(audioDir, audioFile));
                alertAudioUrl = `/audio/${audioFile}`;
            } catch {}
            emitProgressEvent({ type: 'notification', title: 'Reminder', message: alertMsg, audioUrl: alertAudioUrl });
            console.log(chalk.magenta(`[Reminder]: ${alertMsg}`));
        }

        if (cfg.proactive_alerts !== false) {
            const upcoming = await popUpcomingCalendarAlerts(10, cfg.calendar_ics_url, Date.now(), getGoogleCalendarConfig(cfg));
            for (const ev of upcoming) {
                const msg = ev.minutesAway <= 1
                    ? `"${ev.title}" is starting now (${ev.startTime}), Sir.`
                    : `"${ev.title}" starts in ${ev.minutesAway} minutes (${ev.startTime}), Sir.`;
                pushNotification('Calendar Alert', msg);
                let audioUrl: string | null = null;
                try {
                    const audioFile = `cal_${Date.now()}.wav`;
                    await generateSpeech(msg, path.join(audioDir, audioFile));
                    audioUrl = `/audio/${audioFile}`;
                } catch {}
                emitProgressEvent({ type: 'notification', title: 'Calendar Alert', message: msg, audioUrl });
                console.log(chalk.magenta(`[Calendar Alert]: ${msg}`));
            }

            const sysAlerts = await checkSystemAlertConditions(15 * 60 * 1000, telemetry || undefined);
            for (const alertText of sysAlerts) {
                pushNotification('System Alert', alertText);
                let audioUrl: string | null = null;
                try {
                    const audioFile = `sys_${Date.now()}.wav`;
                    await generateSpeech(`System notice, Sir: ${alertText}`, path.join(audioDir, audioFile));
                    audioUrl = `/audio/${audioFile}`;
                } catch {}
                emitProgressEvent({ type: 'notification', title: 'System Alert', message: alertText, audioUrl });
                console.log(chalk.yellow(`[System Alert]: ${alertText}`));
            }
        }
    } catch {}
}, 15000);

// Never leave child processes running as orphans across restarts.
process.on('exit', () => { stopInputRecording(); stopPiperWorker(); });
process.on('SIGINT', () => { stopInputRecording(); stopPiperWorker(); process.exit(0); });

app.listen(PORT, () => {
    console.log(chalk.bold.green(`🌐 JARVIS running at http://localhost:${PORT} (Mobile: /mobile)`));
    syncTelegramBridge();
});
