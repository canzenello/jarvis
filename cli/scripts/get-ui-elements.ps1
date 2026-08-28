# Enumerates real UI Automation elements (name, control type, exact center point)
# for a window instead of making the LLM guess pixel coordinates from a screenshot.
# Note: Chromium/CEF-based apps (Spotify, Electron apps) often expose a sparse or
# empty accessibility tree unless the app has accessibility mode enabled — this
# will return [] in that case, not an error. Native Win32/WPF/UWP apps work best.
param(
    [string]$ProcessName = "",
    # Exact (or best substring) window title to target — needed when there are
    # multiple windows of the same process (e.g. two Edge windows side by side) or
    # a shell window with no process match (e.g. "Taskbar", from list-windows.ps1).
    # Takes priority over ProcessName since it's the more specific identifier.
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

public class JarvisWin32 {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll")]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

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

    public static string GetClass(IntPtr hWnd) {
        var sb = new StringBuilder(256);
        GetClassName(hWnd, sb, sb.Capacity);
        return sb.ToString();
    }
}
"@

$shellClassTitles = @{
    'Shell_TrayWnd' = 'Taskbar'
    'Shell_SecondaryTrayWnd' = 'Taskbar (secondary monitor)'
}

$targetWindow = $null

if ($WindowTitle) {
    $needle = $WindowTitle.ToLowerInvariant()
    foreach ($h in [JarvisWin32]::GetWindows()) {
        if (-not [JarvisWin32]::IsWindowVisible($h)) { continue }
        $className = [JarvisWin32]::GetClass($h)
        $title = [JarvisWin32]::GetTitle($h)
        if ((-not $title -or $title.Trim().Length -eq 0) -and $shellClassTitles.ContainsKey($className)) {
            $title = $shellClassTitles[$className]
        }
        if ($title -and $title.ToLowerInvariant().Contains($needle)) {
            $targetWindow = [System.Windows.Automation.AutomationElement]::FromHandle($h)
            break
        }
    }
}

if (-not $targetWindow -and $ProcessName) {
    $proc = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
    if ($proc) {
        $targetWindow = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
    }
}

if (-not $targetWindow) {
    $hwnd = [JarvisWin32]::GetForegroundWindow()
    if ($hwnd -ne [IntPtr]::Zero) {
        $targetWindow = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    }
}

if (-not $targetWindow) {
    Write-Output "[]"
    exit
}

$results = New-Object System.Collections.ArrayList
$trueCondition = [System.Windows.Automation.Condition]::TrueCondition

try {
    $elements = $targetWindow.FindAll([System.Windows.Automation.TreeScope]::Descendants, $trueCondition)
} catch {
    Write-Output "[]"
    exit
}

$count = 0
foreach ($el in $elements) {
    if ($count -ge 80) { break }
    try {
        $name = $el.Current.Name
        $rect = $el.Current.BoundingRectangle
        if ($name -and $name.Trim().Length -gt 0 -and $rect.Width -gt 0 -and $rect.Height -gt 0) {
            $obj = [PSCustomObject]@{
                name = $name
                type = ($el.Current.ControlType.ProgrammaticName -replace 'ControlType\.', '')
                x = [math]::Round($rect.X + $rect.Width / 2)
                y = [math]::Round($rect.Y + $rect.Height / 2)
                w = [math]::Round($rect.Width)
                h = [math]::Round($rect.Height)
            }
            [void]$results.Add($obj)
            $count++
        }
    } catch {}
}

if ($results.Count -eq 0) {
    Write-Output "[]"
} elseif ($results.Count -eq 1) {
    Write-Output ("[" + ($results | ConvertTo-Json -Compress) + "]")
} else {
    Write-Output ($results | ConvertTo-Json -Compress)
}
