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
    // 无障碍 / 语音控电脑按键（页面用 {type:'action', action} 发送，经 sendkeys.vbs 注入）
    backspace: '{BACKSPACE}',
    delete: '{DELETE}',
    copy: '^c',
    paste: '^v',
    cut: '^x',
    undo: '^z',
    selectAll: '^a',
    save: '^s',
    closeWindow: '%{F4}',
    maximizeWindow: '%{SPACE}x',
    minimizeWindow: '%{SPACE}n',
    restoreWindow: '%{SPACE}r',
    tab: '{TAB}',
    up: '{UP}',
    down: '{DOWN}',
  },
};
try {
  const raw = fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8');
  const custom = JSON.parse(raw);
  Object.assign(config, custom, { keys: { ...config.keys, ...(custom.keys || {}) } });
} catch {
  // 没有 config.json 时使用默认值
}
// 多实例 / 自动化测试可用环境变量覆盖监听端口（config.json 仍是默认来源）
if (process.env.MOS_WS_PORT) {
  const overridePort = Number(process.env.MOS_WS_PORT);
  if (Number.isInteger(overridePort) && overridePort > 0 && overridePort < 65536) config.wsPort = overridePort;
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
let mouseReqSeq = 0;
let mouseLastUsedAt = 0;
let mouseIdleTimer = 0;
const mousePending = new Map();
const MOUSE_IDLE_MS = 180000;

function failMousePending() {
  for (const p of mousePending.values()) {
    clearTimeout(p.timer);
    p.resolve(false);
  }
  mousePending.clear();
}

function stopMouseProc(reason = 'stop') {
  const proc = mouseProc;
  mouseProc = null;
  if (mouseIdleTimer) {
    clearTimeout(mouseIdleTimer);
    mouseIdleTimer = 0;
  }
  failMousePending();
  if (proc && proc.exitCode == null) {
    try { proc.stdin.write('quit\n'); } catch {}
    try {
      const timer = setTimeout(() => {
        try { if (proc.exitCode == null) proc.kill(); } catch {}
      }, 180);
      if (timer.unref) timer.unref();
    } catch {}
  }
  if (reason && reason !== 'idle') console.log(`[bridge] 鼠标助手已释放（${reason}）`);
}

function scheduleMouseIdle() {
  if (mouseIdleTimer) clearTimeout(mouseIdleTimer);
  mouseIdleTimer = setTimeout(() => {
    if (Date.now() - mouseLastUsedAt >= MOUSE_IDLE_MS) stopMouseProc('idle');
  }, MOUSE_IDLE_MS + 1000);
  if (mouseIdleTimer.unref) mouseIdleTimer.unref();
}

function ensureMouseProc() {
  if (!isWin) return null;
  if (mouseProc && mouseProc.exitCode == null && mouseProc.stdin && !mouseProc.stdin.destroyed) return mouseProc;
  try {
    mouseProc = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(__dirname, 'mouse.ps1'),
    ], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const proc = mouseProc;
    let buf = '';
    if (proc.stdout) {
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          const m = /^(ok|err)\s+(\d+)$/.exec(line);
          if (!m) continue;
          const id = Number(m[2]);
          const p = mousePending.get(id);
          if (p) {
            clearTimeout(p.timer);
            mousePending.delete(id);
            p.resolve(m[1] === 'ok');
          }
        }
        if (buf.length > 4096) buf = buf.slice(-1024);
      });
    }
    mouseProc.on('error', (err) => {
      console.warn('[bridge] 鼠标助手启动失败：', err.message);
      if (mouseProc === proc) mouseProc = null;
      failMousePending();
    });
    mouseProc.on('exit', (code) => {
      if (code && mouseProc === proc) console.warn('[bridge] 鼠标助手退出：', code);
      if (mouseProc === proc) mouseProc = null;
      failMousePending();
    });
    if (mouseProc.stdin) mouseProc.stdin.on('error', () => {});
    mouseLastUsedAt = Date.now();
    scheduleMouseIdle();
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
  mouseLastUsedAt = Date.now();
  try {
    proc.stdin.write(command + '\n');
    return true;
  } catch {
    return false;
  }
}

// 带确认的助手命令：用于媒体 / 音量键（执行后回 ok <id>）与 ping 延迟基准
function sendMouseCommandAck(command, timeoutMs = 1600) {
  const proc = ensureMouseProc();
  if (!proc || !proc.stdin || !proc.stdin.writable) return Promise.resolve(false);
  const id = ++mouseReqSeq;
  mouseLastUsedAt = Date.now();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      mousePending.delete(id);
      resolve(false);
    }, timeoutMs);
    if (timer.unref) timer.unref();
    mousePending.set(id, { resolve, timer });
    try {
      proc.stdin.write(`${command} ${id}\n`);
    } catch {
      clearTimeout(timer);
      mousePending.delete(id);
      resolve(false);
    }
  });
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
  if (msg.action === 'shutdown') {
    stopOverlay();
    return;
  }
  if (msg.action === 'warm') {
    ensureOverlayProc();
    return;
  }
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

// ============================================================
// 语音识别 sidecar（scripts/voice_listen.ps1）+ 系统动作（bridge/system.ps1）
//   - 语音：同一时刻只跑一个 sidecar；stdout 的 JSON 行原样广播给所有页面
//   - 系统动作：严格白名单校验后才 spawn system.ps1；用户文本用 base64 传递，绝不拼进命令行
// ============================================================
const repoRoot = path.join(__dirname, '..');
const voiceScript = path.join(repoRoot, 'scripts', 'voice_listen.ps1');
const systemScript = path.join(__dirname, 'system.ps1');
const VOICE_LANG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const SYSTEM_ACTIONS = new Set(['launch', 'launchApp', 'openSite', 'search', 'type', 'lock', 'minimizeAll', 'volume', 'media', 'screenshot', 'fileSearch']);
const LAUNCH_TARGETS = new Set(['browser', 'edge', 'chrome', 'notepad', 'calculator', 'explorer', 'settings', 'camera', 'terminal', 'paint', 'vscode']);
const SITE_TARGETS = new Set(['bilibili', 'baidu', 'google', 'youtube', 'github', 'zhihu', 'taobao', 'jd', 'weibo', 'douyin', 'xiaohongshu', 'translate']);
const MAX_QUERY_CHARS = 300;
const MAX_TEXT_CHARS = 2000;
const MAX_APP_CHARS = 48;
const SYSTEM_TIMEOUT_MS = 20000;

// 常见英文 / 别名 → 开始菜单里常见的中文快捷方式名（用户仍可自己说开始菜单里的原名）
const APP_ALIASES = {
  wechat: '微信', weixin: '微信', wecom: '企业微信', qq: 'QQ', dingtalk: '钉钉',
  feishu: '飞书', lark: '飞书', netease: '网易云音乐', neteasemusic: '网易云音乐', qqmusic: 'QQ音乐',
  wps: 'WPS Office', word: 'Word', excel: 'Excel', powerpoint: 'PowerPoint',
  chrome: 'Google Chrome', edge: 'Microsoft Edge', vscode: 'Visual Studio Code', steam: 'Steam',
  telegram: 'Telegram', whatsapp: 'WhatsApp', bilibili: '哔哩哔哩', tencentmeeting: '腾讯会议',
  baidunetdisk: '百度网盘', douyin: '抖音',
};
const appAliasKey = (s) => String(s || '').toLowerCase().replace(/[\s_\-.]/g, '');

const clients = new Set();

function sendJson(ws, payload) {
  if (!ws || ws.readyState !== 1) return;
  try { ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload)); } catch {}
}

function broadcastJson(payload) {
  const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
  for (const client of clients) {
    if (client.readyState === 1) {
      try { client.send(data); } catch {}
    }
  }
}

function sendAck(ws, action, { ok = true, dryRun = false, detail } = {}) {
  const ack = { type: 'ack', action, ok, dryRun: !!dryRun };
  if (detail) ack.detail = String(detail).slice(0, 400);
  sendJson(ws, ack);
}

// ---------- 语音 sidecar 生命周期 ----------
let voiceChild = null;
let voiceOp = Promise.resolve();

function enqueueVoice(task) {
  voiceOp = voiceOp.then(task, task).catch((err) => {
    console.warn('[bridge] voice operation failed:', err && err.message ? err.message : err);
  });
  return voiceOp;
}

// 请求当前 sidecar 退出：先经 stdin 发 stop，超时再强杀。返回 Promise，在子进程退出后 resolve。
function voiceStopChild(reason = 'stop', { force = false } = {}) {
  const child = voiceChild;
  voiceChild = null;
  if (!child || !child.proc) return Promise.resolve();
  child.stopRequested = true;
  const proc = child.proc;
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve();
    };
    // 已退出时稍等 'close'（stdout 排空、stopped 事件转发完）再继续，避免旧会话的 stopped
    // 落在新会话的 ready 之后。
    if (proc.exitCode != null || proc.signalCode) { setTimeout(finish, 80); return; }
    timer = setTimeout(() => {
      try { proc.kill(); } catch {}
      setTimeout(finish, 250);
    }, force ? 120 : 1200);
    proc.once('close', () => setTimeout(finish, 40));
    try {
      if (proc.stdin && !proc.stdin.destroyed) {
        proc.stdin.write('stop\n');
        proc.stdin.end();
      }
    } catch {}
    if (force) {
      try { proc.kill(); } catch {}
    }
  });
}

// 同步强杀（bridge 退出时用）：尽量先让 sidecar 收到 stop，再结束进程。
function killVoiceSync() {
  const child = voiceChild;
  voiceChild = null;
  if (!child || !child.proc) return;
  const proc = child.proc;
  child.stopRequested = true;
  try {
    if (proc.stdin && !proc.stdin.destroyed) {
      proc.stdin.write('stop\n');
      proc.stdin.end();
    }
  } catch {}
  try { proc.kill(); } catch {}
}

async function startVoice(ws, lang) {
  if (!isWin) {
    sendAck(ws, 'voice-start', { ok: false, detail: 'voice recognition requires Windows' });
    broadcastJson({ type: 'voice', event: 'error', message: '本地语音识别仅支持 Windows（System.Speech / SAPI）' });
    broadcastJson({ type: 'voice', event: 'stopped', reason: 'unsupported' });
    return;
  }
  if (voiceChild) {
    console.log('[bridge] voice start requested while running; stopping previous sidecar');
    await voiceStopChild('restart');
  }
  const child = {
    proc: null,
    lang,
    startedAt: Date.now(),
    stopRequested: false,
    stoppedForwarded: false,
    ackSent: false,
  };
  let proc;
  try {
    proc = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', voiceScript, '-Lang', lang,
    ], {
      cwd: repoRoot,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    sendAck(ws, 'voice-start', { ok: false, detail: 'spawn failed: ' + err.message });
    broadcastJson({ type: 'voice', event: 'error', message: '语音 sidecar 启动失败：' + err.message });
    broadcastJson({ type: 'voice', event: 'stopped', reason: 'spawn-error' });
    return;
  }
  child.proc = proc;
  voiceChild = child;
  let outBuf = '';
  let errTail = '';

  const finishStart = (ok, detail) => {
    if (child.ackSent) return;
    child.ackSent = true;
    sendAck(ws, 'voice-start', { ok, detail });
  };
  const forwardLine = (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch {
      console.warn('[bridge] voice sidecar emitted non-JSON stdout:', line.slice(0, 160));
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'voice' && msg.event === 'stopped') child.stoppedForwarded = true;
    if (msg.type === 'voice' && msg.event === 'result') {
      console.log(`[bridge] voice result: ${msg.text} (${msg.confidence})`);
    }
    // 原样转发 sidecar 的 JSON 对象（ready / interim / result / rejected / error / stopped）
    broadcastJson(msg);
  };

  proc.on('spawn', () => {
    finishStart(true);
    console.log(`[bridge] voice sidecar started (pid=${proc.pid}, lang=${lang})`);
  });
  proc.on('error', (err) => {
    if (voiceChild === child) voiceChild = null;
    finishStart(false, 'spawn failed: ' + err.message);
    if (!child.stoppedForwarded) {
      child.stoppedForwarded = true;
      broadcastJson({ type: 'voice', event: 'error', message: '语音 sidecar 启动失败：' + err.message });
      broadcastJson({ type: 'voice', event: 'stopped', reason: 'spawn-error' });
    }
    console.warn('[bridge] voice sidecar error:', err.message);
  });
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    outBuf += chunk;
    let nl;
    while ((nl = outBuf.indexOf('\n')) >= 0) {
      const line = outBuf.slice(0, nl).replace(/\r$/, '').trim();
      outBuf = outBuf.slice(nl + 1);
      if (line) forwardLine(line);
    }
  });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (chunk) => { errTail = (errTail + chunk).slice(-3000); });
  proc.on('close', (code, signal) => {
    if (voiceChild === child) voiceChild = null;
    const tail = outBuf.trim();
    outBuf = '';
    if (tail) forwardLine(tail);
    if (!child.ackSent) {
      finishStart(false, 'voice sidecar exited before start (code=' + (code == null ? (signal || 'unknown') : code) + ')');
    }
    if (!child.stoppedForwarded) {
      child.stoppedForwarded = true;
      const payload = { type: 'voice', event: 'stopped', reason: child.stopRequested ? 'stopped' : 'exit' };
      if (code != null && code !== 0) payload.code = code;
      broadcastJson(payload);
    }
    if (code != null && code !== 0) {
      const lastErr = errTail.trim().split(/\r?\n/).filter(Boolean).pop() || '';
      console.warn(`[bridge] voice sidecar exited with code ${code}${lastErr ? ' :: ' + lastErr : ''}`);
    } else {
      console.log(`[bridge] voice sidecar stopped (${child.stopRequested ? 'requested' : 'eof'})`);
    }
  });
}

async function stopVoice(ws) {
  if (!voiceChild) {
    sendAck(ws, 'voice-stop', { ok: true, detail: 'not running' });
    return;
  }
  console.log('[bridge] stopping voice sidecar');
  await voiceStopChild('stop');
  sendAck(ws, 'voice-stop', { ok: true });
}

// ---------- 系统动作：严格白名单校验（dryRun 只校验不执行） ----------
function validateSystemRequest(msg) {
  const rawAction = typeof msg.action === 'string' ? msg.action : '';
  const safeName = rawAction.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'unknown';
  const ackAction = 'system-' + safeName;
  const fail = (detail) => ({ ok: false, ackAction, action: rawAction, extraArgs: [], detail });

  if (!SYSTEM_ACTIONS.has(rawAction)) return fail('unknown system action: ' + (rawAction || '(missing)'));

  if (rawAction === 'launch') {
    const target = typeof msg.target === 'string' ? msg.target.trim().toLowerCase() : '';
    if (!LAUNCH_TARGETS.has(target)) return fail('unknown launch target: ' + (target || '(missing)'));
    return { ok: true, ackAction, action: rawAction, extraArgs: ['-Target', target], detail: 'launch ' + target };
  }
  if (rawAction === 'launchApp') {
    const rawApp = typeof msg.app === 'string' ? msg.app.replace(/\s+/g, ' ').trim() : '';
    if (!rawApp) return fail('empty app name');
    if (rawApp.length > MAX_APP_CHARS) return fail('app name too long (max ' + MAX_APP_CHARS + ' chars)');
    if (/[\\/:*?"<>|;&$`\u0000-\u001f]/.test(rawApp) || rawApp === '.' || rawApp === '..') return fail('app name contains invalid characters');
    const app = APP_ALIASES[appAliasKey(rawApp)] || rawApp;
    return {
      ok: true,
      ackAction,
      action: rawAction,
      extraArgs: ['-AppB64', Buffer.from(app, 'utf8').toString('base64')],
      detail: 'launch app ' + app,
    };
  }
  if (rawAction === 'openSite') {
    const site = typeof msg.site === 'string' ? msg.site.trim().toLowerCase() : '';
    if (!SITE_TARGETS.has(site)) return fail('unknown site: ' + (site || '(missing)'));
    return { ok: true, ackAction, action: rawAction, extraArgs: ['-Site', site], detail: 'open site ' + site };
  }
  if (rawAction === 'search') {
    if (typeof msg.query !== 'string') return fail('query must be a string');
    const query = msg.query.replace(/\u0000/g, '').trim();
    if (!query) return fail('empty search query');
    if (query.length > MAX_QUERY_CHARS) return fail('search query too long (max ' + MAX_QUERY_CHARS + ' chars)');
    return {
      ok: true,
      ackAction,
      action: rawAction,
      extraArgs: ['-QueryB64', Buffer.from(query, 'utf8').toString('base64')],
      detail: 'search ' + query.length + ' chars',
    };
  }
  if (rawAction === 'fileSearch') {
    if (typeof msg.query !== 'string') return fail('query must be a string');
    const query = msg.query.replace(/\u0000/g, '').trim();
    if (!query) return fail('empty file search query');
    if (query.length > 120) return fail('file search query too long (max 120 chars)');
    return {
      ok: true,
      ackAction,
      action: rawAction,
      extraArgs: ['-QueryB64', Buffer.from(query, 'utf8').toString('base64')],
      detail: 'file search ' + query.length + ' chars',
    };
  }
  if (rawAction === 'type') {
    if (typeof msg.text !== 'string') return fail('text must be a string');
    const text = msg.text;
    if (!text) return fail('empty text');
    if (text.length > MAX_TEXT_CHARS) return fail('text too long (max ' + MAX_TEXT_CHARS + ' chars)');
    if (text.includes('\u0000')) return fail('text contains a NUL character');
    return {
      ok: true,
      ackAction,
      action: rawAction,
      extraArgs: ['-TextB64', Buffer.from(text, 'utf8').toString('base64')],
      detail: 'type ' + text.length + ' chars',
    };
  }
  if (rawAction === 'volume') {
    const direction = typeof msg.direction === 'string' ? msg.direction.trim().toLowerCase() : '';
    if (!['up', 'down', 'mute'].includes(direction)) return fail('invalid volume direction: ' + (direction || '(missing)'));
    return { ok: true, ackAction, action: rawAction, extraArgs: ['-Direction', direction], detail: 'volume ' + direction };
  }
  if (rawAction === 'media') {
    const command = typeof msg.command === 'string' ? msg.command.trim().toLowerCase() : '';
    if (!['playpause', 'next', 'prev', 'stop'].includes(command)) return fail('invalid media command: ' + (command || '(missing)'));
    return { ok: true, ackAction, action: rawAction, extraArgs: ['-Command', command], detail: 'media ' + command };
  }
  // lock / minimizeAll / screenshot take no parameters
  return { ok: true, ackAction, action: rawAction, extraArgs: [], detail: rawAction };
}

function runSystemAction(ws, msg) {
  const plan = validateSystemRequest(msg);
  const dryRun = !!msg.dryRun;
  if (dryRun) {
    sendAck(ws, plan.ackAction, { ok: plan.ok, dryRun: true, detail: plan.ok ? undefined : plan.detail });
    return;
  }
  if (!plan.ok) {
    sendAck(ws, plan.ackAction, { ok: false, dryRun: false, detail: plan.detail });
    return;
  }
  if (!isWin) {
    sendAck(ws, plan.ackAction, { ok: false, dryRun: false, detail: 'system actions require Windows' });
    return;
  }
  // 媒体 / 音量：走常驻 PowerShell 鼠标助手（同进程内发媒体键并回 ok），
  // 不再为每次动作启动一个 powershell.exe（原先每次约 0.4-0.8 秒启动延迟）。
  if (plan.action === 'media' || plan.action === 'volume') {
    const cmd = plan.action === 'media'
      ? `media ${String(msg.command || '').trim().toLowerCase()}`
      : `volume ${String(msg.direction || '').trim().toLowerCase()}`;
    sendMouseCommandAck(cmd, 2200).then((ok) => {
      if (ok) {
        sendAck(ws, plan.ackAction, { ok: true, dryRun: false, detail: plan.detail + ' (fast helper)' });
        console.log(`[bridge] system ${plan.action} ok :: ${plan.detail} (fast helper)`);
      } else {
        console.warn(`[bridge] system ${plan.action} helper failed; falling back to system.ps1`);
        spawnSystemAction(ws, plan);
      }
    });
    return;
  }
  spawnSystemAction(ws, plan);
}

function spawnSystemAction(ws, plan) {
  let proc;
  try {
    proc = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', systemScript, '-Action', plan.action, ...plan.extraArgs,
    ], {
      cwd: repoRoot,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    sendAck(ws, plan.ackAction, { ok: false, dryRun: false, detail: 'spawn failed: ' + err.message });
    return;
  }
  let stdout = '';
  let stderr = '';
  let settled = false;
  let timer = null;
  const finish = (ok, detail) => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
    sendAck(ws, plan.ackAction, { ok, dryRun: false, detail });
    if (ok) console.log(`[bridge] system ${plan.action} ok${detail ? ' :: ' + detail : ''}`);
    else console.warn(`[bridge] system ${plan.action} failed${detail ? ' :: ' + detail : ''}`);
  };
  timer = setTimeout(() => {
    try { proc.kill(); } catch {}
    finish(false, 'timed out after ' + Math.round(SYSTEM_TIMEOUT_MS / 1000) + 's');
  }, SYSTEM_TIMEOUT_MS);
  if (timer.unref) timer.unref();
  proc.stdout.setEncoding('utf8');
  proc.stderr.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => { stdout = (stdout + chunk).slice(-4000); });
  proc.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
  proc.on('error', (err) => finish(false, 'spawn failed: ' + err.message));
  proc.on('close', (code) => {
    if (settled) return;
    if (code === 0) {
      let detail = '';
      const outLines = stdout.trim().split(/\r?\n/).filter(Boolean);
      const last = outLines.length ? outLines[outLines.length - 1] : '';
      if (last) {
        try {
          const parsed = JSON.parse(last);
          if (parsed && typeof parsed.detail === 'string') detail = parsed.detail;
        } catch {}
      }
      finish(true, detail || undefined);
      return;
    }
    const errLines = stderr.trim().split(/\r?\n/).filter(Boolean);
    let msgLine = errLines.length ? errLines[errLines.length - 1] : '';
    if (!msgLine) {
      const outLines = stdout.trim().split(/\r?\n/).filter(Boolean);
      msgLine = outLines.length ? outLines[outLines.length - 1] : '';
    }
    msgLine = msgLine.replace(/^\[system\]\s*/, '');
    finish(false, msgLine || ('exit code ' + code));
  });
}

process.on('exit', () => {
  try { killVoiceSync(); } catch {}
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
  clients.add(ws);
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
      if (msg.action === 'release') {
        if (!dryRun) stopMouseProc('client release');
        ok = true;
      } else if (msg.action === 'ping') {
        if (dryRun) {
          try { ws.send(JSON.stringify({ type: 'ack', action: 'mouse-ping', dryRun: true, ok: true })); } catch {}
          return;
        }
        sendMouseCommandAck('ping', 1800).then((ackOk) => {
          try { ws.send(JSON.stringify({ type: 'ack', action: 'mouse-ping', dryRun: false, ok: ackOk })); } catch {}
        });
        return;
      } else if (!dryRun) {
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
                : msg.action === 'release' ? 'mouse-release'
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
    } else if (msg.type === 'voice') {
      const action = typeof msg.action === 'string' ? msg.action : '';
      const dryRun = !!msg.dryRun;
      if (action === 'start') {
        const lang = typeof msg.lang === 'string' && msg.lang.trim() ? msg.lang.trim() : 'zh-CN';
        if (!VOICE_LANG_RE.test(lang)) {
          // 不启动 sidecar，也不伪造语音事件（dryRun 只回 ack）
          sendAck(ws, 'voice-start', { ok: false, dryRun, detail: 'invalid lang: ' + lang.slice(0, 32) });
          if (!dryRun) {
            broadcastJson({ type: 'voice', event: 'error', message: '无效的语音语言代码：' + lang.slice(0, 32) });
            broadcastJson({ type: 'voice', event: 'stopped', reason: 'error' });
          }
          return;
        }
        if (dryRun) {
          // dryRun：只校验，不 spawn、不影响正在运行的语音会话
          sendAck(ws, 'voice-start', { ok: true, dryRun: true });
          return;
        }
        enqueueVoice(() => startVoice(ws, lang));
      } else if (action === 'stop') {
        if (dryRun) {
          sendAck(ws, 'voice-stop', { ok: true, dryRun: true });
          return;
        }
        enqueueVoice(() => stopVoice(ws));
      } else {
        const safe = action.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'unknown';
        sendAck(ws, 'voice-' + safe, { ok: false, dryRun, detail: 'unknown voice action' });
      }
    } else if (msg.type === 'system') {
      runSystemAction(ws, msg);
    } else if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong' }));
    } else if (msg.type === 'status') {
      // 调试 / 内存与延迟基准：当前常驻助手状态与 bridge 自身内存
      let rss = 0;
      try { rss = process.memoryUsage().rss; } catch {}
      ws.send(JSON.stringify({
        type: 'status',
        ok: true,
        mouseRunning: !!(mouseProc && mouseProc.exitCode == null),
        overlayRunning: !!(overlayProc && overlayProc.exitCode == null),
        clients: clients.size,
        rss,
      }));
    }
  });
  ws.on('error', () => {});
  ws.on('close', () => {
    clients.delete(ws);
    console.log('[bridge] client disconnected');
    // 最后一个页面断开时停掉悬浮圆环 / 鼠标助手 / 语音 sidecar，释放常驻进程内存；
    // 语音用队列保证排在尚未完成的 start 之后。
    if (clients.size === 0) {
      stopOverlay();
      stopMouseProc('last client disconnected');
      enqueueVoice(async () => {
        if (clients.size === 0 && voiceChild) {
          console.log('[bridge] last client disconnected; stopping voice sidecar');
          await voiceStopChild('client-closed');
        }
      });
    } else {
      hideOverlay();
    }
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
  console.log(`[bridge] 语音/系统动作：voice_listen.ps1 + system.ps1（仅 Windows，白名单）`);
});

process.on('SIGINT', () => {
  const child = voiceChild;
  voiceChild = null;
  if (child && child.proc) {
    child.stopRequested = true;
    try {
      if (child.proc.stdin && !child.proc.stdin.destroyed) {
        child.proc.stdin.write('stop\n');
        child.proc.stdin.end();
      }
    } catch {}
    setTimeout(() => {
      try { child.proc.kill(); } catch {}
      process.exit(0);
    }, 180);
  }
  wss.close();
  udp.close();
  if (!child || !child.proc) process.exit(0);
});
