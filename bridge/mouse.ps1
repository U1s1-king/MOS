# Persistent mouse / media helper for bridge/server.mjs (Windows only).
# Reads commands from stdin:
#   move <nx> <ny>        normalized 0..1 coordinates on the primary screen
#   click                 left click at the current cursor position
#   down / up             press / release the left mouse button
#   media <cmd> <id>      media key: playpause | next | prev | stop ; prints "ok <id>"
#   volume <dir> <id>     volume key: up | down | mute ; prints "ok <id>"
#   ping <id>             liveness / latency probe ; prints "ok <id>"
#   quit                  exit
# Keeping one PowerShell process alive removes ~0.4-0.8s PowerShell startup from every
# media / volume action and keeps the heavy Add-Type work out of the hot path.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class MocapMouse {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void Key(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
  }
  public static void Volume(byte vk, int presses) {
    for (int i = 0; i < presses; i++) {
      Key(vk);
      if (i < presses - 1) System.Threading.Thread.Sleep(22);
    }
  }
}
"@

[void][MocapMouse]::SetProcessDPIAware()
$screenW = [MocapMouse]::GetSystemMetrics(0)
$screenH = [MocapMouse]::GetSystemMetrics(1)
if ($screenW -lt 1 -or $screenH -lt 1) { exit 1 }

$mediaKeys = @{ playpause = 0xB3; next = 0xB0; prev = 0xB1; stop = 0xB2 }
$volumeKeys = @{ up = 0xAF; down = 0xAE; mute = 0xAD }

function Write-Ack([string]$id, [bool]$ok) {
  if ($id -ne '') {
    if ($ok) { [Console]::Out.WriteLine('ok ' + $id) } else { [Console]::Out.WriteLine('err ' + $id) }
    [Console]::Out.Flush()
  }
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $line = $line.Trim()
  if ($line -eq '' -or $line -eq 'quit') {
    if ($line -eq 'quit') { break }
    continue
  }
  if ($line.StartsWith('move ')) {
    $parts = $line.Split(' ')
    if ($parts.Length -ge 3) {
      $nx = 0.0
      $ny = 0.0
      $okx = [double]::TryParse($parts[1], [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$nx)
      $oky = [double]::TryParse($parts[2], [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$ny)
      if ($okx -and $oky) {
        $nx = [Math]::Max(0.0, [Math]::Min(1.0, $nx))
        $ny = [Math]::Max(0.0, [Math]::Min(1.0, $ny))
        $x = [int][Math]::Round($nx * ($screenW - 1))
        $y = [int][Math]::Round($ny * ($screenH - 1))
        [void][MocapMouse]::SetCursorPos($x, $y)
      }
    }
    continue
  }
  if ($line -eq 'click') {
    [MocapMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 25
    [MocapMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    continue
  }
  if ($line -eq 'down') {
    [MocapMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    continue
  }
  if ($line -eq 'up') {
    [MocapMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    continue
  }
  $parts = $line.Split(' ')
  if ($parts.Length -ge 2 -and $parts[0] -eq 'ping') {
    Write-Ack $parts[1] $true
    continue
  }
  if ($parts.Length -ge 3 -and $parts[0] -eq 'media') {
    $cmd = $parts[1].Trim().ToLowerInvariant()
    $id = $parts[2]
    if ($mediaKeys.ContainsKey($cmd)) {
      [MocapMouse]::Key([byte]$mediaKeys[$cmd])
      Write-Ack $id $true
    } else {
      Write-Ack $id $false
    }
    continue
  }
  if ($parts.Length -ge 3 -and $parts[0] -eq 'volume') {
    $dir = $parts[1].Trim().ToLowerInvariant()
    $id = $parts[2]
    if ($volumeKeys.ContainsKey($dir)) {
      $presses = if ($dir -eq 'mute') { 1 } else { 4 }
      [MocapMouse]::Volume([byte]$volumeKeys[$dir], $presses)
      Write-Ack $id $true
    } else {
      Write-Ack $id $false
    }
    continue
  }
  $maybeId = if ($parts.Length -ge 2 -and $parts[1] -match '^\d+$') { $parts[1] } else { '' }
  Write-Ack $maybeId $false
}

# Process exit: release the left button so a crashed/half drag does not leave it held.
[MocapMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
