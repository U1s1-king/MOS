# MOS bridge system-action helper (Windows only).
#
# Invoked by bridge/server.mjs AFTER strict validation of the action/target/direction.
# User-supplied text and search queries arrive as base64-encoded UTF-8 so no user string is
# ever interpolated into a command line or a PowerShell expression. No arbitrary shell,
# command or URL is accepted here: every action maps to a fixed, allowlisted operation.
#
# Usage:
#   powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File bridge/system.ps1 `
#     -Action <launch|launchApp|openSite|search|fileSearch|type|screenshot|lock|minimizeAll|volume|media> [options] [-ValidateOnly]
#
# Options:
#   launch       -Target <browser|edge|chrome|notepad|calculator|explorer|settings|camera|terminal|paint|vscode>
#   launchApp    -AppB64 <base64 utf8>   (Start Menu shortcut name)
#   openSite     -Site <bilibili|baidu|google|youtube|github|zhihu|taobao|jd|weibo|douyin|xiaohongshu|translate>
#   search       -QueryB64 <base64 utf8>
#   fileSearch   -QueryB64 <base64 utf8> (opens Explorer search)
#   type         -TextB64 <base64 utf8>
#   screenshot   (saves primary screen PNG to Pictures\MOS-Screenshots)
#   volume       -Direction <up|down|mute>
#   media        -Command <playpause|next|prev|stop>
#   lock / minimizeAll   (no extra options)
#
# stdout: one compact JSON line {"ok":true,"action":"...","detail":"..."} (and validateOnly:true
#         when -ValidateOnly is passed; -ValidateOnly never touches the system).
# stderr: "[system] <message>" on failure; exit code 1 on failure, 0 on success.
#
# ASCII-only on purpose: Windows PowerShell 5.1 reads BOM-less files as ANSI.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Action,
  [string]$Target = '',
  [string]$QueryB64 = '',
  [string]$TextB64 = '',
  [string]$Direction = '',
  [string]$Command = '',
  [string]$AppB64 = '',
  [string]$Site = '',
  [switch]$ValidateOnly
)

$ErrorActionPreference = 'Stop'

$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

function Fail {
  param([string]$Message)
  try {
    [Console]::Error.WriteLine('[system] ' + $Message)
    [Console]::Error.Flush()
  } catch {}
  exit 1
}

function Write-Result {
  param([string]$Detail)
  $obj = [ordered]@{ ok = $true; action = $Action; detail = $Detail }
  if ($ValidateOnly) { $obj['validateOnly'] = $true }
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}

function Decode-B64 {
  param([string]$Value, [string]$Name)
  if ([string]::IsNullOrWhiteSpace($Value)) { throw ("Missing " + $Name) }
  try {
    return [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Value))
  } catch {
    throw ("Invalid base64 payload for " + $Name)
  }
}

function Find-Executable {
  param([string]$Name, [string[]]$Candidates)
  $cmd = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd -and $cmd.Source) { return $cmd.Source }
  foreach ($candidate in $Candidates) {
    if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) { return $candidate }
  }
  return ''
}

function Ensure-KeySender {
  if ('MocapSystemNative' -as [type]) { return }
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class MocapSystemNative {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void Key(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
  }
  public static void Chord(byte mod, byte vk) {
    keybd_event(mod, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
    keybd_event(mod, 0, 2, UIntPtr.Zero);
  }
}
"@
}

function Set-ClipboardText {
  param([string]$Text)
  for ($i = 0; $i -lt 10; $i++) {
    try { Set-Clipboard -Value $Text; return } catch { Start-Sleep -Milliseconds 80 }
  }
  # Fallback for hosts where the Set-Clipboard cmdlet is unavailable: WinForms clipboard.
  Add-Type -AssemblyName System.Windows.Forms
  for ($i = 0; $i -lt 6; $i++) {
    try { [System.Windows.Forms.Clipboard]::SetText($Text); return } catch { Start-Sleep -Milliseconds 80 }
  }
  throw 'Failed to put text on the clipboard'
}

function Resolve-LaunchTarget {
  param([string]$Name)
  switch ($Name) {
    'browser' { return 'https://www.bing.com/' }
    'edge' {
      $p = Find-Executable 'msedge.exe' @(
        (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
        (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
      )
      if (-not $p) { throw 'Microsoft Edge not found' }
      return $p
    }
    'chrome' {
      $p = Find-Executable 'chrome.exe' @(
        (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe')
      )
      if (-not $p) { throw 'Google Chrome not found' }
      return $p
    }
    'notepad' {
      $p = Find-Executable 'notepad.exe' @()
      if ($p) { return $p }
      return 'notepad.exe'
    }
    'calculator' {
      $p = Find-Executable 'calc.exe' @()
      if ($p) { return $p }
      return 'calc.exe'
    }
    'explorer' {
      $p = Find-Executable 'explorer.exe' @()
      if ($p) { return $p }
      return 'explorer.exe'
    }
    'paint' {
      $p = Find-Executable 'mspaint.exe' @()
      if ($p) { return $p }
      return 'mspaint.exe'
    }
    'settings' { return 'ms-settings:' }
    'camera' { return 'microsoft.windows.camera:' }
    'terminal' {
      $p = Find-Executable 'wt.exe' @()
      if ($p) { return $p }
      $c = Find-Executable 'cmd.exe' @((Join-Path $env:WINDIR 'system32\cmd.exe'))
      if ($c) { return $c }
      return 'cmd.exe'
    }
    'vscode' {
      $cmd = Get-Command 'code.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
      if (-not $cmd) { $cmd = Get-Command 'code' -ErrorAction SilentlyContinue | Select-Object -First 1 }
      if (-not $cmd) { $cmd = Get-Command 'code.cmd' -ErrorAction SilentlyContinue | Select-Object -First 1 }
      if ($cmd -and $cmd.Source) {
        if ($cmd.Source -match '\.exe$') { return $cmd.Source }
        # code.cmd lives in <VS Code>\bin; prefer the real GUI executable next to it.
        $installRoot = Split-Path (Split-Path $cmd.Source -Parent) -Parent
        $exe = Join-Path $installRoot 'Code.exe'
        if (Test-Path -LiteralPath $exe -PathType Leaf) { return $exe }
        return $cmd.Source
      }
      $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code\Code.exe'),
        (Join-Path $env:ProgramFiles 'Microsoft VS Code\Code.exe')
      )
      foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
      }
      throw 'VS Code (code) not found'
    }
    default { throw ("Unsupported launch target: " + $Name) }
  }
}

# Resolve an app name to an installed Start Menu shortcut (.lnk). Only shortcuts
# under the current/all-users Start Menu are eligible; no arbitrary paths or commands.
# This file is ASCII-only (Windows PowerShell 5.1 reads BOM-less files as ANSI);
# localized aliases are resolved in bridge/server.mjs before the name is sent here.
function Normalize-AppName {
  param([string]$Value)
  if ($null -eq $Value) { return '' }
  return (($Value.ToLowerInvariant() -replace '[\s_\-\.\(\)\[\]\x27\x22]', ''))
}

function Resolve-InstalledApp {
  param([string]$Name)
  $target = $Name.Trim()
  $wanted = Normalize-AppName $target
  if (-not $wanted) { throw 'Empty app name' }
  $catalog = @()
  try {
    foreach ($a in @(Get-StartApps -ErrorAction SilentlyContinue)) {
      $n = [string]$a.Name
      $id = [string]$a.AppID
      if ($n -and $id) { $catalog += [pscustomobject]@{ Name = $n; Kind = 'aumid'; Target = $id } }
    }
  } catch {}
  $roots = @(
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
    (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')
  )
  foreach ($root in $roots) {
    if (-not (Test-Path -LiteralPath $root)) { continue }
    $files = @(Get-ChildItem -LiteralPath $root -Recurse -Filter '*.lnk' -File -ErrorAction SilentlyContinue)
    foreach ($f in $files) {
      $catalog += [pscustomobject]@{ Name = [System.IO.Path]::GetFileNameWithoutExtension($f.Name); Kind = 'lnk'; Target = $f.FullName }
    }
  }
  $best = $null
  $bestScore = 0
  foreach ($entry in $catalog) {
    $n = Normalize-AppName ([string]$entry.Name)
    if (-not $n) { continue }
    $score = 0
    if ($n -eq $wanted) { $score = 100 }
    elseif ($n.StartsWith($wanted)) { $score = 80 }
    elseif ($wanted.StartsWith($n)) { $score = 70 }
    elseif ($n.Contains($wanted)) { $score = 60 }
    elseif ($wanted.Length -ge 2 -and $n.Length -ge 2 -and $wanted.Contains($n)) { $score = 50 }
    if ($score -gt $bestScore) { $bestScore = $score; $best = $entry }
  }
  if (-not $best) {
    throw ("App not found in Start Menu: " + $Name + ". Use the name shown in the Start Menu, or a built-in target such as browser / notepad.")
  }
  return $best
}

$SiteTargets = @{
  'bilibili' = 'https://www.bilibili.com/'
  'baidu' = 'https://www.baidu.com/'
  'google' = 'https://www.google.com/'
  'youtube' = 'https://www.youtube.com/'
  'github' = 'https://github.com/'
  'zhihu' = 'https://www.zhihu.com/'
  'taobao' = 'https://www.taobao.com/'
  'jd' = 'https://www.jd.com/'
  'weibo' = 'https://weibo.com/'
  'douyin' = 'https://www.douyin.com/'
  'xiaohongshu' = 'https://www.xiaohongshu.com/'
  'translate' = 'https://translate.google.com/'
}

# Fixed allowlists (defence in depth: server.mjs validates too).
$LaunchTargets = @('browser', 'edge', 'chrome', 'notepad', 'calculator', 'explorer', 'settings', 'camera', 'terminal', 'paint', 'vscode')
$MaxQueryChars = 300
$MaxTextChars = 2000

try {
  switch ($Action) {
    'launch' {
      if ($LaunchTargets -notcontains $Target) { throw ("Unsupported launch target: " + $Target) }
      $app = Resolve-LaunchTarget $Target
      $detail = 'start ' + $app
      if (-not $ValidateOnly) {
        Start-Process -FilePath $app | Out-Null
      }
      Write-Result $detail
    }

    'launchApp' {
      $appName = (Decode-B64 $AppB64 'app').Trim()
      if ([string]::IsNullOrEmpty($appName)) { throw 'Empty app name' }
      if ($appName.Length -gt 48) { throw 'App name too long' }
      if ($appName -match '[\\/:*?"<>|;&$`]' -or $appName -eq '.' -or $appName -eq '..') { throw 'App name contains invalid characters' }
      $detail = 'launch app ' + $appName
      if (-not $ValidateOnly) {
        $hit = Resolve-InstalledApp $appName
        $detail = 'start ' + [string]$hit.Name
        if ($hit.Kind -eq 'aumid') {
          Start-Process -FilePath 'explorer.exe' -ArgumentList ('shell:AppsFolder\' + [string]$hit.Target) | Out-Null
        } else {
          Start-Process -FilePath ([string]$hit.Target) | Out-Null
        }
      }
      Write-Result $detail
    }

    'openSite' {
      $key = $Site.Trim().ToLowerInvariant()
      if (-not $SiteTargets.ContainsKey($key)) { throw ("Unsupported site: " + $Site) }
      $url = $SiteTargets[$key]
      if (-not $ValidateOnly) {
        Start-Process -FilePath $url | Out-Null
      }
      Write-Result ('open site ' + $url)
    }

    'search' {
      $query = (Decode-B64 $QueryB64 'query').Trim()
      if ([string]::IsNullOrEmpty($query)) { throw 'Empty search query' }
      if ($query.Length -gt $MaxQueryChars) { throw ("Search query too long (max " + $MaxQueryChars + " chars)") }
      if ($query.IndexOf([char]0) -ge 0) { throw 'Search query contains a NUL character' }
      # Fixed https://www.bing.com/search?q=... target only; the query is URL-encoded, never a URL.
      $url = 'https://www.bing.com/search?q=' + [System.Uri]::EscapeDataString($query)
      if (-not $ValidateOnly) {
        Start-Process -FilePath $url | Out-Null
      }
      Write-Result $url
    }

    'fileSearch' {
      $query = (Decode-B64 $QueryB64 'query').Trim()
      if ([string]::IsNullOrEmpty($query)) { throw 'Empty file search query' }
      if ($query.Length -gt 120) { throw ("File search query too long (max 120 chars)") }
      if ($query.IndexOf([char]0) -ge 0) { throw 'File search query contains a NUL character' }
      $uri = 'search-ms:query=' + [System.Uri]::EscapeDataString($query) + '&crumb=location:'
      if (-not $ValidateOnly) {
        Start-Process -FilePath $uri | Out-Null
      }
      Write-Result ('file search ' + $query.Length + ' chars')
    }

    'type' {
      $text = Decode-B64 $TextB64 'text'
      if ([string]::IsNullOrEmpty($text)) { throw 'Empty text' }
      if ($text.Length -gt $MaxTextChars) { throw ("Text too long (max " + $MaxTextChars + " chars)") }
      if ($text.IndexOf([char]0) -ge 0) { throw 'Text contains a NUL character' }
      $detail = 'paste ' + $text.Length + ' chars via clipboard + Ctrl+V'
      if (-not $ValidateOnly) {
        Set-ClipboardText $text
        Start-Sleep -Milliseconds 120
        Ensure-KeySender
        # Ctrl+V to whichever window is currently in the foreground.
        [MocapSystemNative]::Chord(0x11, 0x56)
        Start-Sleep -Milliseconds 80
      }
      Write-Result $detail
    }

    'lock' {
      if (-not $ValidateOnly) {
        Start-Process -FilePath 'rundll32.exe' -ArgumentList 'user32.dll,LockWorkStation' | Out-Null
      }
      Write-Result 'LockWorkStation'
    }

    'minimizeAll' {
      $detail = 'minimize all windows (Shell.Application.MinimizeAll, Win+D fallback)'
      if (-not $ValidateOnly) {
        $done = $false
        try {
          $shell = New-Object -ComObject Shell.Application
          $shell.MinimizeAll()
          [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
          $done = $true
        } catch {
          $done = $false
        }
        if (-not $done) {
          Ensure-KeySender
          [MocapSystemNative]::Chord(0x5B, 0x44)
        }
        Start-Sleep -Milliseconds 100
      }
      Write-Result $detail
    }

    'screenshot' {
      $detail = 'screenshot saved to Pictures\MOS-Screenshots'
      if (-not $ValidateOnly) {
        Add-Type -AssemblyName System.Windows.Forms
        Add-Type -AssemblyName System.Drawing
        $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        try {
          $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
        } finally {
          $g.Dispose()
        }
        $dir = Join-Path ([Environment]::GetFolderPath('MyPictures')) 'MOS-Screenshots'
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        $file = Join-Path $dir ('mos-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.png')
        $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
        $detail = 'screenshot ' + $file
      }
      Write-Result $detail
    }

    'volume' {
      $dir = $Direction.Trim().ToLowerInvariant()
      $presses = 0
      $vk = 0
      if ($dir -eq 'up') { $vk = 0xAF; $presses = 4 }
      elseif ($dir -eq 'down') { $vk = 0xAE; $presses = 4 }
      elseif ($dir -eq 'mute') { $vk = 0xAD; $presses = 1 }
      else { throw ("Unsupported volume direction: " + $Direction) }
      if (-not $ValidateOnly) {
        Ensure-KeySender
        for ($i = 0; $i -lt $presses; $i++) {
          [MocapSystemNative]::Key([byte]$vk)
          Start-Sleep -Milliseconds 40
        }
      }
      Write-Result ("volume " + $dir + " (" + $presses + " key press(es))")
    }

    'media' {
      $cmd = $Command.Trim().ToLowerInvariant()
      $vk = 0
      if ($cmd -eq 'playpause') { $vk = 0xB3 }
      elseif ($cmd -eq 'next') { $vk = 0xB0 }
      elseif ($cmd -eq 'prev') { $vk = 0xB1 }
      elseif ($cmd -eq 'stop') { $vk = 0xB2 }
      else { throw ("Unsupported media command: " + $Command) }
      if (-not $ValidateOnly) {
        Ensure-KeySender
        [MocapSystemNative]::Key([byte]$vk)
        Start-Sleep -Milliseconds 50
      }
      Write-Result ("media " + $cmd + " (media key 0x" + $vk.ToString('X2') + ")")
    }

    default { throw ("Unsupported system action: " + $Action) }
  }
} catch {
  Fail $_.Exception.Message
}

exit 0
