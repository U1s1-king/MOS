// 语音识别 sidecar 测试：离线 WAV 识别、错误路径、实时（麦克风）按 stdin 停止。
// 运行：node test/voice-sidecar.mjs
// 需要 Windows + System.Speech + 已安装 zh-CN 识别器（本机 MS-2052-80-DESK）与中文 TTS（Huihui）。
// 所有 WAV / 临时脚本都放在系统临时目录并在结束时清理，不写入仓库。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIDECAR = path.join(ROOT, 'scripts', 'voice_listen.ps1');
const PS = 'powershell.exe';
const PS_ARGS = ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File'];
const CJK = /[\u4e00-\u9fff]/;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mos-voice-test-'));
const t0 = Date.now();
const log = (...a) => console.log(`[voice-sidecar +${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

function runPsFile(file, args = [], { timeoutMs = 30000, stdin = 'ignore' } = {}) {
  return new Promise((resolve) => {
    const child = spawn(PS, [...PS_ARGS, file, ...args], { cwd: ROOT, windowsHide: true, stdio: [stdin, 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch {} }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: null, stdout, stderr, timedOut, error: err }); });
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout, stderr, timedOut }); });
  });
}

function parseEvents(stdout) {
  const events = [];
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    try { events.push(JSON.parse(line)); } catch { /* ignore non-JSON lines */ }
  }
  return events;
}

function runSidecar(args, opts = {}) {
  const startedAt = Date.now();
  return runPsFile(SIDECAR, args, opts).then((r) => {
    const events = parseEvents(r.stdout);
    return { ...r, events, elapsedMs: Date.now() - startedAt };
  });
}

// 实时模式：保持 stdin 打开，等到 ready/error 后按 stopMode 停止（'stop' 写 stop 行，'end' 关闭 stdin）。
function runLive({ stopMode = 'stop', timeoutMs = 12000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(PS, [...PS_ARGS, SIDECAR, '-Lang', 'zh-CN'], { cwd: ROOT, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const startedAt = Date.now();
    const events = [];
    let stdout = '';
    let stderr = '';
    let buf = '';
    let ready = false;
    let errored = false;
    let stopped = false;
    let finished = false;
    let stopTriggered = false;
    let timer = null;
    const finish = (extra = {}) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { child.kill(); } catch {}
      resolve({ events, stdout, stderr, ready, errored, stopped, elapsedMs: Date.now() - startedAt, ...extra });
    };
    const triggerStop = () => {
      if (stopTriggered || finished) return;
      stopTriggered = true;
      try {
        if (stopMode === 'end') child.stdin.end();
        else child.stdin.write('stop\n');
      } catch {}
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      stdout += d;
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        events.push(ev);
        if (ev.type === 'voice' && ev.event === 'ready') { ready = true; triggerStop(); }
        else if (ev.type === 'voice' && ev.event === 'error') { errored = true; }
        else if (ev.type === 'voice' && ev.event === 'stopped') {
          stopped = true;
        }
      }
    });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => finish({ error: err }));
    child.on('close', (code, signal) => finish({ code, signal }));
    timer = setTimeout(() => { finish({ timedOut: true }); }, timeoutMs);
  });
}

// Ctrl+C / CTRL_BREAK 测试装置：无控制台的测试环境里，直接 spawn 的 powershell 子进程收不到
// 控制台信号。这个临时 PowerShell 助手用 CreateProcess(CREATE_NEW_PROCESS_GROUP) 启动 sidecar
// （继承一个控制台），等它就绪后 GenerateConsoleCtrlEvent(CTRL_BREAK_EVENT) 发给该进程组，
// 并回报 sidecar 的退出码。sidecar 的 stdout 直接继承到本测试的 stdout 管道。
const SIGINT_HARNESS_PS = `
param([string]$CommandLine, [string]$Cwd, [int]$WaitMs = 2600)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class MosSigintHarness {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct STARTUPINFO {
    public int cb;
    public string lpReserved;
    public string lpDesktop;
    public string lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2;
    public IntPtr lpReserved2;
    public IntPtr hStdInput, hStdOutput, hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct PROCESS_INFORMATION {
    public IntPtr hProcess, hThread;
    public int dwProcessId, dwThreadId;
  }
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AllocConsole();
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr GetStdHandle(int nStdHandle);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetHandleInformation(IntPtr hObject, int dwMask, int dwFlags);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool CreatePipe(out IntPtr hReadPipe, out IntPtr hWritePipe, IntPtr lpPipeAttributes, uint nSize);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool CreateProcess(string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GenerateConsoleCtrlEvent(uint dwCtrlEvent, uint dwProcessGroupId);
  [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr hObject);
  [DllImport("kernel32.dll")] static extern void Sleep(uint ms);

  public static int Run(string commandLine, string cwd, int waitMs) {
    IntPtr outHandle = GetStdHandle(-11);
    IntPtr errHandle = GetStdHandle(-12);
    IntPtr stdinRead, stdinWrite;
    if (!CreatePipe(out stdinRead, out stdinWrite, IntPtr.Zero, 0)) { Console.Error.WriteLine("HARNESS pipe-failed " + Marshal.GetLastWin32Error()); return 91; }
    SetHandleInformation(stdinRead, 1, 1);
    SetHandleInformation(outHandle, 1, 1);
    SetHandleInformation(errHandle, 1, 1);
    // Create a console if this helper has none; AllocConsole fails harmlessly if one exists.
    AllocConsole();
    STARTUPINFO si = new STARTUPINFO();
    si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
    si.dwFlags = 0x00000100;
    si.hStdInput = stdinRead;
    si.hStdOutput = outHandle;
    si.hStdError = errHandle;
    PROCESS_INFORMATION pi;
    StringBuilder cmd = new StringBuilder(commandLine);
    bool ok = CreateProcess(null, cmd, IntPtr.Zero, IntPtr.Zero, true, 0x00000200, IntPtr.Zero, cwd, ref si, out pi);
    if (!ok) { Console.Error.WriteLine("HARNESS create-failed " + Marshal.GetLastWin32Error()); return 93; }
    Sleep((uint)waitMs);
    bool sig = GenerateConsoleCtrlEvent(1, (uint)pi.dwProcessId);
    int sigErr = Marshal.GetLastWin32Error();
    uint wr = WaitForSingleObject(pi.hProcess, 6000);
    uint code = 0;
    GetExitCodeProcess(pi.hProcess, out code);
    Console.Error.WriteLine("HARNESS sig=" + sig + " sigErr=" + sigErr + " wait=" + wr + " exit=" + code);
    CloseHandle(pi.hThread); CloseHandle(pi.hProcess); CloseHandle(stdinRead); CloseHandle(stdinWrite);
    return (int)code;
  }
}
"@
$code = [MosSigintHarness]::Run($CommandLine, $Cwd, $WaitMs)
Write-Host "HARNESS_RESULT $code"
`;

function runSigint({ waitMs = 2600, timeoutMs = 18000 } = {}) {
  return new Promise((resolve) => {
    const harnessPath = path.join(tmpDir, 'sigint-harness.ps1');
    fs.writeFileSync(harnessPath, SIGINT_HARNESS_PS, 'ascii');
    const cmdLine = `powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "${SIDECAR}" -Lang zh-CN`;
    const child = spawn(PS, [...PS_ARGS, harnessPath, '-CommandLine', cmdLine, '-Cwd', ROOT, '-WaitMs', String(waitMs)], { cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const startedAt = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch {} }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: null, stdout, stderr, timedOut, error: err, elapsedMs: Date.now() - startedAt }); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const events = parseEvents(stdout);
      const resultMatch = /HARNESS_RESULT\s+(-?\d+)/.exec(stdout);
      const sigMatch = /HARNESS sig=(\w+)/.exec(stderr);
      const exitMatch = /HARNESS .*exit=(-?\d+)/.exec(stderr);
      resolve({
        code,
        signal,
        stdout,
        stderr,
        timedOut,
        events,
        harnessResult: resultMatch ? Number(resultMatch[1]) : null,
        signalDelivered: sigMatch ? sigMatch[1].toLowerCase() === 'true' : false,
        childExit: exitMatch ? Number(exitMatch[1]) : null,
        elapsedMs: Date.now() - startedAt,
      });
    });
  });
}

let failed = false;
try {
  // ---------- 1) 用 SAPI Huihui 合成中文 WAV（临时目录） ----------
  const genScript = path.join(tmpDir, 'gen-tts.ps1');
  fs.writeFileSync(genScript, [
    'param([string]$OutPath, [string]$TextB64)',
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Speech',
    "$text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TextB64))",
    '$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    "$name = ''",
    'foreach ($v in $synth.GetInstalledVoices()) { if ($v.VoiceInfo.Culture.Name -eq \'zh-CN\') { $name = $v.VoiceInfo.Name; break } }',
    "if (-not $name) { throw 'No zh-CN TTS voice installed' }",
    '$synth.SelectVoice($name)',
    '$synth.SetOutputToWaveFile($OutPath)',
    '$synth.Speak($text)',
    '$synth.SetOutputToNull()',
    '$synth.Dispose()',
  ].join('\r\n'), 'ascii');
  const wavPath = path.join(tmpDir, 'open-browser.wav');
  const phrase = '打开浏览器';
  const gen = await runPsFile(genScript, ['-OutPath', wavPath, '-TextB64', Buffer.from(phrase, 'utf8').toString('base64')], { timeoutMs: 20000 });
  assert.equal(gen.code, 0, `TTS generation failed: ${gen.stderr}`);
  assert.ok(fs.statSync(wavPath).size > 2000, 'generated WAV should not be empty');
  log(`TTS WAV generated (${fs.statSync(wavPath).size} bytes) for phrase "${phrase}"`);

  // ---------- 2) WaveFile 离线识别：ready -> result(中文) -> stopped(eof)，干净退出 ----------
  const good = await runSidecar(['-Lang', 'zh-CN', '-WaveFile', wavPath], { timeoutMs: 25000 });
  log(`wave run: exit=${good.code} elapsed=${good.elapsedMs}ms events=${good.events.map((e) => e.event || e.type).join(',')}`);
  assert.equal(good.timedOut, false, 'wave recognition must not hang');
  assert.equal(good.code, 0, `wave recognition should exit 0; stderr=${good.stderr}`);
  assert.ok(good.elapsedMs < 20000, `wave recognition too slow: ${good.elapsedMs}ms`);
  const ready = good.events.find((e) => e.type === 'voice' && e.event === 'ready');
  assert.ok(ready, 'expected voice/ready event');
  assert.equal(ready.engine, 'sapi');
  assert.equal(ready.lang, 'zh-CN');
  assert.equal(ready.input, 'wave');
  const results = good.events.filter((e) => e.type === 'voice' && e.event === 'result');
  assert.ok(results.length >= 1, `expected at least one voice/result, got: ${good.stdout}`);
  const result = results[results.length - 1];
  assert.ok(typeof result.text === 'string' && result.text.length > 0, 'result text should be non-empty');
  assert.match(result.text, CJK, `result text should contain Chinese: ${JSON.stringify(result.text)}`);
  assert.equal(result.lang, 'zh-CN');
  assert.equal(result.final, true);
  assert.ok(typeof result.confidence === 'number' && result.confidence >= 0 && result.confidence <= 1, 'confidence in 0..1');
  assert.ok(result.text.includes('打开') || result.text.includes('浏览器'), `unexpected transcript: ${result.text}`);
  const stopped = good.events.filter((e) => e.type === 'voice' && e.event === 'stopped').pop();
  assert.ok(stopped, 'expected voice/stopped event');
  assert.equal(stopped.reason, 'eof');
  log(`wave result: "${result.text}" confidence=${result.confidence} -> stopped(eof), exit 0`);

  // ---------- 3) 错误路径：坏 WAV / 不存在的 WAV / 不支持的语言 都要发 error 并退出 ----------
  const badWav = path.join(tmpDir, 'not-a-wave.wav');
  fs.writeFileSync(badWav, 'this is not a wave file');
  const badWaveRun = await runSidecar(['-Lang', 'zh-CN', '-WaveFile', badWav], { timeoutMs: 15000 });
  log(`bad wave: exit=${badWaveRun.code} events=${badWaveRun.events.map((e) => e.event).join(',')}`);
  assert.equal(badWaveRun.timedOut, false, 'bad wave run must not hang');
  assert.notEqual(badWaveRun.code, 0, 'bad wave should exit non-zero');
  assert.ok(badWaveRun.events.some((e) => e.type === 'voice' && e.event === 'error' && e.message), 'bad wave should emit voice/error');
  const badWaveStopped = badWaveRun.events.filter((e) => e.type === 'voice' && e.event === 'stopped').pop();
  assert.ok(badWaveStopped, 'bad wave should emit voice/stopped');
  assert.equal(badWaveStopped.reason, 'error');
  assert.equal(badWaveRun.events.some((e) => e.type === 'voice' && e.event === 'result'), false, 'bad wave must not emit results');

  const missingRun = await runSidecar(['-Lang', 'zh-CN', '-WaveFile', path.join(tmpDir, 'missing.wav')], { timeoutMs: 15000 });
  assert.equal(missingRun.timedOut, false);
  assert.notEqual(missingRun.code, 0);
  assert.ok(missingRun.events.some((e) => e.type === 'voice' && e.event === 'error' && /not found/i.test(e.message || '')), 'missing wave should report error');
  assert.equal(missingRun.events.filter((e) => e.event === 'stopped').pop().reason, 'error');

  const badLangRun = await runSidecar(['-Lang', 'xx-YY', '-WaveFile', wavPath], { timeoutMs: 15000 });
  log(`bad lang: exit=${badLangRun.code} events=${badLangRun.events.map((e) => e.event).join(',')}`);
  assert.equal(badLangRun.timedOut, false, 'bad lang run must not hang');
  assert.notEqual(badLangRun.code, 0);
  const langError = badLangRun.events.find((e) => e.type === 'voice' && e.event === 'error');
  assert.ok(langError && /recognizer/i.test(langError.message || ''), `expected recognizer error, got: ${badLangRun.stdout}`);
  assert.equal(badLangRun.events.filter((e) => e.event === 'stopped').pop().reason, 'error');
  assert.equal(badLangRun.events.some((e) => e.event === 'ready'), false, 'bad lang must not emit ready');

  // ---------- 4) 实时模式：stdin 发 stop / 关闭 stdin 都要干净退出 ----------
  const liveStop = await runLive({ stopMode: 'stop' });
  log(`live stop: ready=${liveStop.ready} errored=${liveStop.errored} exit=${liveStop.code} elapsed=${liveStop.elapsedMs}ms events=${liveStop.events.map((e) => e.event).join(',')}`);
  assert.equal(liveStop.timedOut, undefined, `live stop timed out; stderr=${liveStop.stderr}`);
  if (!liveStop.ready) {
    // 没有麦克风 / 音频设备时 sidecar 会发 error 并停止；这属于环境限制而不是逻辑错误。
    assert.ok(liveStop.errored, `live mode neither ready nor error: ${liveStop.stdout}`);
    log('live mode skipped (no usable microphone/audio device in this environment)');
  } else {
    assert.equal(liveStop.stopped, true, 'expected stopped event');
    const liveStopped = liveStop.events.filter((e) => e.event === 'stopped').pop();
    assert.equal(liveStopped.reason, 'stdin');
    assert.equal(liveStop.code, 0, `live stop should exit 0; stderr=${liveStop.stderr}`);
    log(`live stop: stopped(stdin), exit 0 in ${liveStop.elapsedMs}ms`);

    const liveEof = await runLive({ stopMode: 'end' });
    log(`live stdin-close: ready=${liveEof.ready} exit=${liveEof.code} elapsed=${liveEof.elapsedMs}ms events=${liveEof.events.map((e) => e.event).join(',')}`);
    assert.equal(liveEof.timedOut, undefined, `live stdin-close timed out; stderr=${liveEof.stderr}`);
    assert.equal(liveEof.ready, true, 'live stdin-close run should become ready');
    assert.equal(liveEof.stopped, true, 'expected stopped event on stdin close');
    const eofStopped = liveEof.events.filter((e) => e.event === 'stopped').pop();
    assert.equal(eofStopped.reason, 'stdin-closed');
    assert.equal(liveEof.code, 0, `live stdin-close should exit 0; stderr=${liveEof.stderr}`);
    log(`live stdin-close: stopped(stdin-closed), exit 0 in ${liveEof.elapsedMs}ms`);
  }

  // ---------- 5) Ctrl+C / CTRL_BREAK：sidecar 应发 stopped(sigint) 并以 0 退出 ----------
  const sig = await runSigint();
  log(`sigint: delivered=${sig.signalDelivered} childExit=${sig.childExit} harness=${sig.harnessResult} elapsed=${sig.elapsedMs}ms events=${sig.events.map((e) => e.event).join(',')}${sig.signalDelivered ? '' : ' stderr=' + JSON.stringify((sig.stderr || '').trim().slice(-400))}`);
  assert.equal(sig.timedOut, false, `sigint run must not hang; stderr=${sig.stderr}`);
  if (!sig.signalDelivered) {
    // 某些无控制台 / 受限环境无法投递控制台信号：记录并跳过，不算逻辑失败。
    log('CTRL_BREAK could not be delivered in this environment; skipping SIGINT assertion');
  } else {
    assert.equal(sig.events.some((e) => e.type === 'voice' && e.event === 'ready'), true, 'sigint run should reach ready');
    const sigStopped = sig.events.filter((e) => e.type === 'voice' && e.event === 'stopped').pop();
    assert.ok(sigStopped, `sigint run should emit stopped; stdout=${sig.stdout}`);
    assert.equal(sigStopped.reason, 'sigint');
    assert.equal(sig.childExit, 0, `sidecar should exit 0 on Ctrl+C; stderr=${sig.stderr}`);
    assert.equal(sig.harnessResult, 0, `harness should report exit code 0; stderr=${sig.stderr}`);
    log(`sigint: stopped(sigint), sidecar exit 0 in ${sig.elapsedMs}ms`);
  }

  log('all voice sidecar checks passed');
} catch (err) {
  failed = true;
  console.error('[voice-sidecar] FAILED:', err && err.stack ? err.stack : err);
  process.exitCode = 1;
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
}
if (!failed) process.exitCode = 0;
