// 本地桥（bridge/server.mjs）语音 + 系统动作协议测试。
// 运行：node test/voice-actions.mjs
// 说明：
//   - 在随机空闲端口启动独立 bridge（MOS_WS_PORT），不干扰 8765 上正在运行的桥。
//   - 所有系统动作（launch / search / type / lock / minimizeAll / volume）只用 dryRun，
//     不会真的打开应用、锁屏、改音量或粘贴文字；用持久 PowerShell 助手列出 bridge 子进程，
//     确认 dryRun 与非法请求都没有产生任何子进程。
//   - 语音部分：dryRun 不启动 sidecar；真实 start/stop/restart 与“页面断开即停”会短暂打开
//     麦克风（若本机没有可用录音设备则自动跳过真实生命周期断言）。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[voice-actions +${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitFor(fn, timeoutMs, label, interval = 100) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      lastErr = err;
    }
    await sleep(interval);
  }
  throw new Error(`timeout waiting for ${label}${lastErr ? ': ' + lastErr.message : ''}`);
}

// 持久 PowerShell 子进程查询器：列出指定父进程的子进程（不反复启动 powershell，轮询快）。
const PROC_HELPER = `
$ErrorActionPreference = 'SilentlyContinue'
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $pidNum = 0
  if (-not [int]::TryParse($line.Trim(), [ref]$pidNum)) { [Console]::Out.WriteLine('[]'); [Console]::Out.Flush(); continue }
  $items = @(Get-CimInstance Win32_Process -Filter ("ParentProcessId = " + $pidNum) | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId; cmd = [string]$_.CommandLine } })
  $json = ConvertTo-Json -InputObject $items -Compress -Depth 4
  if ([string]::IsNullOrWhiteSpace($json)) { $json = '[]' }
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}
`;

class ProcWatcher {
  constructor() {
    this.proc = null;
    this.buf = '';
    this.pending = [];
  }
  async start() {
    const encoded = Buffer.from(PROC_HELPER, 'utf16le').toString('base64');
    this.proc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      cwd: ROOT,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', () => {});
    this.proc.stdout.on('data', (d) => {
      this.buf += d;
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        const p = this.pending.shift();
        if (!p) continue;
        try {
          const parsed = JSON.parse(line);
          p.resolve(Array.isArray(parsed) ? parsed : parsed ? [parsed] : []);
        } catch (err) {
          p.reject(err);
        }
      }
    });
    this.proc.on('exit', () => {
      for (const p of this.pending.splice(0)) p.reject(new Error('process watcher exited'));
    });
  }
  children(pid) {
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject };
      this.pending.push(waiter);
      try { this.proc.stdin.write(String(pid) + '\n'); } catch (err) { this.pending.pop(); reject(err); return; }
      setTimeout(() => {
        const i = this.pending.indexOf(waiter);
        if (i >= 0) { this.pending.splice(i, 1); reject(new Error('process watcher query timed out')); }
      }, 10000);
    });
  }
  stop() {
    try { this.proc && this.proc.stdin.end(); } catch {}
    try { this.proc && this.proc.kill(); } catch {}
  }
}

function connectClient(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const messages = [];
    const waiters = [];
    const scan = (w) => {
      for (let j = w.from; j < messages.length; j++) {
        if (w.pred(messages[j])) return messages[j];
      }
      return null;
    };
    const notify = () => {
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i];
        const found = scan(w);
        if (found) {
          waiters.splice(i, 1);
          clearTimeout(w.timer);
          w.resolve(found);
        }
      }
    };
    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(String(data)); } catch { return; }
      messages.push(msg);
      notify();
    });
    ws.once('error', (err) => reject(err));
    ws.once('open', () => {
      const client = {
        ws,
        messages,
        mark() { return messages.length; },
        send(payload) { ws.send(JSON.stringify(payload)); },
        waitMessage(pred, from = 0, timeoutMs = 8000, label = 'message') {
          const existing = scan({ pred, from });
          if (existing) return Promise.resolve(existing);
          return new Promise((res, rej) => {
            const w = { pred, from, resolve: res };
            w.timer = setTimeout(() => {
              const i = waiters.indexOf(w);
              if (i >= 0) waiters.splice(i, 1);
              rej(new Error(`timeout waiting for ${label}; recent=${JSON.stringify(messages.slice(-8))}`));
            }, timeoutMs);
            waiters.push(w);
          });
        },
        async request(payload, pred, label = 'ack', timeoutMs = 8000) {
          const from = messages.length;
          ws.send(JSON.stringify(payload));
          return client.waitMessage(pred, from, timeoutMs, label);
        },
        close() {
          return new Promise((resolve) => {
            if (ws.readyState === 3) return resolve();
            const timer = setTimeout(resolve, 800);
            ws.once('close', () => { clearTimeout(timer); resolve(); });
            try { ws.close(); } catch { clearTimeout(timer); resolve(); }
          });
        },
      };
      resolve(client);
    });
  });
}

const isAck = (action) => (m) => m && m.type === 'ack' && m.action === action;
const isVoice = (event) => (m) => m && m.type === 'voice' && m.event === event;

const LAUNCH_TARGETS = ['browser', 'edge', 'chrome', 'notepad', 'calculator', 'explorer', 'settings', 'camera', 'terminal', 'paint', 'vscode'];
const VOICE_KEYS = ['backspace', 'delete', 'copy', 'paste', 'cut', 'undo', 'selectAll', 'save', 'closeWindow', 'maximizeWindow', 'minimizeWindow', 'restoreWindow', 'tab', 'up', 'down'];
const LEGACY_KEYS = ['prev', 'next', 'appPrev', 'appNext', 'ctrlTabPrev', 'ctrlTab', 'pgup', 'pgdn', 'esc', 'space', 'enter', 'full'];

let failed = false;
let bridge = null;
let bridgeExited = false;
let bridgeLog = '';
let client = null;
let watcher = null;
const port = await freePort();
let bridgePid = null;

try {
  watcher = new ProcWatcher();
  await watcher.start();
  bridge = spawn(process.execPath, [path.join(ROOT, 'bridge', 'server.mjs')], {
    cwd: ROOT,
    env: { ...process.env, MOS_WS_PORT: String(port) },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  bridgePid = bridge.pid;
  bridge.stdout.setEncoding('utf8');
  bridge.stderr.setEncoding('utf8');
  bridge.stdout.on('data', (d) => { bridgeLog += d; });
  bridge.stderr.on('data', (d) => { bridgeLog += d; });
  bridge.on('exit', () => { bridgeExited = true; });
  await waitFor(() => bridgeExited || bridgeLog.includes(`ws://127.0.0.1:${port}`), 15000, 'bridge listening');
  assert.equal(bridgeExited, false, `bridge exited early:\n${bridgeLog}`);
  log(`bridge listening on isolated ws://127.0.0.1:${port} (pid=${bridgePid})`);

  const voiceChildren = async () => (await watcher.children(bridgePid)).filter((c) => /voice_listen\.ps1/i.test(c.cmd || ''));
  // 排除 Windows 给 bridge 进程附带的控制台宿主（conhost.exe），只统计 bridge 主动 spawn 的子进程。
  const allChildren = async () => (await watcher.children(bridgePid)).filter((c) => !/conhost\.exe|OpenConsole\.exe/i.test(c.cmd || ''));

  client = await connectClient(port);

  // ---------- 1) hello / ping（既有能力不回归） ----------
  const hello = await client.waitMessage((m) => m.type === 'hello', 0, 6000, 'hello');
  assert.equal(hello.ok, true);
  const pong = await client.request({ type: 'ping' }, (m) => m.type === 'pong', 'pong');
  assert.equal(pong.type, 'pong');
  log('hello + ping/pong ok');

  // ---------- 2) voice dryRun：只 ack，不 spawn、不伪造语音事件 ----------
  const markDry = client.mark();
  let ack = await client.request({ type: 'voice', action: 'start', lang: 'zh-CN', dryRun: true }, isAck('voice-start'), 'voice-start dryRun ack');
  assert.equal(ack.ok, true, `voice-start dryRun: ${JSON.stringify(ack)}`);
  assert.equal(ack.dryRun, true);
  ack = await client.request({ type: 'voice', action: 'start', lang: 'bad lang!', dryRun: true }, isAck('voice-start'), 'voice-start invalid lang ack');
  assert.equal(ack.ok, false, 'invalid lang must be rejected');
  assert.equal(ack.dryRun, true);
  ack = await client.request({ type: 'voice', action: 'stop', dryRun: true }, isAck('voice-stop'), 'voice-stop dryRun ack');
  assert.equal(ack.ok, true);
  assert.equal(ack.dryRun, true);
  ack = await client.request({ type: 'voice', action: 'bogus', dryRun: true }, isAck('voice-bogus'), 'voice-bogus ack');
  assert.equal(ack.ok, false);
  await sleep(700);
  assert.equal((await voiceChildren()).length, 0, 'dryRun voice start must not spawn voice_listen.ps1');
  const dryChildren = await allChildren();
  assert.equal(dryChildren.length, 0, `dryRun voice must not spawn any bridge child: ${JSON.stringify(dryChildren)}`);
  assert.equal(client.messages.slice(markDry).filter((m) => m.type === 'voice').length, 0, 'dryRun voice must not emit fake voice events');
  log('voice start/stop dryRun: ack ok, no sidecar spawned, no fake voice events');

  // ---------- 3) system dryRun 白名单 ----------
  for (const target of LAUNCH_TARGETS) {
    ack = await client.request({ type: 'system', action: 'launch', target, dryRun: true }, isAck('system-launch'), `system-launch ${target} ack`);
    assert.equal(ack.ok, true, `launch target ${target} should be accepted: ${JSON.stringify(ack)}`);
    assert.equal(ack.dryRun, true);
  }
  for (const target of ['cmd', 'powershell', 'calc', '', 'notepad; calc.exe', 'C:\\Windows\\System32\\cmd.exe']) {
    ack = await client.request({ type: 'system', action: 'launch', target, dryRun: true }, isAck('system-launch'), `system-launch invalid ${JSON.stringify(target)}`);
    assert.equal(ack.ok, false, `launch target ${JSON.stringify(target)} must be rejected: ${JSON.stringify(ack)}`);
    assert.equal(ack.dryRun, true);
  }
  ack = await client.request({ type: 'system', action: 'search', query: '今天的天气', dryRun: true }, isAck('system-search'), 'system-search ack');
  assert.equal(ack.ok, true);
  for (const query of ['', '   ', 'x'.repeat(301), 42, null]) {
    ack = await client.request({ type: 'system', action: 'search', query, dryRun: true }, isAck('system-search'), 'system-search invalid ack');
    assert.equal(ack.ok, false, `search query ${JSON.stringify(query)} must be rejected: ${JSON.stringify(ack)}`);
  }
  ack = await client.request({ type: 'system', action: 'type', text: '你好，世界', dryRun: true }, isAck('system-type'), 'system-type ack');
  assert.equal(ack.ok, true);
  for (const text of ['', 'x'.repeat(2001), 'bad\u0000text', 42]) {
    ack = await client.request({ type: 'system', action: 'type', text, dryRun: true }, isAck('system-type'), 'system-type invalid ack');
    assert.equal(ack.ok, false, `type text ${JSON.stringify(typeof text === 'string' ? text.slice(0, 12) : text)} must be rejected: ${JSON.stringify(ack)}`);
  }
  for (const action of ['lock', 'minimizeAll']) {
    ack = await client.request({ type: 'system', action, dryRun: true }, isAck('system-' + action), `system-${action} ack`);
    assert.equal(ack.ok, true, `system ${action}: ${JSON.stringify(ack)}`);
    assert.equal(ack.dryRun, true);
  }
  for (const direction of ['up', 'down', 'mute']) {
    ack = await client.request({ type: 'system', action: 'volume', direction, dryRun: true }, isAck('system-volume'), `system-volume ${direction} ack`);
    assert.equal(ack.ok, true);
    assert.equal(ack.dryRun, true);
  }
  ack = await client.request({ type: 'system', action: 'volume', direction: 'louder', dryRun: true }, isAck('system-volume'), 'system-volume invalid ack');
  assert.equal(ack.ok, false);
  for (const command of ['playpause', 'next', 'prev', 'stop']) {
    ack = await client.request({ type: 'system', action: 'media', command, dryRun: true }, isAck('system-media'), `system-media ${command} ack`);
    assert.equal(ack.ok, true, `system media ${command}: ${JSON.stringify(ack)}`);
    assert.equal(ack.dryRun, true);
  }
  for (const command of ['record', 'eject', '', 'playPause; calc.exe']) {
    ack = await client.request({ type: 'system', action: 'media', command, dryRun: true }, isAck('system-media'), `system-media invalid ${JSON.stringify(command)} ack`);
    assert.equal(ack.ok, false, `invalid media command must be rejected: ${JSON.stringify(command)}`);
  }
  // 新增：任意开始菜单应用（launchApp）/ 固定站点（openSite）/ 截图 / 找文件
  for (const appName of ['微信', '计算器', 'QQ音乐', 'Google Chrome']) {
    ack = await client.request({ type: 'system', action: 'launchApp', app: appName, dryRun: true }, isAck('system-launchApp'), `system-launchApp ${appName} ack`);
    assert.equal(ack.ok, true, `launchApp ${appName} should be accepted: ${JSON.stringify(ack)}`);
    assert.equal(ack.dryRun, true);
  }
  for (const appName of ['', '   ', 'a'.repeat(49), '../evil', 'a/b', 'a;calc.exe', 'C:\\Windows\\cmd.exe', 42, null]) {
    ack = await client.request({ type: 'system', action: 'launchApp', app: appName, dryRun: true }, isAck('system-launchApp'), `system-launchApp invalid ${JSON.stringify(appName)} ack`);
    assert.equal(ack.ok, false, `launchApp invalid app ${JSON.stringify(appName)} must be rejected: ${JSON.stringify(ack)}`);
  }
  for (const site of ['bilibili', 'baidu', 'github', 'translate']) {
    ack = await client.request({ type: 'system', action: 'openSite', site, dryRun: true }, isAck('system-openSite'), `system-openSite ${site} ack`);
    assert.equal(ack.ok, true, `openSite ${site} should be accepted: ${JSON.stringify(ack)}`);
    assert.equal(ack.dryRun, true);
  }
  for (const site of ['', 'evil.com', 'https://example.com', 'javascript:alert(1)', 42]) {
    ack = await client.request({ type: 'system', action: 'openSite', site, dryRun: true }, isAck('system-openSite'), `system-openSite invalid ${JSON.stringify(site)} ack`);
    assert.equal(ack.ok, false, `openSite invalid ${JSON.stringify(site)} must be rejected: ${JSON.stringify(ack)}`);
  }
  for (const action of ['screenshot', 'fileSearch', 'launchApp', 'openSite']) {
    if (action === 'screenshot') {
      ack = await client.request({ type: 'system', action, dryRun: true }, isAck('system-' + action), `system-${action} ack`);
      assert.equal(ack.ok, true, `system ${action}: ${JSON.stringify(ack)}`);
      assert.equal(ack.dryRun, true);
    }
  }
  ack = await client.request({ type: 'system', action: 'fileSearch', query: '预算表', dryRun: true }, isAck('system-fileSearch'), 'system-fileSearch ack');
  assert.equal(ack.ok, true);
  for (const query of ['', '   ', 'x'.repeat(121), 42, null]) {
    ack = await client.request({ type: 'system', action: 'fileSearch', query, dryRun: true }, isAck('system-fileSearch'), 'system-fileSearch invalid ack');
    assert.equal(ack.ok, false, `fileSearch query ${JSON.stringify(query)} must be rejected: ${JSON.stringify(ack)}`);
  }
  for (const [action, expected] of [['exec', 'system-exec'], ['openUrl', 'system-openUrl'], ['shell', 'system-shell']]) {
    ack = await client.request({ type: 'system', action, command: 'calc.exe', url: 'https://example.com', dryRun: true }, isAck(expected), `${expected} ack`);
    assert.equal(ack.ok, false, `system action ${action} must be rejected: ${JSON.stringify(ack)}`);
    assert.equal(ack.dryRun, true);
  }
  ack = await client.request({ type: 'system', dryRun: true }, isAck('system-unknown'), 'system-unknown ack');
  assert.equal(ack.ok, false);

  // 非 dryRun 的非法请求也必须被拒绝并且不 spawn
  ack = await client.request({ type: 'system', action: 'launch', target: 'cmd', dryRun: false }, isAck('system-launch'), 'non-dry invalid launch ack');
  assert.equal(ack.ok, false);
  assert.equal(ack.dryRun, false);
  ack = await client.request({ type: 'system', action: 'exec', command: 'calc.exe', dryRun: false }, isAck('system-exec'), 'non-dry invalid action ack');
  assert.equal(ack.ok, false);
  await sleep(500);
  assert.equal((await allChildren()).length, 0, 'dryRun / rejected system actions must not spawn anything');
  log(`system dryRun: ${LAUNCH_TARGETS.length} launch targets + launchApp/openSite/fileSearch/screenshot/search/type/lock/minimizeAll/volume/media accepted; invalid targets/commands/actions rejected; no child spawned`);

  // ---------- 4) 既有 action 按键 + 新增语音控制按键（dryRun ack） ----------
  for (const action of [...LEGACY_KEYS, ...VOICE_KEYS]) {
    ack = await client.request({ type: 'action', action, dryRun: true }, isAck(action), `action ${action} ack`);
    assert.equal(ack.dryRun, true, `action ${action} ack: ${JSON.stringify(ack)}`);
    assert.notEqual(ack.ok, false, `action ${action} should be accepted: ${JSON.stringify(ack)}`);
  }
  log(`action keys dryRun acks ok: legacy ${LEGACY_KEYS.length} + voice-control ${VOICE_KEYS.length}`);

  // ---------- 5) 真实语音生命周期：start → ready → 重启只保留一个 → stop → 页面断开即停 ----------
  const markStart = client.mark();
  const startAck = await client.request({ type: 'voice', action: 'start', lang: 'zh-CN' }, isAck('voice-start'), 'voice-start ack', 12000);
  assert.equal(startAck.ok, true, `real voice start ack: ${JSON.stringify(startAck)}`);
  assert.equal(startAck.dryRun, false);
  const first = await client.waitMessage((m) => m.type === 'voice' && (m.event === 'ready' || m.event === 'error' || m.event === 'stopped'), markStart, 15000, 'voice ready/error');
  if (first.event === 'ready') {
    assert.equal(first.engine, 'sapi');
    assert.equal(first.lang, 'zh-CN');
    let kids = await voiceChildren();
    if (kids.length === 0) {
      kids = await waitFor(async () => { const vk = await voiceChildren(); return vk.length === 1 ? vk : null; }, 4000, 'voice sidecar child process');
    }
    assert.equal(kids.length, 1, `expected exactly one voice sidecar child, got: ${JSON.stringify(kids)}`);
    const firstPid = kids[0].pid;
    assert.match(kids[0].cmd || '', /-Lang\s+zh-CN/i);
    log(`real voice ready; sidecar is bridge child pid=${firstPid}`);

    // 再次 start：旧 sidecar 停止，只保留一个新 sidecar
    const markRestart = client.mark();
    const restartAck = await client.request({ type: 'voice', action: 'start', lang: 'zh-CN' }, isAck('voice-start'), 'voice restart ack', 12000);
    assert.equal(restartAck.ok, true);
    const ready2 = await client.waitMessage(isVoice('ready'), markRestart, 15000, 'voice ready after restart');
    assert.equal(ready2.event, 'ready');
    const oldStopped = await client.waitMessage(isVoice('stopped'), markRestart, 4000, 'old voice stopped event').catch(() => null);
    assert.ok(oldStopped, 'restart should forward a stopped event for the old sidecar');
    kids = await waitFor(async () => { const vk = await voiceChildren(); return vk.length === 1 && vk[0].pid !== firstPid ? vk : null; }, 6000, 'single replacement voice sidecar');
    assert.equal(kids.length, 1);
    assert.notEqual(kids[0].pid, firstPid);
    log(`restart replaced sidecar: pid ${firstPid} -> ${kids[0].pid}; old stopped(reason=${oldStopped.reason}) forwarded`);

    // stop：ack 在子进程退出后返回，并收到 stopped 事件
    const markStop = client.mark();
    const stopAck = await client.request({ type: 'voice', action: 'stop' }, isAck('voice-stop'), 'voice-stop ack', 8000);
    assert.equal(stopAck.ok, true);
    const stopped = await client.waitMessage(isVoice('stopped'), markStop, 5000, 'voice stopped event');
    assert.ok(stopped.reason, 'stopped event should carry a reason');
    await waitFor(async () => (await voiceChildren()).length === 0, 5000, 'voice sidecar gone after stop');
    log(`stop: ack ok, stopped(reason=${stopped.reason}), no voice child left`);

    // 页面断开：最后一个 WS 关闭后 sidecar 必须停止
    const markClose = client.mark();
    const startAck3 = await client.request({ type: 'voice', action: 'start', lang: 'zh-CN' }, isAck('voice-start'), 'voice-start (ws-close test)', 12000);
    assert.equal(startAck3.ok, true);
    const ready3 = await client.waitMessage(isVoice('ready'), markClose, 15000, 'voice ready (ws-close test)');
    assert.equal(ready3.event, 'ready');
    await waitFor(async () => (await voiceChildren()).length === 1, 5000, 'voice sidecar running before ws close');
    await client.close();
    client = null;
    await waitFor(async () => (await voiceChildren()).length === 0, 6000, 'voice sidecar stopped after last ws closed');
    client = await connectClient(port);
    await client.waitMessage((m) => m.type === 'hello', 0, 6000, 'hello after reconnect');
    await client.request({ type: 'ping' }, (m) => m.type === 'pong', 'pong after reconnect');
    log('last WS close stopped the voice sidecar; reconnect + ping still works');
  } else {
    // 无麦克风 / 无音频设备的环境：sidecar 会报 error 并退出；跳过真实生命周期断言。
    log(`real voice unavailable here (${first.event}: ${first.message || first.reason || ''}); skipping live lifecycle assertions`);
    await sleep(300);
    await waitFor(async () => (await voiceChildren()).length === 0, 5000, 'voice sidecar gone after error');
    const stopAck = await client.request({ type: 'voice', action: 'stop' }, isAck('voice-stop'), 'voice-stop ack (no mic)');
    assert.equal(stopAck.ok, true);
  }

  assert.equal(bridgeExited, false, 'bridge should still be running at the end');
  log('all voice/system bridge checks passed');
} catch (err) {
  failed = true;
  console.error('[voice-actions] FAILED:', err && err.stack ? err.stack : err);
  if (bridgeLog) console.error('--- bridge log (tail) ---\n' + bridgeLog.trim().split(/\r?\n/).slice(-25).join('\n'));
  process.exitCode = 1;
} finally {
  try { if (client) await client.close(); } catch {}
  let leftover = [];
  try { if (watcher && bridgePid) leftover = await watcher.children(bridgePid); } catch {}
  try { if (bridge) bridge.kill(); } catch {}
  await sleep(350);
  for (const k of leftover) {
    try { process.kill(k.pid); } catch {}
  }
  try { if (watcher) watcher.stop(); } catch {}
  if (failed) {
    try { if (bridgeLog) console.error('--- bridge log (tail) ---\n' + bridgeLog.trim().split(/\r?\n/).slice(-25).join('\n')); } catch {}
  }
}
if (!failed) process.exitCode = 0;
