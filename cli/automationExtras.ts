import * as fs from 'fs';
import * as path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';

const execPromise = promisify(exec);

export interface IReminderItem {
    id: string;
    message: string;
    triggerAt: number;
    dailyTime?: string | undefined; // "HH:MM" 24h for daily recurring reminders
    skillName?: string | undefined;
    createdAt: string;
}

const BASE_DIR = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
const REMINDERS_FILE = path.join(BASE_DIR, 'jarvis_reminders.json');

export function loadReminders(): IReminderItem[] {
    try {
        if (!fs.existsSync(REMINDERS_FILE)) return [];
        const raw = fs.readFileSync(REMINDERS_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function saveReminders(items: IReminderItem[]): void {
    fs.writeFileSync(REMINDERS_FILE, JSON.stringify(items, null, 2), 'utf8');
}

export function parseDelaySeconds(text: string): number | null {
    const match = text.match(/\bin\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\b/i);
    if (!match) return null;
    const val = parseFloat(match[1]);
    if (!Number.isFinite(val) || val <= 0) return null;
    const unit = match[2].toLowerCase();
    if (unit.startsWith('h')) return Math.round(val * 3600);
    if (unit.startsWith('m')) return Math.round(val * 60);
    return Math.round(val);
}

export function parseDailyTime24h(text: string): string | null {
    const match = text.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
    if (!match) return null;
    let hour = parseInt(match[1], 10);
    const minute = match[2] ? parseInt(match[2], 10) : 0;
    const meridiem = match[3]?.toLowerCase();
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function nextOccurrenceTimestamp(hhmm: string, fromNow = Date.now()): number {
    const [h, m] = hhmm.split(':').map(Number);
    const d = new Date(fromNow);
    d.setHours(h, m, 0, 0);
    if (d.getTime() <= fromNow) {
        d.setDate(d.getDate() + 1);
    }
    return d.getTime();
}

export function createReminder(options: {
    message: string;
    delaySeconds?: number | undefined;
    dailyTime?: string | undefined;
    skillName?: string | undefined;
}): { item: IReminderItem; reply: string } {
    const cleanMsg = options.message.trim() || (options.skillName ? `Run skill ${options.skillName}` : 'Reminder');
    const items = loadReminders();

    let triggerAt = Date.now() + 60 * 1000;
    let dailyTime: string | undefined;

    if (options.dailyTime && /^\d{2}:\d{2}$/.test(options.dailyTime)) {
        dailyTime = options.dailyTime;
        triggerAt = nextOccurrenceTimestamp(dailyTime);
    } else if (typeof options.delaySeconds === 'number' && options.delaySeconds > 0) {
        triggerAt = Date.now() + options.delaySeconds * 1000;
    }

    const item: IReminderItem = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        message: cleanMsg,
        triggerAt,
        ...(dailyTime ? { dailyTime } : {}),
        ...(options.skillName ? { skillName: options.skillName } : {}),
        createdAt: new Date().toISOString()
    };

    items.push(item);
    saveReminders(items);

    const whenStr = dailyTime
        ? `daily at ${dailyTime}`
        : `at ${new Date(triggerAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    return {
        item,
        reply: `Reminder set (${whenStr}): "${cleanMsg}", Sir.`
    };
}

export function listRemindersText(): string {
    const items = loadReminders();
    if (items.length === 0) return 'You have no active reminders or scheduled tasks, Sir.';
    return 'Active reminders:\n' + items.map((r, i) => {
        const when = r.dailyTime
            ? `daily at ${r.dailyTime}`
            : new Date(r.triggerAt).toLocaleString([], { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' });
        return `${i + 1}. "${r.message}" — ${when}${r.skillName ? ` (skill: ${r.skillName})` : ''}`;
    }).join('\n');
}

export function cancelReminder(target: string): string {
    const clean = target.trim().toLowerCase();
    const items = loadReminders();
    if (items.length === 0) return 'You have no reminders to cancel, Sir.';

    if (clean === 'all') {
        saveReminders([]);
        return 'Cleared all active reminders, Sir.';
    }

    const idxNum = Number(clean);
    let removed: IReminderItem | undefined;
    let remaining: IReminderItem[];

    if (Number.isFinite(idxNum) && idxNum >= 1 && idxNum <= items.length) {
        removed = items[idxNum - 1];
        remaining = items.filter((_, i) => i !== idxNum - 1);
    } else {
        remaining = items.filter(r => {
            const match = r.id === clean || r.message.toLowerCase().includes(clean);
            if (match && !removed) removed = r;
            return !match;
        });
    }

    if (!removed) return `I couldn't find a reminder matching "${target}", Sir.`;
    saveReminders(remaining);
    return `Cancelled reminder "${removed.message}", Sir.`;
}

export function popDueReminders(now = Date.now()): IReminderItem[] {
    const items = loadReminders();
    if (items.length === 0) return [];

    const due: IReminderItem[] = [];
    const nextList: IReminderItem[] = [];

    for (const item of items) {
        if (item.triggerAt <= now) {
            due.push(item);
            if (item.dailyTime) {
                nextList.push({
                    ...item,
                    triggerAt: nextOccurrenceTimestamp(item.dailyTime, now + 60_000)
                });
            }
        } else {
            nextList.push(item);
        }
    }

    if (due.length > 0) {
        saveReminders(nextList);
    }
    return due;
}

export interface IClipboardEntry {
    text: string;
    capturedAt: number;
}

const MAX_CLIPBOARD_HISTORY = 20;
const CLIPBOARD_FILE = path.join(BASE_DIR, 'jarvis_clipboard_history.json');
const TODOS_FILE = path.join(BASE_DIR, 'jarvis_todos.json');
const FOCUS_STATS_FILE = path.join(BASE_DIR, 'jarvis_focus_stats.json');

let persistClipboardEnabled = true;

export function setClipboardPersistenceEnabled(enabled: boolean): void {
    persistClipboardEnabled = enabled;
}

function loadPersistedClipboard(): IClipboardEntry[] {
    try {
        if (!fs.existsSync(CLIPBOARD_FILE)) return [];
        const parsed = JSON.parse(fs.readFileSync(CLIPBOARD_FILE, 'utf8'));
        return Array.isArray(parsed) ? parsed.slice(0, MAX_CLIPBOARD_HISTORY) : [];
    } catch {
        return [];
    }
}

function savePersistedClipboard(): void {
    if (!persistClipboardEnabled) return;
    try {
        fs.writeFileSync(CLIPBOARD_FILE, JSON.stringify(clipboardHistory.slice(0, MAX_CLIPBOARD_HISTORY), null, 2), 'utf8');
    } catch {}
}

const clipboardHistory: IClipboardEntry[] = loadPersistedClipboard();

export function recordClipboardEntry(text: string, capturedAt = Date.now()): boolean {
    const clean = text.trim();
    if (!clean) return false;
    const clipped = clean.slice(0, 4000);
    if (clipboardHistory.length > 0 && clipboardHistory[0].text === clipped) {
        return false;
    }
    const dupIdx = clipboardHistory.findIndex(e => e.text === clipped);
    if (dupIdx !== -1) clipboardHistory.splice(dupIdx, 1);
    clipboardHistory.unshift({ text: clipped, capturedAt });
    if (clipboardHistory.length > MAX_CLIPBOARD_HISTORY) clipboardHistory.length = MAX_CLIPBOARD_HISTORY;
    savePersistedClipboard();
    return true;
}

export function clearClipboardHistory(): void {
    clipboardHistory.length = 0;
    try {
        if (fs.existsSync(CLIPBOARD_FILE)) fs.unlinkSync(CLIPBOARD_FILE);
    } catch {}
}

export function searchClipboardHistory(query: string, limit = 10): IClipboardEntry[] {
    const q = query.trim().toLowerCase();
    const pool = q ? clipboardHistory.filter(e => e.text.toLowerCase().includes(q)) : clipboardHistory;
    return pool.slice(0, Math.max(1, Math.min(limit, MAX_CLIPBOARD_HISTORY)));
}

export function getClipboardHistoryEntries(): IClipboardEntry[] {
    return [...clipboardHistory];
}

export async function pollClipboardSnapshot(): Promise<void> {
    try {
        const { stdout } = await execPromise('powershell -NoProfile -Command "Get-Clipboard -Raw"', { windowsHide: true, timeout: 3000 });
        if (stdout && stdout.trim()) recordClipboardEntry(stdout);
    } catch {}
}

export function getClipboardHistoryText(limit = 10, query?: string): string {
    const entries = query
        ? searchClipboardHistory(query, limit)
        : clipboardHistory.slice(0, Math.max(1, Math.min(limit, MAX_CLIPBOARD_HISTORY)));
    if (entries.length === 0) {
        return query ? `No clipboard items matching "${query}", Sir.` : 'Clipboard history is empty right now, Sir.';
    }
    return `Recent clipboard items (${entries.length}):\n` + entries.map((e, i) => {
        const agoSec = Math.max(0, Math.round((Date.now() - e.capturedAt) / 1000));
        const agoLabel = agoSec < 60 ? `${agoSec}s ago` : `${Math.round(agoSec / 60)}m ago`;
        const preview = e.text.replace(/\s+/g, ' ').slice(0, 110);
        return `${i + 1}. [${agoLabel}] ${preview}${e.text.length > 110 ? '...' : ''}`;
    }).join('\n');
}

export async function restoreClipboardHistoryItem(indexOneBased: number): Promise<string> {
    if (!Number.isFinite(indexOneBased) || indexOneBased < 1 || indexOneBased > clipboardHistory.length) {
        return `Invalid clipboard history index ${indexOneBased} (have ${clipboardHistory.length} items), Sir.`;
    }
    const entry = clipboardHistory[Math.floor(indexOneBased) - 1];
    await writeClipboardText(entry.text);
    const preview = entry.text.replace(/\s+/g, ' ').slice(0, 90);
    return `Restored clipboard item #${Math.floor(indexOneBased)} ("${preview}${entry.text.length > 90 ? '...' : ''}"), Sir.`;
}

export async function readClipboardText(): Promise<string> {
    try {
        const { stdout } = await execPromise('powershell -NoProfile -Command "Get-Clipboard -Raw"', { windowsHide: true, timeout: 5000 });
        const text = stdout.trim();
        if (text) recordClipboardEntry(text);
        return text ? text.slice(0, 4000) : '(Clipboard is empty)';
    } catch (e: any) {
        return `Could not read clipboard: ${e.message}`;
    }
}

export async function writeClipboardText(text: string): Promise<string> {
    try {
        const escaped = text.replace(/'/g, "''");
        await execPromise(`powershell -NoProfile -Command "Set-Clipboard -Value '${escaped}'"`, { windowsHide: true, timeout: 5000 });
        recordClipboardEntry(text);
        return `Copied ${text.length} characters to your clipboard, Sir.`;
    } catch (e: any) {
        return `Could not write to clipboard: ${e.message}`;
    }
}

const DANGEROUS_COMMAND_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
    { pattern: /\b(?:Remove-Item|rm|del|erase|rmdir|rd)\b[^\n]*(?:-Recurse|-Force|\/s|\/q|\*)/i, reason: 'recursive or forced file deletion' },
    { pattern: /\bFormat-(?:Volume|Disk)\b|\bdiskpart\b/i, reason: 'disk/volume formatting' },
    { pattern: /\b(?:Stop-Process|taskkill)\b/i, reason: 'killing running processes' },
    { pattern: /\b(?:Stop-Computer|Restart-Computer|shutdown)\b/i, reason: 'system shutdown or restart' },
    { pattern: /\bgit\s+(?:reset\s+--hard|clean\s+-fd|push\s+(?:--force|-f))\b/i, reason: 'destructive git operation' },
    { pattern: /\breg\s+delete\b/i, reason: 'Windows registry deletion' }
];

export function isDangerousCommand(command: string): string | null {
    for (const rule of DANGEROUS_COMMAND_PATTERNS) {
        if (rule.pattern.test(command)) return rule.reason;
    }
    return null;
}

// --- Persistent Todo List ---
export interface ITodoItem {
    id: string;
    content: string;
    status: 'pending' | 'completed';
    createdAt?: string | undefined;
}

export function loadTodos(): ITodoItem[] {
    try {
        if (!fs.existsSync(TODOS_FILE)) return [];
        const parsed = JSON.parse(fs.readFileSync(TODOS_FILE, 'utf8'));
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function saveTodos(items: ITodoItem[]): void {
    fs.writeFileSync(TODOS_FILE, JSON.stringify(items, null, 2), 'utf8');
}

export function addTodo(content: string): { item: ITodoItem; reply: string } {
    const clean = content.trim();
    if (!clean) throw new Error('Todo content cannot be empty.');
    const items = loadTodos();
    const item: ITodoItem = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        content: clean,
        status: 'pending',
        createdAt: new Date().toISOString()
    };
    items.push(item);
    saveTodos(items);
    return { item, reply: `Added todo: "${clean}", Sir.` };
}

export function toggleTodo(target: string, forceStatus?: 'pending' | 'completed'): string {
    const clean = target.trim().toLowerCase();
    const items = loadTodos();
    const idxNum = Number(clean);
    let matched: ITodoItem | undefined;

    if (Number.isFinite(idxNum) && idxNum >= 1 && idxNum <= items.length) {
        matched = items[idxNum - 1];
    } else {
        matched = items.find(t => t.id === target.trim() || t.content.toLowerCase().includes(clean));
    }

    if (!matched) return `Couldn't find a todo matching "${target}", Sir.`;
    matched.status = forceStatus || (matched.status === 'completed' ? 'pending' : 'completed');
    saveTodos(items);
    return `Marked todo "${matched.content}" as ${matched.status}, Sir.`;
}

export function deleteTodo(target: string): string {
    const clean = target.trim().toLowerCase();
    const items = loadTodos();
    if (clean === 'completed') {
        const remaining = items.filter(t => t.status !== 'completed');
        saveTodos(remaining);
        return `Cleared ${items.length - remaining.length} completed todo(s), Sir.`;
    }
    if (clean === 'all') {
        saveTodos([]);
        return 'Cleared all todos, Sir.';
    }
    const idxNum = Number(clean);
    let removed: ITodoItem | undefined;
    let remaining: ITodoItem[];

    if (Number.isFinite(idxNum) && idxNum >= 1 && idxNum <= items.length) {
        removed = items[idxNum - 1];
        remaining = items.filter((_, i) => i !== idxNum - 1);
    } else {
        remaining = items.filter(t => {
            const match = t.id === target.trim() || t.content.toLowerCase().includes(clean);
            if (match && !removed) removed = t;
            return !match;
        });
    }
    if (!removed) return `Couldn't find a todo matching "${target}", Sir.`;
    saveTodos(remaining);
    return `Deleted todo "${removed.content}", Sir.`;
}

export function listTodosText(): string {
    const items = loadTodos();
    if (items.length === 0) return 'Your todo list is empty, Sir.';
    return `Todos (${items.filter(t => t.status !== 'completed').length} pending / ${items.length} total):\n` +
        items.map((t, i) => `${i + 1}. [${t.status === 'completed' ? 'x' : ' '}] ${t.content}`).join('\n');
}

// --- Focus / Pomodoro Timer ---
export interface IFocusSessionState {
    active: boolean;
    phase: 'focus' | 'break';
    task: string;
    durationMinutes: number;
    startedAt: number;
    endsAt: number;
}

export interface IFocusStats {
    completedSessions: number;
    totalFocusMinutes: number;
    lastCompletedAt?: string | undefined;
}

let activeFocusSession: IFocusSessionState | null = null;

export function loadFocusStats(): IFocusStats {
    try {
        if (!fs.existsSync(FOCUS_STATS_FILE)) return { completedSessions: 0, totalFocusMinutes: 0 };
        const parsed = JSON.parse(fs.readFileSync(FOCUS_STATS_FILE, 'utf8'));
        return {
            completedSessions: Number(parsed?.completedSessions) || 0,
            totalFocusMinutes: Number(parsed?.totalFocusMinutes) || 0,
            ...(parsed?.lastCompletedAt ? { lastCompletedAt: String(parsed.lastCompletedAt) } : {})
        };
    } catch {
        return { completedSessions: 0, totalFocusMinutes: 0 };
    }
}

function saveFocusStats(stats: IFocusStats): void {
    try {
        fs.writeFileSync(FOCUS_STATS_FILE, JSON.stringify(stats, null, 2), 'utf8');
    } catch {}
}

export function startFocusSession(minutes = 25, task = 'Deep work', phase: 'focus' | 'break' = 'focus'): { state: IFocusSessionState; reply: string } {
    const clamped = Math.max(1, Math.min(180, Math.round(minutes)));
    const now = Date.now();
    activeFocusSession = {
        active: true,
        phase,
        task: task.trim() || 'Deep work',
        durationMinutes: clamped,
        startedAt: now,
        endsAt: now + clamped * 60_000
    };
    const label = phase === 'break' ? 'break' : `focus session ("${activeFocusSession.task}")`;
    return {
        state: { ...activeFocusSession },
        reply: `Started a ${clamped}-minute ${label}. I'll notify you when time is up, Sir.`
    };
}

export function stopFocusSession(): string {
    if (!activeFocusSession) return 'No focus session is currently active, Sir.';
    const prev = activeFocusSession;
    activeFocusSession = null;
    return `Stopped your ${prev.phase} session ("${prev.task}"), Sir.`;
}

export function getFocusStatus(nowMs = Date.now()): { active: boolean; state: IFocusSessionState | null; remainingSeconds: number; stats: IFocusStats; text: string } {
    const stats = loadFocusStats();
    if (!activeFocusSession) {
        return {
            active: false,
            state: null,
            remainingSeconds: 0,
            stats,
            text: `No active focus session. Completed sessions: ${stats.completedSessions} (${stats.totalFocusMinutes} total focus minutes).`
        };
    }
    const remainingSeconds = Math.max(0, Math.ceil((activeFocusSession.endsAt - nowMs) / 1000));
    const mins = Math.floor(remainingSeconds / 60);
    const secs = remainingSeconds % 60;
    return {
        active: true,
        state: { ...activeFocusSession },
        remainingSeconds,
        stats,
        text: `Active ${activeFocusSession.phase} session: "${activeFocusSession.task}" — ${mins}m ${secs}s remaining.`
    };
}

export function popFocusCompletion(nowMs = Date.now()): { finished: IFocusSessionState; nextBreak?: IFocusSessionState; message: string } | null {
    if (!activeFocusSession || activeFocusSession.endsAt > nowMs) return null;
    const finished = activeFocusSession;
    activeFocusSession = null;

    if (finished.phase === 'focus') {
        const stats = loadFocusStats();
        stats.completedSessions += 1;
        stats.totalFocusMinutes += finished.durationMinutes;
        stats.lastCompletedAt = new Date(nowMs).toISOString();
        saveFocusStats(stats);
        const breakSession = startFocusSession(5, 'Break', 'break').state;
        return {
            finished,
            nextBreak: breakSession,
            message: `Focus session complete (${finished.durationMinutes}m on "${finished.task}"), Sir! Completed ${stats.completedSessions} sessions total. Starting a 5-minute break.`
        };
    }

    return {
        finished,
        message: `Your 5-minute break is over, Sir — ready for the next focus block whenever you are.`
    };
}
