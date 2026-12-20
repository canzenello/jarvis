import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';

const execPromise = promisify(exec);

export type PowerAction =
    | 'mute'
    | 'unmute'
    | 'lock'
    | 'sleep'
    | 'restart'
    | 'brightness_up'
    | 'brightness_down'
    | 'set_brightness';

export function isPowerActionDestructive(action: PowerAction): boolean {
    return action === 'sleep' || action === 'restart';
}

export interface ITopProcessEntry {
    name: string;
    pid: number;
    memMB: number;
}

export interface IPcHealthStats {
    cpu: number;
    usedMemGB: number;
    totalMemGB: number;
    freeDiskGB: number;
    battery: number | null;
    topProcs: string;
    topProcessList?: ITopProcessEntry[] | undefined;
    summaryText: string;
}

export async function getPcHealthStats(): Promise<{ stats?: IPcHealthStats; text: string }> {
    const ps = `
$os = Get-CimInstance Win32_OperatingSystem
$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
$totalMemGB = [Math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
$freeMemGB = [Math]::Round($os.FreePhysicalMemory / 1MB, 1)
$usedMemGB = [Math]::Round($totalMemGB - $freeMemGB, 1)
$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
$freeDiskGB = if ($disk) { [Math]::Round($disk.FreeSpace / 1GB, 1) } else { 0 }
$bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 EstimatedChargeRemaining
$topProcs = Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 5
$top = $topProcs | ForEach-Object { "$($_.ProcessName) ($([Math]::Round($_.WorkingSet64 / 1MB))MB)" }
$topList = $topProcs | ForEach-Object { [PSCustomObject]@{ name = $_.ProcessName; pid = $_.Id; memMB = [Math]::Round($_.WorkingSet64 / 1MB) } }
[PSCustomObject]@{
    cpu = [Math]::Round($cpu)
    usedMemGB = $usedMemGB
    totalMemGB = $totalMemGB
    freeDiskGB = $freeDiskGB
    battery = if ($bat) { $bat.EstimatedChargeRemaining } else { $null }
    topProcs = ($top -join ', ')
    topList = $topList
} | ConvertTo-Json -Compress -Depth 3
`;
    try {
        const encoded = Buffer.from(ps, 'utf16le').toString('base64');
        const { stdout } = await execPromise(`powershell -NoProfile -EncodedCommand ${encoded}`, { windowsHide: true, timeout: 10000 });
        const info = JSON.parse(stdout.trim());
        const batPart = info.battery !== null && info.battery !== undefined ? ` | Battery: ${info.battery}%` : '';
        const summaryText = `PC Health: CPU ${info.cpu}% | RAM ${info.usedMemGB}/${info.totalMemGB} GB | C: Free ${info.freeDiskGB} GB${batPart}\nTop memory processes: ${info.topProcs}`;
        const rawList = Array.isArray(info.topList) ? info.topList : (info.topList ? [info.topList] : []);
        const topProcessList: ITopProcessEntry[] = rawList.map((p: any) => ({
            name: String(p.name || ''),
            pid: Number(p.pid) || 0,
            memMB: Number(p.memMB) || 0
        })).filter((p: ITopProcessEntry) => p.pid > 0 && p.name);
        return {
            stats: {
                cpu: Number(info.cpu) || 0,
                usedMemGB: Number(info.usedMemGB) || 0,
                totalMemGB: Number(info.totalMemGB) || 0,
                freeDiskGB: Number(info.freeDiskGB) || 0,
                battery: info.battery !== null && info.battery !== undefined ? Number(info.battery) : null,
                topProcs: String(info.topProcs || ''),
                topProcessList,
                summaryText
            },
            text: summaryText
        };
    } catch (e: any) {
        return { text: `Could not read PC health stats: ${e.message}` };
    }
}

export async function getPcHealthSummary(): Promise<string> {
    const res = await getPcHealthStats();
    return res.text;
}

const TEMP_MEDIA_PATTERN = /^(?:wake|tts_chunk|response|reminder|cal|sys|focus)_\d+(?:_\d+)?\.wav$|^screen_\d+\.png$/i;

export function cleanupTempMediaFiles(mediaDir: string, maxAgeMs = 60 * 60 * 1000, nowMs = Date.now()): { deleted: number; bytesFreed: number } {
    if (!fs.existsSync(mediaDir)) return { deleted: 0, bytesFreed: 0 };
    let deleted = 0;
    let bytesFreed = 0;
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(mediaDir, { withFileTypes: true });
    } catch {
        return { deleted: 0, bytesFreed: 0 };
    }
    for (const ent of entries) {
        if (!ent.isFile()) continue;
        if (!TEMP_MEDIA_PATTERN.test(ent.name)) continue;
        const full = path.join(mediaDir, ent.name);
        try {
            const st = fs.statSync(full);
            if (nowMs - st.mtimeMs >= maxAgeMs) {
                fs.unlinkSync(full);
                deleted++;
                bytesFreed += st.size;
            }
        } catch {}
    }
    return { deleted, bytesFreed };
}

const lastSystemAlertAt: Record<string, number> = {};

export interface IFastTelemetrySnapshot {
    ramUsedPct: number;
    batteryPct: number | null;
    isCharging: boolean;
    openProcesses: string[];
}

export async function getFastTelemetrySnapshot(includeProcesses = false): Promise<IFastTelemetrySnapshot> {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const ramUsedPct = totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : 0;

    let batteryPct: number | null = null;
    let isCharging = false;
    let openProcesses: string[] = [];

    const ps = includeProcesses
        ? `$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 EstimatedChargeRemaining, BatteryStatus; $p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -ExpandProperty ProcessName -Unique; [PSCustomObject]@{ bat = if ($b) { $b.EstimatedChargeRemaining } else { $null }; st = if ($b) { $b.BatteryStatus } else { $null }; procs = @($p) } | ConvertTo-Json -Compress`
        : `$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 EstimatedChargeRemaining, BatteryStatus; [PSCustomObject]@{ bat = if ($b) { $b.EstimatedChargeRemaining } else { $null }; st = if ($b) { $b.BatteryStatus } else { $null }; procs = @() } | ConvertTo-Json -Compress`;

    try {
        const encoded = Buffer.from(ps, 'utf16le').toString('base64');
        const { stdout } = await execPromise(`powershell -NoProfile -EncodedCommand ${encoded}`, { windowsHide: true, timeout: 4500 });
        const parsed = JSON.parse(stdout.trim());
        if (parsed.bat !== null && parsed.bat !== undefined && Number.isFinite(Number(parsed.bat))) {
            batteryPct = Number(parsed.bat);
            isCharging = Number(parsed.st) !== 1;
        }
        if (Array.isArray(parsed.procs)) {
            openProcesses = parsed.procs.map((x: any) => String(x).toLowerCase()).filter(Boolean);
        }
    } catch {}

    return { ramUsedPct, batteryPct, isCharging, openProcesses };
}

export async function checkSystemAlertConditions(
    cooldownMs = 15 * 60 * 1000,
    snapshot?: IFastTelemetrySnapshot
): Promise<string[]> {
    const snap = snapshot || await getFastTelemetrySnapshot(false);
    const alerts: string[] = [];
    const now = Date.now();

    if (snap.ramUsedPct >= 92 && (!lastSystemAlertAt.ram || now - lastSystemAlertAt.ram > cooldownMs)) {
        lastSystemAlertAt.ram = now;
        alerts.push(`Memory usage is high (${snap.ramUsedPct}% RAM used).`);
    }

    if (snap.batteryPct !== null && snap.batteryPct <= 15 && !snap.isCharging && (!lastSystemAlertAt.battery || now - lastSystemAlertAt.battery > cooldownMs)) {
        lastSystemAlertAt.battery = now;
        alerts.push(`Battery is low at ${snap.batteryPct}% and unplugged.`);
    }

    return alerts;
}

export async function executePowerControl(action: PowerAction, value?: number): Promise<string> {
    try {
        if (action === 'mute' || action === 'unmute') {
            await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "(New-Object -ComObject WScript.Shell).SendKeys([char]173)"`, { windowsHide: true });
            return `Toggled system audio ${action}, Sir.`;
        }
        if (action === 'lock') {
            await execPromise(`rundll32.exe user32.dll,LockWorkStation`, { windowsHide: true });
            return `Locked your workstation, Sir.`;
        }
        if (action === 'sleep') {
            await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)"`, { windowsHide: true });
            return `Putting your PC to sleep, Sir.`;
        }
        if (action === 'restart') {
            await execPromise(`shutdown /r /t 5`, { windowsHide: true });
            return `Restarting your PC in 5 seconds, Sir.`;
        }
        if (action === 'brightness_up' || action === 'brightness_down' || action === 'set_brightness') {
            const delta = action === 'brightness_up' ? 15 : -15;
            const targetVal = typeof value === 'number' ? Math.max(0, Math.min(100, Math.round(value))) : null;
            const cmd = targetVal !== null
                ? `(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1, ${targetVal})`
                : `$cur = (Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightness).CurrentBrightness; $next = [Math]::Max(5, [Math]::Min(100, $cur + (${delta}))); (Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1, $next)`;
            await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "${cmd}"`, { windowsHide: true });
            return targetVal !== null ? `Set screen brightness to ${targetVal}%, Sir.` : `Adjusted screen brightness, Sir.`;
        }
        return `Unknown power/system action: ${action}`;
    } catch (e: any) {
        return `Could not execute ${action}: ${e.message}`;
    }
}

export async function copyImageToClipboard(imagePath: string): Promise<string> {
    if (!fs.existsSync(imagePath)) return 'Screenshot file not found to copy.';
    const escaped = path.resolve(imagePath).replace(/'/g, "''");
    const cmd = `Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $img = [System.Drawing.Image]::FromFile('${escaped}'); [System.Windows.Forms.Clipboard]::SetImage($img); $img.Dispose()`;
    try {
        await execPromise(`powershell -NoProfile -STA -WindowStyle Hidden -Command "${cmd}"`, { windowsHide: true, timeout: 8000 });
        return `Screenshot copied to your Windows clipboard, Sir.`;
    } catch (e: any) {
        return `Failed to copy screenshot to clipboard: ${e.message}`;
    }
}

function getSearchDirectories(scope: string): string[] {
    const home = os.homedir();
    const map: Record<string, string> = {
        desktop: path.join(home, 'Desktop'),
        documents: path.join(home, 'Documents'),
        downloads: path.join(home, 'Downloads')
    };
    const key = (scope || 'all').toLowerCase();
    if (map[key] && fs.existsSync(map[key])) return [map[key]];
    if (scope && fs.existsSync(scope)) {
        try {
            if (fs.statSync(scope).isDirectory()) return [scope];
        } catch {}
    }
    return Object.values(map).filter(d => fs.existsSync(d));
}

export function searchUserFiles(query: string, folder = 'all'): { matches: Array<{ name: string; path: string; sizeKB: number }>; text: string } {
    const needle = query.trim().toLowerCase();
    if (!needle) return { matches: [], text: 'Please provide a filename or keyword to search for, Sir.' };

    const roots = getSearchDirectories(folder);
    const matches: Array<{ name: string; path: string; sizeKB: number }> = [];
    const maxDepth = 3;

    const walk = (dir: string, depth: number) => {
        if (depth > maxDepth || matches.length >= 20) return;
        let entries: fs.Dirent[];
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const ent of entries) {
            if (matches.length >= 20) break;
            if (ent.name.startsWith('.') || ent.name === 'node_modules') continue;
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) {
                walk(full, depth + 1);
            } else if (ent.name.toLowerCase().includes(needle)) {
                try {
                    const st = fs.statSync(full);
                    matches.push({ name: ent.name, path: full, sizeKB: Math.max(1, Math.round(st.size / 1024)) });
                } catch {}
            }
        }
    };

    for (const r of roots) walk(r, 0);
    if (matches.length === 0) {
        return { matches, text: `No files matching "${query}" found in Desktop, Documents, or Downloads, Sir.` };
    }
    const text = `Found ${matches.length} file(s) matching "${query}":\n` +
        matches.map((m, i) => `${i + 1}. ${m.name} (${m.sizeKB} KB) — ${m.path}`).join('\n');
    return { matches, text };
}

export async function extractDocumentBufferText(fileName: string, buffer: Buffer): Promise<string> {
    const ext = path.extname(fileName).toLowerCase();
    if (ext === '.pdf') {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const pdfParse = require('pdf-parse');
        const parsed = await pdfParse(buffer);
        const text = String(parsed?.text || '').trim();
        return text || '(PDF contained no extractable text — it may be a scanned image PDF)';
    }
    if (ext === '.docx') {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const mammoth = require('mammoth');
        const parsed = await mammoth.extractRawText({ buffer });
        const text = String(parsed?.value || '').trim();
        return text || '(DOCX document contained no readable text)';
    }
    const textExts = new Set(['.txt', '.md', '.json', '.csv', '.log', '.ts', '.tsx', '.js', '.jsx', '.py', '.html', '.xml', '.yml', '.yaml', '.ini', '.env']);
    if (!textExts.has(ext)) {
        return `Unsupported format (${ext || 'unknown'}). Supported: PDF, DOCX, TXT, MD, JSON, CSV, and code files.`;
    }
    return buffer.toString('utf8');
}

export async function readUserDocument(filePath: string): Promise<string> {
    const resolved = path.resolve(filePath.trim());
    if (!fs.existsSync(resolved)) return `File not found: ${filePath}`;
    try {
        const buf = fs.readFileSync(resolved);
        const text = await extractDocumentBufferText(resolved, buf);
        return `File: ${path.basename(resolved)} (${resolved})\n\n${text.slice(0, 6000)}${text.length > 6000 ? '\n...[truncated]' : ''}`;
    } catch (e: any) {
        return `Failed to read "${path.basename(resolved)}": ${e.message}`;
    }
}

export async function killProcessSafe(target: string | number): Promise<string> {
    const clean = String(target).trim();
    if (!clean) return 'Please specify a process name or PID to terminate, Sir.';
    const isPid = /^\d+$/.test(clean);
    const cmd = isPid
        ? `Stop-Process -Id ${Number(clean)} -Force -ErrorAction Stop; Write-Output "Killed PID ${Number(clean)}"`
        : `$p = Get-Process -Name '${clean.replace(/\.exe$/i, '').replace(/'/g, "''")}' -ErrorAction SilentlyContinue; if (-not $p) { Write-Output "NOT_FOUND" } else { $c = ($p | Measure-Object).Count; $p | Stop-Process -Force; Write-Output "Killed $c instance(s) of ${clean}" }`;
    try {
        const encoded = Buffer.from(cmd, 'utf16le').toString('base64');
        const { stdout } = await execPromise(`powershell -NoProfile -EncodedCommand ${encoded}`, { windowsHide: true, timeout: 6000 });
        const out = stdout.trim();
        if (out === 'NOT_FOUND') return `No running process named "${clean}" was found, Sir.`;
        return `${out}, Sir.`;
    } catch (e: any) {
        return `Failed to close "${clean}": ${e.message}`;
    }
}

export async function setAppVolumeOrMute(
    appName: string,
    opts: { level?: number | undefined; mute?: boolean | undefined }
): Promise<string> {
    const needle = appName.trim().toLowerCase().replace(/\.exe$/i, '').replace(/'/g, "''");
    if (!needle) return 'Please tell me which app audio to adjust, Sir.';
    const levelArg = typeof opts.level === 'number' ? Math.max(0, Math.min(100, Math.round(opts.level))) / 100 : -1;
    const muteArg = opts.mute === true ? 1 : opts.mute === false ? 0 : -1;

    const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

public class JarvisAppAudio {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumerator {}

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator {
        int NotImpl1();
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice {
        int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionManager2 {
        int NotImpl1();
        int NotImpl2();
        int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionEnumerator {
        int GetCount(out int SessionCount);
        int GetSession(int SessionCount, out IAudioSessionControl Session);
    }

    [ComImport, Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl {}

    [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl2 {
        int NotImpl1(); int NotImpl2(); int NotImpl3(); int NotImpl4(); int NotImpl5(); int NotImpl6(); int NotImpl7(); int NotImpl8(); int NotImpl9();
        int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int GetProcessId(out uint pRetVal);
    }

    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISimpleAudioVolume {
        int SetMasterVolume(float fLevel, ref Guid EventContext);
        int GetMasterVolume(out float pfLevel);
        int SetMute(bool bMute, ref Guid EventContext);
        int GetMute(out bool pbMute);
    }

    public static int SetAppAudio(string target, float level, int muteFlag) {
        var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
        IMMDevice speakers;
        enumerator.GetDefaultAudioEndpoint(0, 1, out speakers);
        Guid iid = typeof(IAudioSessionManager2).GUID;
        object mgrObj;
        speakers.Activate(ref iid, 1, IntPtr.Zero, out mgrObj);
        var mgr = (IAudioSessionManager2)mgrObj;
        IAudioSessionEnumerator sessionEnum;
        mgr.GetSessionEnumerator(out sessionEnum);
        int count;
        sessionEnum.GetCount(out count);
        int updated = 0;
        Guid ctx = Guid.Empty;
        for (int i = 0; i < count; i++) {
            IAudioSessionControl ctrl;
            sessionEnum.GetSession(i, out ctrl);
            var ctrl2 = ctrl as IAudioSessionControl2;
            if (ctrl2 == null) continue;
            uint pid;
            ctrl2.GetProcessId(out pid);
            if (pid == 0) continue;
            string pname = "";
            try { pname = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch { continue; }
            if (!pname.Contains(target)) continue;
            var vol = ctrl as ISimpleAudioVolume;
            if (vol == null) continue;
            if (level >= 0f) vol.SetMasterVolume(level, ref ctx);
            if (muteFlag >= 0) vol.SetMute(muteFlag == 1, ref ctx);
            updated++;
        }
        return updated;
    }
}
"@
$n = [JarvisAppAudio]::SetAppAudio('${needle}', ${levelArg}, ${muteArg})
Write-Output $n
`;
    try {
        const encoded = Buffer.from(ps, 'utf16le').toString('base64');
        const { stdout } = await execPromise(`powershell -NoProfile -EncodedCommand ${encoded}`, { windowsHide: true, timeout: 8000 });
        const count = parseInt(stdout.trim(), 10) || 0;
        if (count === 0) {
            return `No active Windows audio session matched "${appName}", Sir (the app must have an open audio session).`;
        }
        const parts: string[] = [];
        if (typeof opts.level === 'number') parts.push(`volume set to ${Math.round(opts.level)}%`);
        if (typeof opts.mute === 'boolean') parts.push(opts.mute ? 'muted' : 'unmuted');
        return `Updated "${appName}" audio (${parts.join(', ')}) across ${count} audio session(s), Sir.`;
    } catch (e: any) {
        return `Could not adjust "${appName}" audio: ${e.message}`;
    }
}

export interface IGitStatusSummary {
    isRepo: boolean;
    branch: string;
    dirtyFiles: Array<{ status: string; file: string }>;
    commits: string[];
    summaryText: string;
}

export async function getGitStatusSummary(repoDir: string): Promise<IGitStatusSummary> {
    try {
        const { stdout: branchOut } = await execPromise('git rev-parse --abbrev-ref HEAD', { cwd: repoDir, windowsHide: true, timeout: 4000 });
        const branch = branchOut.trim() || 'HEAD';
        const { stdout: statusOut } = await execPromise('git status --short', { cwd: repoDir, windowsHide: true, timeout: 4000 });
        const dirtyFiles = statusOut
            .split(/\r?\n/)
            .filter(Boolean)
            .slice(0, 25)
            .map(line => ({
                status: line.slice(0, 2).trim() || 'M',
                file: line.slice(3).trim()
            }));
        let commits: string[] = [];
        try {
            const { stdout: logOut } = await execPromise('git log -n 4 --oneline', { cwd: repoDir, windowsHide: true, timeout: 4000 });
            commits = logOut.split(/\r?\n/).filter(Boolean);
        } catch {}

        const summaryText = `Git branch "${branch}" — ${dirtyFiles.length === 0 ? 'clean working tree' : `${dirtyFiles.length} changed file(s)`}` +
            (dirtyFiles.length > 0 ? '\n' + dirtyFiles.slice(0, 10).map(d => `  ${d.status} ${d.file}`).join('\n') : '') +
            (commits.length > 0 ? `\nRecent commits:\n` + commits.map(c => `  ${c}`).join('\n') : '');
        return { isRepo: true, branch, dirtyFiles, commits, summaryText };
    } catch {
        return {
            isRepo: false,
            branch: '',
            dirtyFiles: [],
            commits: [],
            summaryText: `No git repository found at ${repoDir}.`
        };
    }
}

export async function getGitDiffText(repoDir: string, filePath?: string): Promise<string> {
    try {
        const targetArg = filePath ? ` -- "${filePath.replace(/"/g, '')}"` : '';
        const { stdout } = await execPromise(`git diff${targetArg}`, { cwd: repoDir, windowsHide: true, timeout: 5000 });
        const trimmed = stdout.trim();
        if (!trimmed) {
            const { stdout: statOut } = await execPromise('git diff --cached --stat', { cwd: repoDir, windowsHide: true, timeout: 4000 });
            return statOut.trim() || 'No unstaged diff changes right now, Sir.';
        }
        return trimmed.slice(0, 5000) + (trimmed.length > 5000 ? '\n...[diff truncated]' : '');
    } catch (e: any) {
        return `Could not read git diff: ${e.message}`;
    }
}
