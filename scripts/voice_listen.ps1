# MOS voice sidecar - local offline speech recognition (Windows System.Speech / SAPI).
#
# stdout: newline-delimited UTF-8 JSON only (one event per line, flushed immediately).
# stderr: diagnostics only.
#
# Events:
#   {"type":"voice","event":"ready","engine":"sapi","lang":"zh-CN","input":"mic|wave"}
#   {"type":"voice","event":"interim","text":"...","confidence":0.5,"lang":"zh-CN","final":false}
#   {"type":"voice","event":"result","text":"...","confidence":0.82,"lang":"zh-CN","final":true}
#   {"type":"voice","event":"rejected","text":"...","confidence":0.1,"lang":"zh-CN","final":true}
#   {"type":"voice","event":"error","code":"init|recognize","message":"..."}
#   {"type":"voice","event":"stopped","reason":"eof|stdin|stdin-closed|sigint|timeout|error"}
#
# Modes:
#   default          - recognize from the default microphone until stopped (stop/quit on stdin,
#                      stdin EOF, Ctrl+C, or -TimeoutSeconds). Uses continuous recognition.
#   -WaveFile <wav>  - recognize a 16-bit PCM WAV file; exits at EOF. No microphone is opened.
#
# The script is intentionally ASCII-only: Windows PowerShell 5.1 reads BOM-less files as ANSI.
[CmdletBinding()]
param(
  [string]$Lang = 'zh-CN',
  [string]$WaveFile = '',
  [double]$TimeoutSeconds = 0
)

$ErrorActionPreference = 'Stop'

$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

function Write-Diag {
  param([string]$Message)
  try {
    [Console]::Error.WriteLine('[voice] ' + $Message)
    [Console]::Error.Flush()
  } catch {}
}

function Write-VoiceEvent {
  param([System.Collections.IDictionary]$Fields)
  $obj = [ordered]@{ type = 'voice' }
  foreach ($key in $Fields.Keys) { $obj[$key] = $Fields[$key] }
  $json = $obj | ConvertTo-Json -Compress -Depth 8
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

function Write-VoiceError {
  param([string]$Message, [string]$Code = 'error')
  Write-VoiceEvent ([ordered]@{ event = 'error'; code = $Code; message = $Message })
}

function Normalize-VoiceText {
  param([string]$Text)
  if ($null -eq $Text) { return '' }
  $t = $Text.Trim()
  # SAPI dictation sometimes separates CJK tokens with spaces; join them so commands match.
  $t = [regex]::Replace($t, '(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])', '')
  $t = [regex]::Replace($t, '\s+', ' ')
  return $t.Trim()
}

# --- Native helper: reliable stdin / Ctrl+C watching (pure PowerShell event handlers are not
#     pumped while we block, so a tiny C# helper sets a flag that the main loop polls). ---
try {
  Add-Type -TypeDefinition @"
using System;
using System.Threading;
public static class MosVoiceControl {
  public static volatile bool StopRequested = false;
  public static volatile string StopReason = "";
  public static void Install() {
    try {
      Console.CancelKeyPress += delegate(object sender, ConsoleCancelEventArgs e) {
        e.Cancel = true;
        StopReason = "sigint";
        StopRequested = true;
      };
    } catch {}
  }
  public static void StartStdinWatcher() {
    Thread t = new Thread(delegate() {
      try {
        while (true) {
          string line = Console.In.ReadLine();
          if (line == null) { StopReason = "stdin-closed"; break; }
          string s = line.Trim().ToLowerInvariant();
          if (s == "stop" || s == "quit" || s == "exit") { StopReason = "stdin"; break; }
        }
      } catch { StopReason = "stdin-error"; }
      StopRequested = true;
    });
    t.IsBackground = true;
    t.Start();
  }
}
"@
} catch {
  Write-Diag ('failed to compile helper: ' + $_.Exception.Message)
  Write-VoiceError ('Failed to initialize native helper: ' + $_.Exception.Message) 'init'
  Write-VoiceEvent ([ordered]@{ event = 'stopped'; reason = 'error' })
  exit 1
}

[MosVoiceControl]::Install()

$useWave = -not [string]::IsNullOrWhiteSpace($WaveFile)
if (-not $useWave) { [MosVoiceControl]::StartStdinWatcher() }

# --- Build the recognizer and audio input. Any failure here is reported as a voice/error. ---
$engine = $null
$langName = $Lang
$subNames = @()
$initError = ''
try {
  Add-Type -AssemblyName System.Speech
  Add-Type -AssemblyName System.Core

  $requested = $null
  try {
    $requested = [System.Globalization.CultureInfo]::GetCultureInfo($Lang)
  } catch {
    throw ("Unknown language tag '" + $Lang + "'")
  }

  $installed = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())
  $match = $null
  foreach ($ri in $installed) {
    if ($ri.Culture.Name -ieq $Lang -or $ri.Culture.Name -ieq $requested.Name) { $match = $ri; break }
  }
  if ($null -eq $match) {
    $names = ''
    if ($installed.Count -gt 0) { $names = ($installed | ForEach-Object { $_.Culture.Name }) -join ', ' }
    if ([string]::IsNullOrWhiteSpace($names)) { $names = '(none)' }
    throw ("No speech recognizer installed for language '" + $Lang + "' (installed: " + $names + ")")
  }

  $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($match)
  $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
  $langName = $engine.RecognizerInfo.Culture.Name

  if ($useWave) {
    $wavePath = $WaveFile
    if (-not [System.IO.Path]::IsPathRooted($wavePath)) {
      $wavePath = Join-Path (Get-Location).Path $wavePath
    }
    if (-not (Test-Path -LiteralPath $wavePath -PathType Leaf)) {
      throw ("Wave file not found: " + $wavePath)
    }
    $engine.SetInputToWaveFile($wavePath)
    Write-Diag ('input: wave ' + $wavePath)
  } else {
    $engine.SetInputToDefaultAudioDevice()
    Write-Diag 'input: default audio device'
  }
} catch {
  $initError = $_.Exception.Message
  if ($null -ne $engine) {
    try { $engine.Dispose() } catch {}
    $engine = $null
  }
}

if ($null -ne $engine -and [string]::IsNullOrEmpty($initError)) {
  try {
    $subNames += (Register-ObjectEvent -InputObject $engine -EventName SpeechRecognized -SourceIdentifier 'MosVoice.Recognized').Name
    $subNames += (Register-ObjectEvent -InputObject $engine -EventName SpeechRecognitionRejected -SourceIdentifier 'MosVoice.Rejected').Name
    $subNames += (Register-ObjectEvent -InputObject $engine -EventName SpeechHypothesized -SourceIdentifier 'MosVoice.Hypothesized').Name
    $subNames += (Register-ObjectEvent -InputObject $engine -EventName RecognizeCompleted -SourceIdentifier 'MosVoice.Completed').Name
  } catch {
    $initError = 'Failed to hook recognizer events: ' + $_.Exception.Message
  }
}

if (-not [string]::IsNullOrEmpty($initError)) {
  Write-Diag ('init failed: ' + $initError)
  Write-VoiceError $initError 'init'
  Write-VoiceEvent ([ordered]@{ event = 'stopped'; reason = 'error' })
  exit 1
}

$inputMode = 'mic'
if ($useWave) { $inputMode = 'wave' }
Write-VoiceEvent ([ordered]@{ event = 'ready'; engine = 'sapi'; lang = $langName; input = $inputMode })

# Wait-Event -Timeout is unreliable in Windows PowerShell 5.1 (it can block forever when no
# events arrive), so a 100 ms timer feeds the event queue and keeps the stop/deadline polling
# loop responsive even while the microphone is silent.
$tickTimer = $null
$tickSource = 'MosVoice.Tick'
try {
  $tickTimer = New-Object System.Timers.Timer 100
  $tickTimer.AutoReset = $true
  [void](Register-ObjectEvent -InputObject $tickTimer -EventName Elapsed -SourceIdentifier $tickSource)
  $tickTimer.Start()
} catch {
  Write-Diag ('timer setup failed: ' + $_.Exception.Message)
  $tickTimer = $null
}

try {
  $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
} catch {
  $msg = 'Failed to start recognition: ' + $_.Exception.Message
  Write-Diag $msg
  Write-VoiceError $msg 'recognize'
  Write-VoiceEvent ([ordered]@{ event = 'stopped'; reason = 'error' })
  exit 1
}

# --- Event loop: Wait-Event pumps the PowerShell event queue, so registered recognizer events
#     are delivered here on the main thread. Stop requests / deadlines are polled every ~100 ms. ---
$deadline = [DateTime]::MaxValue
if ($TimeoutSeconds -gt 0) { $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds) }

$stopReason = ''
$exitCode = 0
$completed = $false
$completedError = $null
$lastInterim = ''

while ($true) {
  if ([MosVoiceControl]::StopRequested) {
    $stopReason = [MosVoiceControl]::StopReason
    if ([string]::IsNullOrEmpty($stopReason)) { $stopReason = 'stdin' }
    break
  }
  if ([DateTime]::UtcNow -ge $deadline) {
    $stopReason = 'timeout'
    break
  }

  $ev = Wait-Event
  while ($null -ne $ev) {
    $sourceId = $ev.SourceIdentifier
    $ea = $ev.SourceEventArgs
    try {
      if ($sourceId -eq 'MosVoice.Recognized') {
        $r = $ea.Result
        if ($null -ne $r) {
          $text = Normalize-VoiceText $r.Text
          if (-not [string]::IsNullOrEmpty($text)) {
            $conf = [Math]::Round([double]$r.Confidence, 4)
            $lastInterim = ''
            Write-VoiceEvent ([ordered]@{ event = 'result'; text = $text; confidence = $conf; lang = $langName; final = $true })
            Write-Diag ('result: ' + $text + ' (' + $conf + ')')
          }
        }
      } elseif ($sourceId -eq 'MosVoice.Rejected') {
        $r = $ea.Result
        if ($null -ne $r) {
          $text = Normalize-VoiceText $r.Text
          if (-not [string]::IsNullOrEmpty($text)) {
            $conf = [Math]::Round([double]$r.Confidence, 4)
            Write-VoiceEvent ([ordered]@{ event = 'rejected'; text = $text; confidence = $conf; lang = $langName; final = $true })
            Write-Diag ('rejected: ' + $text + ' (' + $conf + ')')
          }
        }
      } elseif ($sourceId -eq 'MosVoice.Hypothesized') {
        $r = $ea.Result
        if ($null -ne $r) {
          $text = Normalize-VoiceText $r.Text
          if (-not [string]::IsNullOrEmpty($text) -and $text -ne $lastInterim) {
            $lastInterim = $text
            $conf = [Math]::Round([double]$r.Confidence, 4)
            Write-VoiceEvent ([ordered]@{ event = 'interim'; text = $text; confidence = $conf; lang = $langName; final = $false })
          }
        }
      } elseif ($sourceId -eq 'MosVoice.Completed') {
        $completed = $true
        if ($null -ne $ea.Error) { $completedError = $ea.Error }
      }
    } catch {
      Write-Diag ('event handling failed: ' + $_.Exception.Message)
    } finally {
      try { Remove-Event -EventIdentifier $ev.EventIdentifier -ErrorAction SilentlyContinue } catch {}
    }
    $ev = Get-Event | Sort-Object TimeGenerated | Select-Object -First 1
  }

  if ($completed) {
    if ($null -ne $completedError) {
      $msg = $completedError.Message
      Write-Diag ('recognition failed: ' + $msg)
      Write-VoiceError $msg 'recognize'
      $stopReason = 'error'
      $exitCode = 1
    } else {
      $stopReason = 'eof'
    }
    break
  }
}

# --- Shutdown: never hang. Cancel recognition (unless it already completed), emit stopped. ---
# NOTE: we intentionally do NOT call $engine.Dispose() here. With a SpeechHypothesized
# subscription attached, disposing the engine makes powershell.exe take ~3.5 s to exit and
# return exit code 2 (an upstream System.Speech/PS eventing quirk). Cancelling and letting
# process teardown release the recognizer exits immediately with code 0.
if ($stopReason -ne 'eof' -and $null -ne $engine) {
  try { $engine.RecognizeAsyncCancel() } catch {}
}
if ($null -ne $engine) {
  Start-Sleep -Milliseconds 50
  $engine = $null
}
foreach ($name in $subNames) {
  try { Unregister-Event -SourceIdentifier $name -ErrorAction SilentlyContinue } catch {}
}
if ($null -ne $tickTimer) {
  try { $tickTimer.Stop() } catch {}
  try { $tickTimer.Dispose() } catch {}
  try { Unregister-Event -SourceIdentifier $tickSource -ErrorAction SilentlyContinue } catch {}
  $tickTimer = $null
}
Write-Diag ('stopping: ' + $stopReason)
Write-VoiceEvent ([ordered]@{ event = 'stopped'; reason = $stopReason })
exit $exitCode
