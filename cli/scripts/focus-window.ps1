# Restores (if minimized) and brings a specific window to the foreground by title
# or process name — this is what "open the Spotify window" should do when Spotify
# is already running (just minimized), and what any "switch to X" request needs,
# instead of manage_applications trying to spawn a brand new instance.
#
# Windows blocks a background process from stealing foreground focus outright
# (the "foreground lock"). The AttachThreadInput trick below is the standard,
# well-documented workaround: temporarily glue this process's input queue to the
# current foreground window's thread so SetForegroundWindow is allowed to succeed.
param(
    [string]$WindowTitle = "",
    [string]$ProcessName = ""
)

$ErrorActionPreference = 'SilentlyContinue'

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class JarvisWinFocus {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll")]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    public static extern uint GetCurrentThreadId();

    [DllImport("user32.dll")]
    public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

    public static List<IntPtr> GetWindows() {
        var handles = new List<IntPtr>();
        EnumWindows((hWnd, lParam) => { handles.Add(hWnd); return true; }, IntPtr.Zero);
        return handles;
    }

    public static string GetTitle(IntPtr hWnd) {
        int len = GetWindowTextLength(hWnd);
        if (len == 0) return "";
        var sb = new StringBuilder(len + 1);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString();
    }
}
"@

$targetHandle = [IntPtr]::Zero

# A model re-generating a window title it saw earlier in the conversation (e.g.
# copying it out of a prior list_windows result) doesn't always reproduce it
# byte-for-byte — observed: focus_window("Blog - Mozilla Firefox") failing to
# match a window list_windows had *just* reported by that exact-looking name,
# even though the real title turned out to be a plain ASCII hyphen too (checked
# char codes directly). The likely culprit is an invisible whitespace difference
# (e.g. a non-breaking space) rather than the dash itself, but since either is
# possible and neither should ever legitimately change which window was meant,
# normalize both dash variants AND whitespace runs on both sides before
# comparing, so one invisible character can't break the match.
function Normalize-Title([string]$s) {
    # Dash range built from explicit char codes (U+2010 HYPHEN .. U+2015
    # HORIZONTAL BAR), not literal Unicode glyphs in this file, so it can't be
    # corrupted by the script being saved/read without a UTF-8 BOM.
    $dashPattern = "[" + [char]0x2010 + "-" + [char]0x2015 + "]"
    $normalized = $s -replace $dashPattern, "-"
    $normalized = $normalized -replace '\s+', ' '
    return $normalized.Trim()
}

if ($WindowTitle) {
    $needle = (Normalize-Title $WindowTitle).ToLowerInvariant()
    foreach ($h in [JarvisWinFocus]::GetWindows()) {
        if (-not [JarvisWinFocus]::IsWindowVisible($h)) { continue }
        $title = [JarvisWinFocus]::GetTitle($h)
        if ($title -and (Normalize-Title $title).ToLowerInvariant().Contains($needle)) {
            $targetHandle = $h
            break
        }
    }
}

if ($targetHandle -eq [IntPtr]::Zero -and $ProcessName) {
    $proc = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
    if ($proc) { $targetHandle = $proc.MainWindowHandle }
}

if ($targetHandle -eq [IntPtr]::Zero) {
    Write-Output '{"focused":false,"reason":"window not found"}'
    exit
}

if ([JarvisWinFocus]::IsIconic($targetHandle)) {
    [JarvisWinFocus]::ShowWindowAsync($targetHandle, 9) | Out-Null # SW_RESTORE
    Start-Sleep -Milliseconds 150
}

$foregroundHandle = [JarvisWinFocus]::GetForegroundWindow()
$currentThreadId = [JarvisWinFocus]::GetCurrentThreadId()
$foregroundThreadId = 0
[JarvisWinFocus]::GetWindowThreadProcessId($foregroundHandle, [ref]$foregroundThreadId) | Out-Null
$targetThreadId = 0
[JarvisWinFocus]::GetWindowThreadProcessId($targetHandle, [ref]$targetThreadId) | Out-Null

[JarvisWinFocus]::AttachThreadInput($currentThreadId, $foregroundThreadId, $true) | Out-Null
[JarvisWinFocus]::AttachThreadInput($targetThreadId, $foregroundThreadId, $true) | Out-Null
$ok = [JarvisWinFocus]::SetForegroundWindow($targetHandle)
[JarvisWinFocus]::AttachThreadInput($currentThreadId, $foregroundThreadId, $false) | Out-Null
[JarvisWinFocus]::AttachThreadInput($targetThreadId, $foregroundThreadId, $false) | Out-Null

$resolvedTitle = [JarvisWinFocus]::GetTitle($targetHandle)
Write-Output (@{ focused = [bool]$ok; title = $resolvedTitle } | ConvertTo-Json -Compress)
