import * as path from 'path';
import * as fs from 'fs';
import { exec, execFile, spawn, ChildProcess } from 'child_process';
import { promisify } from 'util';
import chalk from 'chalk';
import screenshot from 'screenshot-desktop';

const execPromise = promisify(exec);
const execFilePromise = promisify(execFile);

export interface IKnownUIElement {
    x: number;
    y: number;
    app?: string | undefined;
    windowTitle?: string | undefined;
    windowX?: number | undefined;
    windowY?: number | undefined;
    windowW?: number | undefined;
    windowH?: number | undefined;
}

export interface IUIAutomationElement {
    name: string;
    type: string;
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface IOpenWindow {
    title: string;
    process: string;
    x: number | null;
    y: number | null;
    w: number | null;
    h: number | null;
    minimized: boolean;
    foreground: boolean;
}

export interface IOcrLine {
    text: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface IInputEvent {
    type: 'click' | 'key';
    x?: number | undefined;
    y?: number | undefined;
    key?: string | undefined;
    app: string;
    t: number;
}

export interface IUiAutomationDeps {
    baseDir: string;
    audioDir: string;
    safeJsonParse: (raw: string) => any;
    isDissatisfactionQuery: (query: string) => boolean;
}

export const APP_PROCESS_NAMES: Record<string, string> = {
    calculator: 'CalculatorApp',
    notepad: 'notepad',
    chrome: 'chrome',
    firefox: 'firefox',
    edge: 'msedge',
    spotify: 'Spotify',
    discord: 'Discord',
    vscode: 'Code',
    code: 'Code',
    hwinfo: 'HWiNFO64',
    stremio: 'stremio-shell-ng'
};

const SENDKEYS_MODIFIERS: Record<string, string> = { ctrl: '^', control: '^', shift: '+', alt: '%' };
const SENDKEYS_NAMED_KEYS: Record<string, string> = {
    tab: '{TAB}', enter: '{ENTER}', escape: '{ESC}', esc: '{ESC}', backspace: '{BACKSPACE}',
    delete: '{DELETE}', del: '{DELETE}', home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}',
    left: '{LEFT}', right: '{RIGHT}', up: '{UP}', down: '{DOWN}', space: ' ', insert: '{INSERT}',
    f1: '{F1}', f2: '{F2}', f3: '{F3}', f4: '{F4}', f5: '{F5}', f6: '{F6}',
    f7: '{F7}', f8: '{F8}', f9: '{F9}', f10: '{F10}', f11: '{F11}', f12: '{F12}'
};

const DPI_AWARE_PS_PREFIX = `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();' -Name JarvisDpi -Namespace Win32Dpi; [Win32Dpi.JarvisDpi]::SetProcessDPIAware() | Out-Null; `;

export function toSendKeysCombo(combo: string): string {
    const parts = combo.toLowerCase().split('+').map(p => p.trim()).filter(Boolean);
    if (parts.length === 0) return '';
    const key = parts.pop()!;
    if (key === 'win' || key === 'windows' || parts.includes('win') || parts.includes('windows')) return '';
    const modifiers = parts.map(p => SENDKEYS_MODIFIERS[p] || '').join('');
    const keyToken = SENDKEYS_NAMED_KEYS[key] || (key.length === 1 ? key : '');
    return keyToken ? modifiers + keyToken : '';
}

export function escapeSendKeysText(text: string): string {
    return String(text || '').replace(/([+^%~(){}])/g, '{$1}');
}

export function normalizeTitleForMatch(s: string): string {
    return s.replace(/[‐-―]/g, '-').replace(/\s+/g, ' ').trim();
}

export function scoreElementNameMatch(elementName: string, description: string): number {
    const name = elementName.toLowerCase().trim();
    const desc = description.toLowerCase().trim();
    if (!name || !desc) return 0;
    if (name === desc) return 1000;

    const STOPWORDS = new Set(['the', 'a', 'an', 'in', 'on', 'of', 'to', 'at', 'for', 'and', 'or', 'is', 'it', 'this', 'that', 'with', 'by']);
    const nameWords = name.split(/\s+/).filter(w => w.length > 1 && !STOPWORDS.has(w));
    const descWords = desc.split(/\s+/).filter(w => w.length > 1 && !STOPWORDS.has(w));
    if (nameWords.length === 0 || descWords.length === 0) return 0;

    let overlap = 0;
    for (const w of descWords) {
        if (nameWords.some((nw) => nw === w || (nameWords.length > 1 && Math.min(nw.length, w.length) >= 4 && (nw.includes(w) || w.includes(nw))))) {
            overlap++;
        }
    }
    if (overlap === 0) return 0;

    const nameCoverage = overlap / nameWords.length;
    const descCoverage = overlap / descWords.length;
    let score = nameCoverage * 70 + descCoverage * 30;
    if (name.includes(desc) || desc.includes(name)) score += 10;

    // If the description asks for a specific quality/resolution token (e.g. 1080p, 4k, 720p),
    // avoid letting a generic header/filter ("Torrentio RD") outscore an entry with that token.
    const qualityTokens = desc.match(/\b(?:4k|2160p|1080p|720p|480p|hdr|remux|hevc|x265|x264)\b/gi) || [];
    if (qualityTokens.length > 0) {
        const matchedQuality = qualityTokens.filter(qt => name.includes(qt.toLowerCase())).length;
        if (matchedQuality > 0) {
            score += matchedQuality * 35;
        } else {
            score *= 0.35;
        }
    }

    // If the description names a specific streaming addon/provider (e.g. Torrentio vs DebridSearch),
    // never match an entry from a completely different provider just because movie words overlap.
    const providerTokens = desc.match(/\b(?:torrentio|debridsearch|mediafusion|comet|knightcrawler|annatar|jackettio|cinemeta|orion)\b/gi) || [];
    if (providerTokens.length > 0 && !providerTokens.some(pt => name.includes(pt.toLowerCase()))) {
        return 0;
    }
    return score;
}

export function isLargeContainerElement(el: IUIAutomationElement, windows: IOpenWindow[]): boolean {
    const typeLower = String(el.type || '').toLowerCase();
    if (!['pane', 'window', 'document'].includes(typeLower)) return false;
    return windows.some((w) => {
        if (w.minimized || w.w === null || w.h === null) return false;
        const coversMostOfWindow = el.w >= w.w * 0.6 && el.h >= w.h * 0.6;
        const matchesWindowTitle = normalizeTitleForMatch(el.name).toLowerCase() === normalizeTitleForMatch(w.title).toLowerCase();
        return coversMostOfWindow || matchesWindowTitle;
    });
}

export function adjustForWindowMovement(
    known: IKnownUIElement,
    windows: IOpenWindow[]
): { x: number; y: number; resized: boolean } {
    if (known.windowX === undefined || known.windowY === undefined || !known.windowTitle) {
        return { x: known.x, y: known.y, resized: false };
    }
    const title = known.windowTitle.toLowerCase();
    const current = windows.find(w => !w.minimized && w.x !== null &&
        (w.title.toLowerCase().includes(title) || title.includes(w.title.toLowerCase())));
    if (!current || current.x === null || current.y === null) {
        return { x: known.x, y: known.y, resized: false };
    }
    if (known.windowW && known.windowH && current.w && current.h) {
        const resized = Math.abs(current.w - known.windowW) > 40 || Math.abs(current.h - known.windowH) > 40;
        if (resized) {
            const relX = (known.x - known.windowX) / known.windowW;
            const relY = (known.y - known.windowY) / known.windowH;
            return {
                x: Math.round(current.x + relX * current.w),
                y: Math.round(current.y + relY * current.h),
                resized: true
            };
        }
        return { x: known.x + (current.x - known.windowX), y: known.y + (current.y - known.windowY), resized: false };
    }
    // Legacy entries without saved windowW/windowH that jumped between normal and maximized corners
    // (e.g. (284, 240) -> (-9, -9)) almost certainly underwent a resize/maximize reflow.
    const likelyResized = Math.abs(current.x - known.windowX) > 100 || Math.abs(current.y - known.windowY) > 100;
    return {
        x: known.x + (current.x - known.windowX),
        y: known.y + (current.y - known.windowY),
        resized: likelyResized
    };
}

export function findWindowContainingPoint(x: number, y: number, windows: IOpenWindow[]): IOpenWindow | null {
    return windows.find(w => !w.minimized && w.x !== null && w.y !== null && w.w !== null && w.h !== null
        && x >= w.x! && x <= w.x! + w.w! && y >= w.y! && y <= w.y! + w.h!) || null;
}

export function resolveWindowHint(hint: string, windows: IOpenWindow[]): IOpenWindow | null {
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

export function createUiAutomationController(deps: IUiAutomationDeps) {
    const uiElementsFile = path.join(deps.baseDir, 'jarvis_ui_elements.json');
    let lastOcrLines: IOcrLine[] = [];
    let lastOcrTimestamp = 0;
    let lastUIClickAttempt: { name: string; x: number; y: number; timestamp: number } | null = null;

    let inputRecorderProcess: ChildProcess | null = null;
    let inputRecorderTargetApp = '';
    let recordedInputEvents: IInputEvent[] = [];
    const MAX_RECORDED_INPUT_EVENTS = 300;

    function loadUIElements(): Record<string, IKnownUIElement> {
        if (fs.existsSync(uiElementsFile)) {
            try {
                return JSON.parse(fs.readFileSync(uiElementsFile, 'utf-8'));
            } catch {
                return {};
            }
        }
        return {};
    }

    function saveUIElement(
        name: string,
        x: number,
        y: number,
        app?: string | undefined,
        windowTitle?: string | undefined,
        windowX?: number | undefined,
        windowY?: number | undefined,
        windowW?: number | undefined,
        windowH?: number | undefined
    ): void {
        const elements = loadUIElements();
        elements[name.toLowerCase()] = {
            x,
            y,
            app,
            windowTitle,
            windowX,
            windowY,
            ...(windowW !== undefined ? { windowW } : {}),
            ...(windowH !== undefined ? { windowH } : {})
        };
        fs.writeFileSync(uiElementsFile, JSON.stringify(elements, null, 2));
    }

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

    async function focusWindow(windowTitle?: string, processName?: string): Promise<{ focused: boolean; title?: string }> {
        const scriptPath = path.join(deps.baseDir, 'scripts', 'focus-window.ps1');
        try {
            const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath];
            if (windowTitle) args.push('-WindowTitle', windowTitle);
            if (processName) args.push('-ProcessName', processName);
            const { stdout } = await execFilePromise('powershell', args, { windowsHide: true, timeout: 10000 });
            const parsed = deps.safeJsonParse(stdout.trim());
            return parsed && typeof parsed === 'object' ? parsed : { focused: false };
        } catch (e: any) {
            console.error(chalk.red(`[Focus Window]: query failed: ${e.message}`));
            return { focused: false };
        }
    }

    async function focusWindowAndSettle(windowTitle?: string, processName?: string): Promise<{ focused: boolean; title?: string }> {
        const result = await focusWindow(windowTitle, processName);
        if (result.focused) await new Promise((r) => setTimeout(r, 250));
        return result;
    }

    async function getOpenWindows(): Promise<IOpenWindow[]> {
        const scriptPath = path.join(deps.baseDir, 'scripts', 'list-windows.ps1');
        try {
            const { stdout } = await execPromise(
                `powershell -NoProfile -ExecutionPolicy Bypass -File "${scriptPath}"`,
                { windowsHide: true, timeout: 15000 }
            );
            const parsed = deps.safeJsonParse(stdout.trim());
            return Array.isArray(parsed) ? parsed : [];
        } catch (e: any) {
            console.error(chalk.red(`[Window List]: query failed: ${e.message}`));
            return [];
        }
    }

    async function getCursorPosition(): Promise<{ x: number; y: number }> {
        try {
            const script = `${DPI_AWARE_PS_PREFIX}Add-Type -AssemblyName System.Windows.Forms; $p = [System.Windows.Forms.Cursor]::Position; Write-Output "$($p.X),$($p.Y)"`;
            const { stdout } = await execFilePromise('powershell', ['-NoProfile', '-Command', script], { windowsHide: true });
            const [x, y] = stdout.trim().split(',').map(Number);
            return { x: x || 0, y: y || 0 };
        } catch {
            return { x: 0, y: 0 };
        }
    }

    async function performMouseClick(x: number, y: number): Promise<void> {
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
            throw new Error(`Invalid click coordinates (${x}, ${y})`);
        }
        const px = Math.round(x);
        const py = Math.round(y);
        const script = `${DPI_AWARE_PS_PREFIX}[Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms'); [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${px}, ${py}); Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(int dwFlags, int dx, int dy, int cButtons, int dwExtraInfo);' -Name "Win32MouseEvent" -Namespace "Win32" -PassThru; [Win32.Win32MouseEvent]::mouse_event(0x0002, 0, 0, 0, 0); Start-Sleep -Milliseconds 50; [Win32.Win32MouseEvent]::mouse_event(0x0004, 0, 0, 0, 0);`;
        await execFilePromise('powershell', ['-NoProfile', '-Command', script], { windowsHide: true });
    }

    async function performMouseScroll(x: number, y: number, direction: 'up' | 'down', amount: number): Promise<void> {
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
            throw new Error(`Invalid scroll coordinates (${x}, ${y})`);
        }
        const px = Math.round(x);
        const py = Math.round(y);
        const wheelDelta = direction === 'down' ? -120 : 120;
        const notches = Array(Math.max(1, Math.min(amount, 20)))
            .fill(`[Win32.Win32MouseEvent]::mouse_event(0x0800, 0, 0, ${wheelDelta}, 0); Start-Sleep -Milliseconds 30;`)
            .join(' ');
        const script = `${DPI_AWARE_PS_PREFIX}[Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms'); [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${px}, ${py}); Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(int dwFlags, int dx, int dy, int cButtons, int dwExtraInfo);' -Name "Win32MouseEvent" -Namespace "Win32" -PassThru; ${notches}`;
        await execFilePromise('powershell', ['-NoProfile', '-Command', script], { windowsHide: true });
    }

    async function getUIElementTree(processName?: string, windowTitle?: string): Promise<IUIAutomationElement[]> {
        const scriptPath = path.join(deps.baseDir, 'scripts', 'get-ui-elements.ps1');
        try {
            const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath];
            if (processName) args.push('-ProcessName', processName);
            if (windowTitle) args.push('-WindowTitle', windowTitle);
            const { stdout } = await execFilePromise('powershell', args, { windowsHide: true, timeout: 15000, maxBuffer: 10 * 1024 * 1024 });
            const parsed = deps.safeJsonParse(stdout.trim());
            return Array.isArray(parsed) ? parsed : [];
        } catch (e: any) {
            console.error(chalk.red(`[UI Automation]: query failed: ${e.message}`));
            return [];
        }
    }

    async function getActiveBrowserUrl(): Promise<{ url: string; title: string; process: string } | null> {
        const scriptPath = path.join(deps.baseDir, 'scripts', 'get-browser-url.ps1');
        try {
            const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath];
            const { stdout } = await execFilePromise('powershell', args, { windowsHide: true, timeout: 10000 });
            const parsed = deps.safeJsonParse(stdout.trim());
            if (parsed && typeof parsed.url === 'string' && parsed.url.trim().length > 0) {
                return { url: parsed.url.trim(), title: parsed.title || '', process: parsed.process || '' };
            }
            return null;
        } catch (e: any) {
            console.error(chalk.yellow(`[Browser URL]: query failed: ${e.message}`));
            return null;
        }
    }

    async function extractScreenText(): Promise<{ text: string; lines: IOcrLine[]; screenshotPath: string; screenshotUrl: string }> {
        const screenshotFile = `screen_${Date.now()}.png`;
        const screenshotPath = path.join(deps.audioDir, screenshotFile);
        await screenshot({ filename: screenshotPath });

        if (!fs.existsSync(screenshotPath)) {
            throw new Error(`Screenshot was not created at ${screenshotPath}`);
        }

        const screenshotUrl = `/audio/${screenshotFile}`;
        let extractedText = '';
        let extractedLines: IOcrLine[] = [];

        try {
            const resolvedPath = path.resolve(screenshotPath).replace(/'/g, "''");
            const psScript = `
$ErrorActionPreference = 'Stop'
$fs = $null
$stream = $null
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]

    function Await($WinRtTask, $ResultType) {
        $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
        $netTask = $asTask.Invoke($null, @($WinRtTask))
        $netTask.Wait(-1) | Out-Null
        $netTask.Result
    }

    [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
    [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime] | Out-Null

    $fs = [System.IO.File]::OpenRead('${resolvedPath}')
    $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($fs)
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
                x = [Math]::Round([double]$minX)
                y = [Math]::Round([double]$minY)
                width = [Math]::Round([double]($maxX - $minX))
                height = [Math]::Round([double]($maxY - $minY))
            }
        }
    }
    [PSCustomObject]@{
        text = $result.Text
        lines = $lineObjs
    } | ConvertTo-Json -Compress -Depth 4
} finally {
    if ($stream) { $stream.Dispose() }
    if ($fs) { $fs.Dispose() }
}
`;
            const tempPs = path.join(deps.audioDir, `ocr_${Date.now()}.ps1`);
            fs.writeFileSync(tempPs, psScript, 'utf8');
            try {
                const { stdout } = await execPromise(`powershell -NoProfile -ExecutionPolicy Bypass -File "${tempPs}"`, { maxBuffer: 10 * 1024 * 1024 });
                const trimmed = stdout.trim();
                const parsed = deps.safeJsonParse(trimmed);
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

    async function tryClickViaOcr(
        description: string,
        resolvedWindow: IOpenWindow | null,
        windows: IOpenWindow[],
        elementKey: string,
        isShortLabel: boolean
    ): Promise<string | null> {
        let forcedRefresh = false;
        if (resolvedWindow && !resolvedWindow.foreground) {
            const focused = await focusWindowAndSettle(resolvedWindow.title);
            if (focused.focused) forcedRefresh = true;
        }
        if (forcedRefresh || Date.now() - lastOcrTimestamp > 10000 || lastOcrLines.length === 0) {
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
        const isTransientLabel = /\b(?:result|results|stream|streams|entry|title|torrent|thumbnail|poster|card|1080p|720p|2160p|4k)\b/i.test(elementKey);
        if (isShortLabel && !isTransientLabel) {
            saveUIElement(elementKey, clickX, clickY, undefined, anchorWindow?.title, anchorWindow?.x ?? undefined, anchorWindow?.y ?? undefined, anchorWindow?.w ?? undefined, anchorWindow?.h ?? undefined);
        }
        lastUIClickAttempt = { name: elementKey, x: clickX, y: clickY, timestamp: Date.now() };
        return `Clicked visible text "${bestLine.text}" at (${clickX}, ${clickY}) via screen OCR, Sir.`;
    }

    async function executeClickElement(args: any, userInput: string): Promise<string> {
        const description = String(args?.description || args?.name || '').trim();
        if (!description) return "No description given — say what to click, e.g. 'the search bar'.";
        const SHORT_LABEL_MAX = 40;
        const isShortLabel = description.length <= SHORT_LABEL_MAX;
        const elementKey = description.toLowerCase();
        let windowHint = typeof args?.window === 'string' ? args.window.trim() : '';

        if (!windowHint) {
            const lowerInput = userInput.toLowerCase();
            const mentionedApp = Object.keys(APP_PROCESS_NAMES).find((name) => new RegExp(`\\b${name}\\b`).test(lowerInput));
            if (mentionedApp) windowHint = mentionedApp;
        }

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
        const isCorrecting = deps.isDissatisfactionQuery(userInput);

        if (!isCorrecting && isShortLabel) {
            const known = findKnownElement(elementKey, windowTitle, windows);
            if (known) {
                const { x, y, resized } = adjustForWindowMovement(known, windows);
                if (!resized) {
                    const focusTitle = windowTitle || known.windowTitle;
                    if (focusTitle) await focusWindowAndSettle(focusTitle);
                    await performMouseClick(x, y);
                    lastUIClickAttempt = { name: elementKey, x, y, timestamp: Date.now() };
                    const movedNote = (x !== known.x || y !== known.y) ? ' — re-anchored, its window moved since I last clicked it' : '';
                    return `Clicked "${description}" at (${x}, ${y}), Sir — remembered position${windowTitle ? ` in "${windowTitle}"` : ''}${movedNote}.`;
                }
            }
        }

        let elements = await getUIElementTree(resolvedWindow?.process, windowTitle);
        if (elements.length === 0) {
            await new Promise((r) => setTimeout(r, 400));
            elements = await getUIElementTree(resolvedWindow?.process, windowTitle);
        }
        if (elements.length === 0) {
            const ocrClick = await tryClickViaOcr(description, resolvedWindow, windows, elementKey, isShortLabel);
            if (ocrClick) return ocrClick;
            return `No accessible elements found${windowTitle ? ` in "${windowTitle}"` : ''} even after retrying, Sir — this app may not expose an accessibility tree. Call capture_screen and estimate coordinates instead, or ask the user to teach the position.`;
        }

        const onScreen = elements.filter((el) => windows.some((w) =>
            !w.minimized && w.x !== null && w.y !== null && w.w !== null && w.h !== null &&
            el.x >= w.x && el.x <= w.x + w.w && el.y >= w.y && el.y <= w.y + w.h) && !isLargeContainerElement(el, windows));

        let best: IUIAutomationElement | null = null;
        let bestScore = 0;
        for (const el of onScreen) {
            const score = scoreElementNameMatch(el.name, description);
            if (score > bestScore) { bestScore = score; best = el; }
        }

        const MIN_ACCEPTABLE_SCORE = 25;
        if (!best || bestScore < MIN_ACCEPTABLE_SCORE) {
            const ocrClick = await tryClickViaOcr(description, resolvedWindow, windows, elementKey, isShortLabel);
            if (ocrClick) return ocrClick;
            const listing = onScreen.slice(0, 40).map((el) => `- "${el.name}" [${el.type}]`).join('\n');
            return `Couldn't find a confident match for "${description}"${windowTitle ? ` in "${windowTitle}"` : ''}, Sir. On-screen elements:\n${listing}`;
        }

        const anchorWindow = resolvedWindow || findWindowContainingPoint(best.x, best.y, windows);
        if (anchorWindow?.title) await focusWindowAndSettle(anchorWindow.title);
        await performMouseClick(best.x, best.y);
        const isTransientLabel = /\b(?:result|results|stream|streams|entry|title|torrent|thumbnail|poster|card|1080p|720p|2160p|4k)\b/i.test(elementKey);
        if (isShortLabel && !isTransientLabel) {
            saveUIElement(elementKey, best.x, best.y, undefined, anchorWindow?.title, anchorWindow?.x ?? undefined, anchorWindow?.y ?? undefined, anchorWindow?.w ?? undefined, anchorWindow?.h ?? undefined);
        }
        lastUIClickAttempt = { name: elementKey, x: best.x, y: best.y, timestamp: Date.now() };
        return `Clicked "${best.name}" at (${best.x}, ${best.y})${windowTitle ? ` in "${windowTitle}"` : ''}, Sir — matched "${description}".`;
    }

    function isInputRecordingActive(): boolean {
        return inputRecorderProcess !== null;
    }

    function startInputRecording(targetApp: string): { started: boolean; targetApp: string } {
        if (inputRecorderProcess) {
            return { started: true, targetApp: inputRecorderTargetApp };
        }
        const scriptPath = path.join(deps.baseDir, 'scripts', 'input-recorder.ps1');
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
                const parsed = deps.safeJsonParse(trimmed);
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

    function getLastUIClickAttempt() {
        return lastUIClickAttempt;
    }

    function setLastUIClickAttempt(next: { name: string; x: number; y: number; timestamp: number } | null): void {
        lastUIClickAttempt = next;
    }

    function hasRecentUIClickActivity(): boolean {
        return Boolean(lastUIClickAttempt && (Date.now() - lastUIClickAttempt.timestamp < 5 * 60 * 1000));
    }

    function getInputRecordingStatus(): { active: boolean; targetApp: string; eventCount: number } {
        return {
            active: isInputRecordingActive(),
            targetApp: inputRecorderTargetApp,
            eventCount: recordedInputEvents.length
        };
    }

    return {
        loadUIElements,
        saveUIElement,
        findKnownElement,
        focusWindow,
        focusWindowAndSettle,
        getOpenWindows,
        getCursorPosition,
        performMouseClick,
        performMouseScroll,
        getUIElementTree,
        getActiveBrowserUrl,
        extractScreenText,
        tryClickViaOcr,
        executeClickElement,
        isInputRecordingActive,
        startInputRecording,
        stopInputRecording,
        summarizeRecentInput,
        getInputRecordingStatus,
        getLastUIClickAttempt,
        setLastUIClickAttempt,
        hasRecentUIClickActivity
    };
}
