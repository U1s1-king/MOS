// MOS 本地桥：把页面接出的控制动作转成系统按键 / 系统鼠标，并转发 VMC / OSC（UDP）
// 仅监听 127.0.0.1，不接受外部连接；按 Ctrl+C 退出
import { WebSocketServer } from 'ws';
import dgram from 'node:dgram';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const config = {
  wsPort: 8765,
  oscHost: '127.0.0.1',
  oscPort: 39539,
  debounceMs: 60,
  keys: {
    prev: '{LEFT}',
    next: '{RIGHT}',
    appPrev: '%+{TAB}',
    appNext: '%{TAB}',
    ctrlTabPrev: '^+{TAB}',
    ctrlTab: '^{TAB}',
    pgup: '{PGUP}',
    pgdn: '{PGDN}',
    esc: '{ESC}',
    space: ' ',
    enter: '{ENTER}',
    full: '{F11}',
  },
};
try {
  const raw = fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8');
  const custom = JSON.parse(raw);
  Object.assign(config, custom, { keys: { ...config.keys, ...(custom.keys || {}) } });
} catch {
  // 没有 config.json 时使用默认值
}

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
let lastActionAt = 0;

function sendKeys(keys) {
  if (!keys) return;
  const now = Date.now();
  if (now - lastActionAt < config.debounceMs) return;
  lastActionAt = now;
  if (isWin) {
    const child = spawn('cscript.exe', ['//nologo', path.join(__dirname, 'sendkeys.vbs'), keys], {
      windowsHide: true,
      stdio: 'ignore',
    });
    child.on('error', (err) => console.error('[bridge] cscript 启动失败：', err.message));
    return;
  }
  if (isMac) {
    const macKeys = keys
      .replace('%', 'command down')
      .replace('^', 'control down')
      .replace('{LEFT}', 'left')
      .replace('{RIGHT}', 'right')
      .replace('{TAB}', 'tab');
    console.log('[bridge] macOS 请自行用 osascript 映射按键：', macKeys);
    return;
  }
  console.log('[bridge] 当前系统未实现按键注入，仅记录动作：', keys);
}

// ---------- 系统鼠标（Windows）：持久 PowerShell 助手，避免每次移动都启动进程 ----------
let mouseProc = null;
let mouseDownHeld = false;

function ensureMouseProc() {
  if (!isWin) return null;
  if (mouseProc && mouseProc.exitCode == null && mouseProc.stdin && !mouseProc.stdin.destroyed) return mouseProc;
  try {
    mouseProc = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(__dirname, 'mouse.ps1'),
    ], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    mouseProc.on('error', (err) => {
      console.warn('[bridge] 鼠标助手启动失败：', err.message);
      mouseProc = null;
    });
    mouseProc.on('exit', (code) => {
      if (code) console.warn('[bridge] 鼠标助手退出：', code);
      mouseProc = null;
    });
    if (mouseProc.stdin) mouseProc.stdin.on('error', () => {});
    console.log('[bridge] 鼠标助手已启动（PowerShell / SetCursorPos）');
  } catch (err) {
    console.warn('[bridge] 鼠标助手启动异常：', err.message);
    mouseProc = null;
  }
  return mouseProc;
}

function sendMouseCommand(command) {
  const proc = ensureMouseProc();
  if (!proc || !proc.stdin || !proc.stdin.writable) return false;
  try {
    proc.stdin.write(command + '\n');
    return true;
  } catch {
    return false;
  }
}

// ---------- 全局指向环（屏幕悬浮层）：转发页面状态给 scripts/pointer_overlay.py ----------
const overlayPort = Number(process.env.MOS_OVERLAY_PORT || 8769);
const overlayUdp = dgram.createSocket('udp4');
overlayUdp.on('error', (err) => console.warn('[bridge] overlay UDP error:', err.message));
let overlayProc = null;
let overlayNextSpawnAt = 0;
let overlayWarned = false;

function overlayPython() {
  return process.env.MOS_PYTHON || process.env.PYTHON || 'python';
}

function ensureOverlayProc() {
  if (overlayProc && overlayProc.exitCode == null) return overlayProc;
  if (!isWin) return null;
  const now = Date.now();
  if (now < overlayNextSpawnAt) return null;
  overlayNextSpawnAt = now + 3000;
  try {
    overlayProc = spawn(overlayPython(), [
      path.join(__dirname, '..', 'scripts', 'pointer_overlay.py'),
      '--port', String(overlayPort),
    ], {
      cwd: path.join(__dirname, '..'),
      windowsHide: true,
      stdio: 'ignore',
    });
    overlayProc.on('error', () => {
      if (!overlayWarned) {
        overlayWarned = true;
        console.warn('[bridge] 全局指向环启动失败（需要 Python + Pillow）；应用内指向仍可用');
      }
      overlayProc = null;
    });
    overlayProc.on('exit', () => { overlayProc = null; });
  } catch {
    overlayProc = null;
    return null;
  }
  return overlayProc;
}

function forwardOverlay(msg) {
  if (!msg || msg.type !== 'overlay' || msg.dryRun || !isWin) return;
  try {
    if (msg.visible === true || msg.action === 'state') ensureOverlayProc();
    overlayUdp.send(JSON.stringify(msg), overlayPort, '127.0.0.1', () => {});
  } catch {}
}

function hideOverlay() {
  try { overlayUdp.send(JSON.stringify({ type: 'overlay', action: 'hide' }), overlayPort, '127.0.0.1', () => {}); } catch {}
}

function stopOverlay() {
  hideOverlay();
  try {
    if (overlayProc && overlayProc.exitCode == null) overlayProc.kill();
  } catch {}
  overlayProc = null;
}

process.on('exit', () => {
  try {
    if (mouseDownHeld && mouseProc && mouseProc.stdin) mouseProc.stdin.write('up\n');
    if (mouseProc && mouseProc.stdin) mouseProc.stdin.end('quit\n');
    if (mouseProc) mouseProc.kill();
  } catch {}
  stopOverlay();
});

const udp = dgram.createSocket('udp4');
udp.on('error', (err) => console.error('[bridge] UDP error:', err.message));

function oscString(str) {
  const b = Buffer.from(str + '\0', 'utf8');
  const pad = (4 - (b.length % 4)) % 4;
  return Buffer.concat([b, Buffer.alloc(pad)]);
}

function oscMessage(address, args = []) {
  const parts = [oscString(address)];
  let types = ',';
  const argBufs = [];
  for (const a of args) {
    if (typeof a === 'number') {
      if (Number.isInteger(a)) {
        types += 'i';
        const b = Buffer.alloc(4);
        b.writeInt32BE(a | 0);
        argBufs.push(b);
      } else {
        types += 'f';
        const b = Buffer.alloc(4);
        b.writeFloatBE(a);
        argBufs.push(b);
      }
    } else if (typeof a === 'boolean') {
      types += 'i';
      const b = Buffer.alloc(4);
      b.writeInt32BE(a ? 1 : 0);
      argBufs.push(b);
    } else {
      types += 's';
      argBufs.push(oscString(String(a)));
    }
  }
  parts.push(oscString(types), ...argBufs);
  return Buffer.concat(parts);
}

function sendOsc(messages) {
  for (const m of messages) {
    if (!m || typeof m.address !== 'string' || !m.address.startsWith('/')) continue;
    const buf = oscMessage(m.address, Array.isArray(m.args) ? m.args : []);
    udp.send(buf, config.oscPort, config.oscHost, (err) => {
      if (err) console.error('[bridge] OSC send failed:', err.message);
    });
  }
}

const wss = new WebSocketServer({ host: '127.0.0.1', port: config.wsPort });

wss.on('connection', (ws, req) => {
  const origin = req.headers.origin || '';
  if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) && origin !== 'null') {
    ws.close(1008, 'origin not allowed');
    return;
  }
  console.log('[bridge] client connected', origin || '(no origin)');
  ws.send(JSON.stringify({ type: 'hello', ok: true, osc: `${config.oscHost}:${config.oscPort}` }));

  ws.on('close', () => {
    // 页面关闭或断线时若仍按着左键，兜底释放，避免桌面上一直处于拖拽状态
    if (mouseDownHeld) {
      sendMouseCommand('up');
      mouseDownHeld = false;
    }
  });

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (msg.type === 'action') {
      const keys = config.keys[msg.action];
      if (!keys) {
        console.warn('[bridge] unknown action:', msg.action);
        return;
      }
      // 调试 / 自动化测试可传 dryRun：只返回 ack，不向系统注入按键
      if (msg.dryRun) {
        console.log(`[bridge] action ${msg.action} (dry-run, keys=${keys})`);
        ws.send(JSON.stringify({ type: 'ack', action: msg.action, dryRun: true }));
        return;
      }
      sendKeys(keys);
      console.log(`[bridge] action ${msg.action} -> ${keys}`);
      ws.send(JSON.stringify({ type: 'ack', action: msg.action }));
    } else if (msg.type === 'mouse') {
      const dryRun = !!msg.dryRun;
      let ok = true;
      if (!dryRun) {
        if (msg.action === 'warm') {
          ok = !!ensureMouseProc();
        } else if (msg.action === 'move') {
          const x = Number(msg.x);
          const y = Number(msg.y);
          ok = Number.isFinite(x) && Number.isFinite(y)
            && sendMouseCommand(`move ${Math.max(0, Math.min(1, x)).toFixed(5)} ${Math.max(0, Math.min(1, y)).toFixed(5)}`);
        } else if (msg.action === 'click') {
          ok = sendMouseCommand('click');
          if (ok) console.log('[bridge] mouse click');
        } else if (msg.action === 'down') {
          ok = sendMouseCommand('down');
          if (ok) mouseDownHeld = true;
        } else if (msg.action === 'up') {
          ok = sendMouseCommand('up');
          if (ok) mouseDownHeld = false;
        } else {
          ok = false;
        }
      }
      const ackAction = msg.action === 'move' ? 'mouse-move'
        : msg.action === 'click' ? 'mouse-click'
          : msg.action === 'warm' ? 'mouse-warm'
            : msg.action === 'down' ? 'mouse-down'
              : msg.action === 'up' ? 'mouse-up'
                : 'mouse-unknown';
      try { ws.send(JSON.stringify({ type: 'ack', action: ackAction, dryRun, ok })); } catch {}
    } else if (msg.type === 'osc') {
      sendOsc([msg.message]);
    } else if (msg.type === 'osc-batch') {
      const list = Array.isArray(msg.messages) ? msg.messages : [];
      if (!globalThis.__oscLogged && list.length) {
        globalThis.__oscLogged = true;
        console.log('[bridge] 已开始转发 VMC/OSC，首包', list.length, '条：', list[0] && list[0].address);
      }
      sendOsc(list);
    } else if (msg.type === 'overlay') {
      forwardOverlay(msg);
    } else if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong' }));
    }
  });
  ws.on('error', () => {});
  ws.on('close', () => {
    console.log('[bridge] client disconnected');
    hideOverlay();
  });
});

wss.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[bridge] 端口 ${config.wsPort} 已被占用，可能已有一个桥在运行。`);
  } else {
    console.error('[bridge] error:', err.message);
  }
  process.exit(1);
});

wss.on('listening', () => {
  console.log(`[bridge] WebSocket  ws://127.0.0.1:${config.wsPort}`);
  console.log(`[bridge] OSC/VMC     udp://${config.oscHost}:${config.oscPort}`);
  console.log('[bridge] 在面板勾选“全局按键桥”即可跨程序发送方向键 / Alt+Tab；Ctrl+C 退出');
});

process.on('SIGINT', () => {
  wss.close();
  udp.close();
  process.exit(0);
});
