# Enumerates real UI Automation elements (name, control type, exact center point)
# for a window instead of making the LLM guess pixel coordinates from a screenshot.
# Note: Chromium/CEF-based apps (Spotify, Electron apps) often expose a sparse or
# empty accessibility tree unless the app has accessibility mode enabled — this
# will return [] in that case, not an error. Native Win32/WPF/UWP apps work best.
param(
    [string]$ProcessName = ""
)

$ErrorActionPreference = 'SilentlyContinue'

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class JarvisWin32 {
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
}
"@

$targetWindow = $null

if ($ProcessName) {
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
