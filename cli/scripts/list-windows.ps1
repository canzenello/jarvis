# Enumerates every visible top-level window on the desktop — normal app windows,
# the Windows taskbar, secondary-monitor taskbars — with title, owning process, and
# screen position/size. This is what lets JARVIS answer "which window is on the
# left" or "what do I have open" instead of only ever seeing whichever window
# happens to be in the foreground.
$ErrorActionPreference = 'SilentlyContinue'

# Without this, GetWindowRect below returns coordinates virtualized down to a
# "logical" desktop size (this is a plain, DPI-unaware powershell.exe process),
# while get-ui-elements.ps1's UI Automation coordinates and real screenshots are
# always physical pixels. That mismatch corrupted every consumer of this script's
# x/y/w/h: click_element's "does this window contain the click point" check and
# its window-move re-anchoring math were silently comparing physical click
# coordinates against logical window bounds -- off by the display's scale factor
# (confirmed: 1.25x on a 125%-scaled display). Declaring this process DPI-aware
# makes GetWindowRect report physical pixels too, matching everything else.
Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();' -Name JarvisDpi -Namespace Win32Dpi
[Win32Dpi.JarvisDpi]::SetProcessDPIAware() | Out-Null

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class JarvisWinList {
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
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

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

# Shell windows (taskbar, secondary-monitor taskbars) report an empty title even
# though they're real, interactable windows — give them a synthetic name by class
# instead of silently dropping them, since "the taskbar" is exactly what a user asks
# for by name.
$classDisplayNames = @{
    'Shell_TrayWnd' = 'Taskbar'
    'Shell_SecondaryTrayWnd' = 'Taskbar (secondary monitor)'
}

$fgWindow = [JarvisWinList]::GetForegroundWindow()
$results = New-Object System.Collections.ArrayList

foreach ($h in [JarvisWinList]::GetWindows()) {
    if (-not [JarvisWinList]::IsWindowVisible($h)) { continue }

    $className = [JarvisWinList]::GetClass($h)
    $title = [JarvisWinList]::GetTitle($h)
    if (-not $title -or $title.Trim().Length -eq 0) {
        if ($classDisplayNames.ContainsKey($className)) {
            $title = $classDisplayNames[$className]
        } else {
            continue
        }
    }

    # A minimized window still reports a real (bogus) rect — usually parked far
    # off-screen around (-32000,-32000) — so its coordinates aren't clickable. Flag
    # it instead of silently listing dead coordinates or dropping it from "what do
    # I have open" entirely.
    $isMinimized = [JarvisWinList]::IsIconic($h)

    $rect = New-Object JarvisWinList+RECT
    [JarvisWinList]::GetWindowRect($h, [ref]$rect) | Out-Null
    $width = $rect.Right - $rect.Left
    $height = $rect.Bottom - $rect.Top
    if (-not $isMinimized -and ($width -le 40 -or $height -le 20)) { continue }

    $procId = 0
    [JarvisWinList]::GetWindowThreadProcessId($h, [ref]$procId) | Out-Null
    $procName = ""
    try { $procName = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName } catch {}

    $obj = [PSCustomObject]@{
        title = $title
        process = $procName
        x = $(if ($isMinimized) { $null } else { $rect.Left })
        y = $(if ($isMinimized) { $null } else { $rect.Top })
        w = $(if ($isMinimized) { $null } else { $width })
        h = $(if ($isMinimized) { $null } else { $height })
        minimized = $isMinimized
        foreground = ($h -eq $fgWindow)
    }
    [void]$results.Add($obj)
}

if ($results.Count -eq 0) {
    Write-Output "[]"
} elseif ($results.Count -eq 1) {
    Write-Output ("[" + ($results | ConvertTo-Json -Compress) + "]")
} else {
    Write-Output ($results | ConvertTo-Json -Compress)
}
