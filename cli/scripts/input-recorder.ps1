# Streams click/keypress events as JSON lines to stdout until killed.
# Scoped to a single target app (by process name) when -TargetApp is given —
# events are only emitted while THAT app is the foreground window, so switching
# to another app (email, browser, password manager, etc.) is silently ignored,
# not captured. This process does its own polling loop; the parent (server.ts)
# spawns it once on "start recording" and kills it on "stop recording" — nothing
# here writes to any file, it only prints to stdout for the parent to read.
param(
    [string]$TargetApp = ""
)

Add-Type -AssemblyName System.Windows.Forms

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class JarvisInput {
    [DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
}
"@

function Get-ForegroundProcessName {
    try {
        $hwnd = [JarvisInput]::GetForegroundWindow()
        if ($hwnd -eq [IntPtr]::Zero) { return "" }
        $procId = 0
        [void][JarvisInput]::GetWindowThreadProcessId($hwnd, [ref]$procId)
        $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
        if ($proc) { return $proc.ProcessName } else { return "" }
    } catch { return "" }
}

function Emit($obj) {
    $json = $obj | ConvertTo-Json -Compress
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
}

# Practical typing set: digits, letters, and the handful of control keys needed
# to tell whole words/queries apart. Not a full keyboard map — this is for
# "what did the user type into the search box," not a general-purpose logger.
$keyMap = @{
    0x08 = "Backspace"; 0x09 = "Tab"; 0x0D = "Enter"; 0x20 = "Space"; 0x1B = "Escape"
}
for ($i = 0x30; $i -le 0x39; $i++) { $keyMap[$i] = [char]$i }  # 0-9
for ($i = 0x41; $i -le 0x5A; $i++) { $keyMap[$i] = [char]$i }  # A-Z

$prevKeyState = @{}
foreach ($vk in $keyMap.Keys) { $prevKeyState[$vk] = $false }
$prevMouseDown = $false

while ($true) {
    $fgProcess = Get-ForegroundProcessName
    $inScope = (-not $TargetApp) -or ($fgProcess -ieq $TargetApp)

    $mouseDown = ([JarvisInput]::GetAsyncKeyState(0x01) -band 0x8000) -ne 0
    $shiftDown = ([JarvisInput]::GetAsyncKeyState(0x10) -band 0x8000) -ne 0

    if ($inScope) {
        if ($mouseDown -and -not $prevMouseDown) {
            $pos = [System.Windows.Forms.Cursor]::Position
            Emit ([PSCustomObject]@{ type = "click"; x = $pos.X; y = $pos.Y; app = $fgProcess; t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() })
        }

        foreach ($vk in $keyMap.Keys) {
            $down = ([JarvisInput]::GetAsyncKeyState($vk) -band 0x8000) -ne 0
            if ($down -and -not $prevKeyState[$vk]) {
                $label = $keyMap[$vk]
                if ($label.Length -eq 1 -and $label -cmatch '[A-Z]') {
                    if (-not $shiftDown) { $label = ([string]$label).ToLower() }
                }
                Emit ([PSCustomObject]@{ type = "key"; key = $label; app = $fgProcess; t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() })
            }
            $prevKeyState[$vk] = $down
        }
    } else {
        foreach ($vk in $keyMap.Keys) { $prevKeyState[$vk] = $false }
    }

    $prevMouseDown = $mouseDown
    Start-Sleep -Milliseconds 30
}
