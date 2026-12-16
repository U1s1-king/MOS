import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import WebSocket from 'ws';

// 影音 / 系统动作延迟与常驻助手内存回归（Windows）：
// - 旧路径：每次媒体动作 spawn 一个 powershell.exe 跑 system.ps1（实测中位数约 0.5 秒）；
// - 新路径：常驻鼠标助手内直接发媒体键并回 ok，bridge 收到确认才回 ack（同一条 WS + PowerShell 热路径）。
//   这里用同一助手上的 ping 往返测量热路径耗时（媒体键只多一次 keybd_event，约 1ms）。
// - 离开“系统 / 鼠标 / 影音”预设时释放 PowerShell 鼠标助手与 Python 悬浮圆环，验证进程确实退出、内存归还。

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WIN = process.platform === 'win32';
const BRIDGE = process.env.MOS_BRIDGE || 'ws://127.0.0.1:8765';

const ws = new WebSocket(BRIDGE);
const inbox = [];
ws.on('message', (data) => {
  try { inbox.push(JSON.parse(String(data))); } catch {}
});
await new Promise((resolve, reject) => {
  ws.on('open', resolve);
  ws.on('error', reject);
});
const send = (obj) => ws.send(JSON.stringify(obj));
const waitFor = async (pred, timeout = 6000) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const i = inbox.findIndex(pred);
    if (i >= 0) return inbox.splice(i, 1)[0];
    await sleep(10);
  }
  throw new Error('timeout waiting for bridge message; inbox=' + JSON.stringify(inbox.slice(-4)));
};
const status = async () => {
  send({ type: 'status' });
  return waitFor((m) => m.type === 'status');
};
const helperProcesses = () => {
  if (!WIN) return [];
  try {
    const out = execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-Command',
      "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'mouse\\.ps1|pointer_overlay\\.py' } | ForEach-Object { $_.Name + '|' + [math]::Round($_.WorkingSetSize/1MB,1) }",
    ], { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim();
    return out ? out.split(/\r?\n/).map((line) => {
      const [name, mb] = line.trim().split('|');
      return { name, mb: Number(mb) || 0 };
    }) : [];
  } catch {
    return [];
  }
};

// 1) 旧路径：每次媒体动作重新启动 PowerShell + system.ps1（-ValidateOnly 只做参数校验，避免测试时真的按媒体键）
let oldMedian = 0;
if (WIN) {
  const samples = [];
  for (let i = 0; i < 4; i++) {
    const t = Date.now();
    execFileSync('powershell.exe', [
      '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', 'bridge/system.ps1', '-Action', 'media', '-Command', 'playpause', '-ValidateOnly',
    ], { windowsHide: true, stdio: 'ignore', timeout: 20000 });
    samples.push(Date.now() - t);
  }
  samples.sort((a, b) => a - b);
  oldMedian = samples[Math.floor(samples.length / 2)];
  console.log('old spawn path (system.ps1 per action):', JSON.stringify(samples), 'ms; median', oldMedian);
}

// 2) 新路径：常驻助手热路径（warm → ping 往返）
send({ type: 'mouse', action: 'warm' });
await waitFor((m) => m.type === 'ack' && m.action === 'mouse-warm' && m.ok, 12000);
await sleep(900);
const pings = [];
for (let i = 0; i < 7; i++) {
  const t = performance.now();
  send({ type: 'mouse', action: 'ping' });
  const ack = await waitFor((m) => m.type === 'ack' && m.action === 'mouse-ping', 3000);
  assert.equal(ack.ok, true, 'mouse ping 应成功');
  pings.push(performance.now() - t);
}
pings.sort((a, b) => a - b);
const pingMedian = pings[Math.floor(pings.length / 2)];
console.log('persistent helper ping ms:', JSON.stringify(pings.map((v) => +v.toFixed(1))), 'ms; median', +pingMedian.toFixed(1));
assert.ok(pingMedian < 180, `常驻助手热路径应远低于一次 PowerShell 启动：median=${pingMedian.toFixed(1)}ms`);
if (oldMedian) assert.ok(pingMedian < oldMedian * 0.5, `热路径应比旧 spawn 路径快 2 倍以上：hot=${pingMedian.toFixed(1)}ms old=${oldMedian}ms`);

// 3) 助手 / 悬浮圆环进程：拉起后占内存，释放后退出并归还
let st = await status();
assert.equal(st.mouseRunning, true, 'warm 后鼠标助手应常驻');
const before = helperProcesses();
send({ type: 'overlay', action: 'warm' });
let overlayUp = false;
for (let i = 0; i < 30; i++) {
  await sleep(120);
  st = await status();
  if (st.overlayRunning) { overlayUp = true; break; }
}
const withHelpers = helperProcesses();
const withMb = withHelpers.reduce((s, p) => s + p.mb, 0);
console.log(JSON.stringify({ withHelpers, overlayUp, withMb: +withMb.toFixed(1), before }));

// 释放（页面离开 系统/鼠标/影音 预设时会发送同样的 release / shutdown）
send({ type: 'mouse', action: 'release' });
await waitFor((m) => m.type === 'ack' && m.action === 'mouse-release', 3000);
send({ type: 'overlay', action: 'shutdown' });
let released = false;
for (let i = 0; i < 30; i++) {
  await sleep(150);
  st = await status();
  const remain = helperProcesses();
  if (!st.mouseRunning && !st.overlayRunning && remain.length === 0) { released = true; break; }
}
const afterHelpers = helperProcesses();
const afterMb = afterHelpers.reduce((s, p) => s + p.mb, 0);
console.log(JSON.stringify({ released, afterHelpers, afterMb }));
assert.equal(released, true, 'release / shutdown 后鼠标助手与悬浮圆环应退出');
assert.equal(afterMb, 0, '释放后不应残留 mouse.ps1 / pointer_overlay.py 进程');
if (WIN) assert.ok(withMb >= 20, `常驻助手 + 圆环本身应占用可观测内存（约 90MB 级）：${withMb}MB`);
if (overlayUp) assert.ok(withMb > before.reduce((s, p) => s + p.mb, 0) + 10, '拉起圆环后进程内存应增加');

console.log(JSON.stringify({
  oldMedianMs: oldMedian,
  hotMedianMs: +pingMedian.toFixed(1),
  speedup: oldMedian ? +(oldMedian / Math.max(pingMedian, 0.1)).toFixed(1) : null,
  helperMemoryMb: +withMb.toFixed(1),
  releasedMemoryMb: afterMb,
}, null, 1));
ws.close();
await sleep(150);
