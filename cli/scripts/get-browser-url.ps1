# Reads the real URL out of a browser's own address bar via UI Automation's
# ValuePattern — not a screenshot guess, not OCR. This is what lets "summarize
# this page" work for a page the user navigated to themselves (JARVIS never
# saw the navigation happen, so it has no recorded URL for it) instead of
# falling back to OCR-ing whatever's visibly on screen.
#
# Chrome/Edge/Brave/Opera/Vivaldi/Arc all expose their omnibox as an Edit
# control named "Address and search bar" (or a close variant); Firefox's is
# "urlbar-input" / "Search with Google or enter address". Rather than
# hardcoding per-browser names, this finds Edit controls near the top of the
# window (the toolbar area) whose name looks address-bar-ish, which covers
# all of the above without per-browser branching.
param(
    [string]$ProcessName = "",
    [string]$WindowTitle = ""
)

$ErrorActionPreference = 'SilentlyContinue'

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class JarvisBrowserWin32 {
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
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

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

# Recognized browser process names — kept in sync with the BROWSER_PROCESSES
# list in server.ts. Anything else is refused: running the (relatively
# expensive) UI Automation address-bar search against, say, Notepad or
# Spotify would never find anything and just burns time before the OCR
# fallback kicks in anyway.
$browserProcesses = @('chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi', 'arc')

function Emit-Empty {
    Write-Output "{}"
    exit
}

$targetHandle = [IntPtr]::Zero
$targetProc = ""

if ($WindowTitle) {
    $needle = $WindowTitle.ToLowerInvariant()
    foreach ($h in [JarvisBrowserWin32]::GetWindows()) {
        if (-not [JarvisBrowserWin32]::IsWindowVisible($h)) { continue }
        $title = [JarvisBrowserWin32]::GetTitle($h)
        if ($title -and $title.ToLowerInvariant().Contains($needle)) {
            $targetHandle = $h
            break
        }
    }
} elseif ($ProcessName) {
    $proc = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
    if ($proc) { $targetHandle = $proc.MainWindowHandle; $targetProc = $proc.ProcessName }
} else {
    $targetHandle = [JarvisBrowserWin32]::GetForegroundWindow()
}

if ($targetHandle -eq [IntPtr]::Zero) { Emit-Empty }

if (-not $targetProc) {
    $procId = 0
    [JarvisBrowserWin32]::GetWindowThreadProcessId($targetHandle, [ref]$procId) | Out-Null
    try { $targetProc = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName } catch {}
}

if (-not $targetProc -or ($browserProcesses -notcontains $targetProc.ToLowerInvariant())) { Emit-Empty }

$windowTitleText = [JarvisBrowserWin32]::GetTitle($targetHandle)

try {
    $automationElement = [System.Windows.Automation.AutomationElement]::FromHandle($targetHandle)
} catch { Emit-Empty }
if (-not $automationElement) { Emit-Empty }

$windowRect = $automationElement.Current.BoundingRectangle

$editCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
try {
    $edits = $automationElement.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCondition)
} catch { Emit-Empty }
if (-not $edits -or $edits.Count -eq 0) { Emit-Empty }

$best = $null
foreach ($el in $edits) {
    try {
        $name = $el.Current.Name
        $rect = $el.Current.BoundingRectangle
        if (-not $name) { continue }
        # Toolbar-area filter: an address bar always sits in the top ~120px of
        # the browser chrome, well above any in-page content that also happens
        # to be an Edit control (a page's own search box, a login field, etc.).
        if (($rect.Top - $windowRect.Top) -gt 120) { continue }
        if ($name -match '(?i)address|location|urlbar|enter address|search with') {
            $best = $el
            break
        }
    } catch {}
}

if (-not $best) { Emit-Empty }

$valuePattern = $null
$hasValue = $best.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valuePattern)
if (-not $hasValue -or -not $valuePattern) { Emit-Empty }

$rawValue = $valuePattern.Current.Value
if (-not $rawValue -or $rawValue.Trim().Length -eq 0) { Emit-Empty }

$obj = [PSCustomObject]@{
    url = $rawValue.Trim()
    title = $windowTitleText
    process = $targetProc
}
Write-Output ($obj | ConvertTo-Json -Compress)
