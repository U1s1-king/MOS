# Persistent mouse helper for bridge/server.mjs (Windows only).
# Reads commands from stdin:
#   move <nx> <ny>   normalized 0..1 coordinates on the primary screen
#   click            left click at the current cursor position
#   down / up        press / release the left mouse button (for drag and click)
#   quit             exit
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class MocapMouse {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
}
"@

[void][MocapMouse]::SetProcessDPIAware()
$screenW = [MocapMouse]::GetSystemMetrics(0)
$screenH = [MocapMouse]::GetSystemMetrics(1)
if ($screenW -lt 1 -or $screenH -lt 1) { exit 1 }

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
}

# 进程退出时兜底松开左键，避免拖到一半退出后系统一直处于按下状态
[MocapMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
