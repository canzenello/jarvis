import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import axios from 'axios';

const execFilePromise = promisify(execFile);
const BASE_DIR = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
const WORKSPACES_FILE = path.join(BASE_DIR, 'jarvis_workspaces.json');
const WEBHOOKS_FILE = path.join(BASE_DIR, 'jarvis_webhooks.json');

export interface IWorkspacePreset {
    name: string;
    apps?: string[] | undefined;
    urls?: string[] | undefined;
    snapLeft?: string | undefined;
    snapRight?: string | undefined;
    spotifyQuery?: string | undefined;
    volume?: number | undefined;
}

export interface IWebhookAction {
    name: string;
    url: string;
    method?: 'GET' | 'POST' | undefined;
    headers?: Record<string, string> | undefined;
    body?: any;
}

const DEFAULT_WORKSPACES: Record<string, IWorkspacePreset> = {
    coding: {
        name: 'coding',
        apps: ['vscode', 'chrome'],
        snapLeft: 'Visual Studio Code',
        snapRight: 'Chrome',
        spotifyQuery: 'lofi coding beats',
        volume: 35
    },
    study: {
        name: 'study',
        apps: ['chrome'],
        spotifyQuery: 'deep focus ambient',
        volume: 30
    },
    chill: {
        name: 'chill',
        apps: ['spotify'],
        spotifyQuery: 'chill vibes',
        volume: 50
    }
};

export function loadWorkspacePresets(): Record<string, IWorkspacePreset> {
    try {
        if (!fs.existsSync(WORKSPACES_FILE)) return { ...DEFAULT_WORKSPACES };
        const parsed = JSON.parse(fs.readFileSync(WORKSPACES_FILE, 'utf8'));
        return parsed && typeof parsed === 'object' ? { ...DEFAULT_WORKSPACES, ...parsed } : { ...DEFAULT_WORKSPACES };
    } catch {
        return { ...DEFAULT_WORKSPACES };
    }
}

export function saveWorkspacePreset(preset: IWorkspacePreset): string {
    const key = preset.name.trim().toLowerCase();
    if (!key) throw new Error('Workspace name cannot be empty.');
    const existing = loadWorkspacePresets();
    existing[key] = { ...preset, name: key };
    fs.writeFileSync(WORKSPACES_FILE, JSON.stringify(existing, null, 2), 'utf8');
    return `Saved workspace mode "${key}", Sir.`;
}

export async function snapWindowSide(windowKeyword: string, side: 'left' | 'right' | 'maximize'): Promise<string> {
    const clean = windowKeyword.trim().replace(/'/g, "''");
    if (!clean) return 'Please specify which window to snap, Sir.';
    const psScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinSnap {
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$proc = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.MainWindowTitle -like '*${clean}*' -or $_.ProcessName -like '*${clean}*') } | Select-Object -First 1
if (-not $proc) { Write-Output "NOT_FOUND"; exit 0 }
$hwnd = $proc.MainWindowHandle
[WinSnap]::ShowWindow($hwnd, 9) | Out-Null
$side = '${side}'
if ($side -eq 'left') {
    [WinSnap]::MoveWindow($hwnd, $wa.Left, $wa.Top, [int]($wa.Width / 2), $wa.Height, $true) | Out-Null
} elseif ($side -eq 'right') {
    [WinSnap]::MoveWindow($hwnd, $wa.Left + [int]($wa.Width / 2), $wa.Top, [int]($wa.Width / 2), $wa.Height, $true) | Out-Null
} else {
    [WinSnap]::ShowWindow($hwnd, 3) | Out-Null
}
[WinSnap]::SetForegroundWindow($hwnd) | Out-Null
Write-Output ("SNAPPED:" + $proc.MainWindowTitle)
`;
    try {
        const { stdout } = await execFilePromise('powershell', ['-NoProfile', '-Command', psScript], { windowsHide: true, timeout: 7000 });
        const out = stdout.trim();
        if (out === 'NOT_FOUND') return `Couldn't find an open window matching "${windowKeyword}", Sir.`;
        return `Snapped "${out.replace(/^SNAPPED:/, '')}" to ${side}, Sir.`;
    } catch (e: any) {
        return `Failed to snap "${windowKeyword}": ${e.message}`;
    }
}

export function loadWebhooks(): Record<string, IWebhookAction> {
    try {
        if (!fs.existsSync(WEBHOOKS_FILE)) return {};
        const parsed = JSON.parse(fs.readFileSync(WEBHOOKS_FILE, 'utf8'));
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

export function saveWebhookAction(action: IWebhookAction): string {
    const key = action.name.trim().toLowerCase();
    if (!key) throw new Error('Webhook name cannot be empty.');
    if (!/^https?:\/\//i.test(action.url.trim())) throw new Error('Webhook URL must start with http:// or https://');
    const all = loadWebhooks();
    all[key] = { ...action, name: key, url: action.url.trim(), method: action.method || 'POST' };
    fs.writeFileSync(WEBHOOKS_FILE, JSON.stringify(all, null, 2), 'utf8');
    return `Saved webhook "${key}" -> ${all[key].url}, Sir.`;
}

export function listWebhooksText(): string {
    const all = Object.values(loadWebhooks());
    if (all.length === 0) {
        return 'No custom webhooks saved yet, Sir. Say "save webhook <name> <url>" or configure Home Assistant in Settings.';
    }
    return `Configured webhooks (${all.length}):\n` + all.map((w, i) => `${i + 1}. ${w.name} [${w.method || 'POST'}] -> ${w.url}`).join('\n');
}

export async function triggerWebhookOrSmartHome(
    targetName: string,
    homeAssistantConfig?: { url?: string | undefined; token?: string | undefined },
    payloadOverride?: any
): Promise<string> {
    const key = targetName.trim().toLowerCase();
    if (!key) return 'Tell me which smart home device, scene, or webhook to trigger, Sir.';

    const all = loadWebhooks();
    const matchedKey = Object.keys(all).find(k => k === key || key.includes(k) || k.includes(key));
    if (matchedKey) {
        const hook = all[matchedKey];
        const method = hook.method || 'POST';
        const res = await axios.request({
            url: hook.url,
            method,
            headers: hook.headers || { 'Content-Type': 'application/json' },
            data: method === 'POST' ? (payloadOverride ?? hook.body ?? { source: 'jarvis', action: matchedKey }) : undefined,
            timeout: 8000
        });
        return `Triggered "${matchedKey}" (HTTP ${res.status}), Sir.`;
    }

    // Optional Home Assistant REST fallback (e.g. "light.turn_on", "scene.turn_on", "notify.notify")
    if (homeAssistantConfig?.url && /^https?:\/\//i.test(homeAssistantConfig.url) && homeAssistantConfig.token) {
        const base = homeAssistantConfig.url.replace(/\/+$/, '');
        const isOff = /\b(?:off|disable|stop|dim)\b/i.test(key);
        const servicePath = /\b(?:notify|phone|alert|message)\b/i.test(key)
            ? 'notify/notify'
            : isOff ? 'light/turn_off' : 'light/turn_on';
        const body = servicePath === 'notify/notify'
            ? { message: typeof payloadOverride === 'string' ? payloadOverride : targetName }
            : (payloadOverride && typeof payloadOverride === 'object' ? payloadOverride : {});
        const res = await axios.post(`${base}/api/services/${servicePath}`, body, {
            headers: {
                Authorization: `Bearer ${homeAssistantConfig.token}`,
                'Content-Type': 'application/json'
            },
            timeout: 8000
        });
        return `Executed Home Assistant service "${servicePath}" (HTTP ${res.status}), Sir.`;
    }

    return `No webhook matched "${targetName}", and Home Assistant is not configured in Settings, Sir.`;
}

// --- Chained Multi-Step Routines ---
const ROUTINES_FILE = path.join(BASE_DIR, 'jarvis_routines.json');

export interface IRoutineStep {
    type: 'workspace' | 'spotify_play' | 'spotify_pause' | 'volume' | 'brightness' | 'briefing' | 'focus' | 'webhook' | 'lock';
    value?: string | number | undefined;
}

export interface IRoutinePreset {
    name: string;
    description?: string | undefined;
    steps: IRoutineStep[];
}

const DEFAULT_ROUTINES: Record<string, IRoutinePreset> = {
    morning_start: {
        name: 'morning_start',
        description: 'Activate coding workspace, read morning briefing, and start a 25m focus session',
        steps: [
            { type: 'workspace', value: 'coding' },
            { type: 'briefing' },
            { type: 'focus', value: 25 }
        ]
    },
    night_mode: {
        name: 'night_mode',
        description: 'Pause Spotify, lower volume to 20%, dim brightness to 25%, and trigger lights off webhook/Home Assistant if configured',
        steps: [
            { type: 'spotify_pause' },
            { type: 'volume', value: 20 },
            { type: 'brightness', value: 25 },
            { type: 'webhook', value: 'lights off' }
        ]
    },
    focus_time: {
        name: 'focus_time',
        description: 'Activate study workspace, set volume 30%, play deep focus music, and start 25m Pomodoro',
        steps: [
            { type: 'workspace', value: 'study' },
            { type: 'volume', value: 30 },
            { type: 'focus', value: 25 }
        ]
    }
};

export function loadRoutines(): Record<string, IRoutinePreset> {
    try {
        if (!fs.existsSync(ROUTINES_FILE)) return { ...DEFAULT_ROUTINES };
        const parsed = JSON.parse(fs.readFileSync(ROUTINES_FILE, 'utf8'));
        return parsed && typeof parsed === 'object' ? { ...DEFAULT_ROUTINES, ...parsed } : { ...DEFAULT_ROUTINES };
    } catch {
        return { ...DEFAULT_ROUTINES };
    }
}

export function saveRoutinePreset(routine: IRoutinePreset): string {
    const key = routine.name.trim().toLowerCase().replace(/\s+/g, '_');
    if (!key) throw new Error('Routine name cannot be empty.');
    const all = loadRoutines();
    all[key] = { ...routine, name: key };
    fs.writeFileSync(ROUTINES_FILE, JSON.stringify(all, null, 2), 'utf8');
    return `Saved routine "${key}" with ${routine.steps.length} step(s), Sir.`;
}

export function listRoutinesText(): string {
    const all = Object.values(loadRoutines());
    return `Available routines (${all.length}):\n` + all.map((r, i) =>
        `${i + 1}. ${r.name}${r.description ? ` — ${r.description}` : ''} (${r.steps.map(s => s.type).join(' -> ')})`
    ).join('\n');
}

// --- Event-Driven Routine Triggers ---
const TRIGGERS_FILE = path.join(BASE_DIR, 'jarvis_triggers.json');

export interface ITriggerRule {
    id: string;
    name: string;
    type: 'schedule' | 'battery_below' | 'ram_above' | 'app_launched';
    routineName: string;
    enabled: boolean;
    time?: string | undefined;          // "HH:MM" for schedule triggers
    days?: number[] | undefined;        // 0=Sun..6=Sat for schedule triggers
    threshold?: number | undefined;     // % for battery_below / ram_above
    appProcess?: string | undefined;    // process/window keyword for app_launched
    lastTriggeredDate?: string | undefined;
    lastTriggeredAt?: number | undefined;
}

export function loadTriggers(): ITriggerRule[] {
    try {
        if (!fs.existsSync(TRIGGERS_FILE)) return [];
        const parsed = JSON.parse(fs.readFileSync(TRIGGERS_FILE, 'utf8'));
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function saveTriggers(triggers: ITriggerRule[]): void {
    fs.writeFileSync(TRIGGERS_FILE, JSON.stringify(triggers, null, 2), 'utf8');
}

export function saveTriggerRule(input: Omit<ITriggerRule, 'id' | 'enabled'> & { id?: string; enabled?: boolean }): { trigger: ITriggerRule; reply: string } {
    const triggers = loadTriggers();
    const trigger: ITriggerRule = {
        id: input.id || `trg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: input.name.trim() || `${input.type}_${input.routineName}`,
        type: input.type,
        routineName: input.routineName.trim(),
        enabled: input.enabled !== false,
        ...(input.time ? { time: input.time } : {}),
        ...(Array.isArray(input.days) ? { days: input.days } : {}),
        ...(typeof input.threshold === 'number' ? { threshold: input.threshold } : {}),
        ...(input.appProcess ? { appProcess: input.appProcess.trim().toLowerCase() } : {})
    };
    triggers.push(trigger);
    saveTriggers(triggers);
    return { trigger, reply: `Saved trigger "${trigger.name}" (${trigger.type} -> ${trigger.routineName}), Sir.` };
}

export function deleteTriggerRule(target: string): string {
    const clean = target.trim().toLowerCase();
    const triggers = loadTriggers();
    if (clean === 'all') {
        saveTriggers([]);
        return 'Cleared all routine triggers, Sir.';
    }
    const idxNum = Number(clean);
    let removed: ITriggerRule | undefined;
    let remaining: ITriggerRule[];
    if (Number.isFinite(idxNum) && idxNum >= 1 && idxNum <= triggers.length) {
        removed = triggers[idxNum - 1];
        remaining = triggers.filter((_, i) => i !== idxNum - 1);
    } else {
        remaining = triggers.filter(t => {
            const match = t.id.toLowerCase() === clean || t.name.toLowerCase().includes(clean);
            if (match && !removed) removed = t;
            return !match;
        });
    }
    if (!removed) return `Couldn't find a trigger matching "${target}", Sir.`;
    saveTriggers(remaining);
    return `Deleted trigger "${removed.name}", Sir.`;
}

export function listTriggersText(): string {
    const triggers = loadTriggers();
    if (triggers.length === 0) return 'No event-driven routine triggers configured yet, Sir.';
    return `Routine triggers (${triggers.length}):\n` + triggers.map((t, i) => {
        const cond = t.type === 'schedule'
            ? `at ${t.time || '09:00'}${t.days?.length ? ` (days ${t.days.join(',')})` : ' daily'}`
            : t.type === 'app_launched'
                ? `when "${t.appProcess}" opens`
                : `${t.type} (${t.threshold}%)`;
        return `${i + 1}. ${t.name} [${t.enabled ? 'ON' : 'OFF'}]: ${cond} -> run "${t.routineName}"`;
    }).join('\n');
}

export function evaluateTriggers(ctx: {
    nowMs?: number;
    ramUsedPct?: number;
    batteryPct?: number | null;
    isCharging?: boolean;
    newlyOpenedApps?: string[];
}): Array<{ trigger: ITriggerRule; routineName: string }> {
    const triggers = loadTriggers();
    if (triggers.length === 0) return [];

    const nowMs = ctx.nowMs ?? Date.now();
    const now = new Date(nowMs);
    const todayPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const nowHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const weekday = now.getDay();
    const cooldownMs = 20 * 60 * 1000;

    const fired: Array<{ trigger: ITriggerRule; routineName: string }> = [];
    let dirty = false;

    for (const trg of triggers) {
        if (!trg.enabled) continue;
        if (trg.type === 'schedule') {
            const daysOk = !trg.days || trg.days.length === 0 || trg.days.includes(weekday);
            if (daysOk && trg.time === nowHHMM && trg.lastTriggeredDate !== todayPrefix) {
                trg.lastTriggeredDate = todayPrefix;
                trg.lastTriggeredAt = nowMs;
                dirty = true;
                fired.push({ trigger: trg, routineName: trg.routineName });
            }
        } else if (trg.type === 'battery_below') {
            const th = trg.threshold ?? 15;
            if (typeof ctx.batteryPct === 'number' && !ctx.isCharging && ctx.batteryPct <= th && (!trg.lastTriggeredAt || nowMs - trg.lastTriggeredAt > cooldownMs)) {
                trg.lastTriggeredAt = nowMs;
                dirty = true;
                fired.push({ trigger: trg, routineName: trg.routineName });
            }
        } else if (trg.type === 'ram_above') {
            const th = trg.threshold ?? 92;
            if (typeof ctx.ramUsedPct === 'number' && ctx.ramUsedPct >= th && (!trg.lastTriggeredAt || nowMs - trg.lastTriggeredAt > cooldownMs)) {
                trg.lastTriggeredAt = nowMs;
                dirty = true;
                fired.push({ trigger: trg, routineName: trg.routineName });
            }
        } else if (trg.type === 'app_launched' && trg.appProcess && Array.isArray(ctx.newlyOpenedApps)) {
            const hit = ctx.newlyOpenedApps.some(a => a.toLowerCase().includes(trg.appProcess!));
            if (hit && (!trg.lastTriggeredAt || nowMs - trg.lastTriggeredAt > 60_000)) {
                trg.lastTriggeredAt = nowMs;
                dirty = true;
                fired.push({ trigger: trg, routineName: trg.routineName });
            }
        }
    }

    if (dirty) saveTriggers(triggers);
    return fired;
}
