// MOS 静态服务：正确的 MIME + 缓存策略 + 自动拉起本地桥 + 手机无线摄像头（局域网 WebRTC）
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import { randomBytes, X509Certificate } from 'node:crypto';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import selfsigned from 'selfsigned';
import QRCode from 'qrcode';
import { createLive2DLocal } from './src/live2d-local.js';
import { createAiProxy } from './src/ai-proxy.js';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1';
const localLive2D = createLive2DLocal({ projectRoot: root });
const aiProxy = createAiProxy({ env: process.env });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.data': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
  '.y4m': 'video/x-yuv4mpeg',
};

/* ============================================================
 *  手机无线摄像头（局域网）配置
 *  手机页面走 HTTPS（getUserMedia 需要安全上下文），WebRTC 只走局域网 host candidate。
 *  PC 页面仍由 127.0.0.1:4173 提供，信令 WS 同时挂在 HTTP / HTTPS 两个服务上。
 * ============================================================ */
const REMOTE = {
  name: '手机无线摄像头（局域网）',
  httpsPort: Number(process.env.REMOTE_CAMERA_PORT || 4174),
  bindHost: process.env.REMOTE_CAMERA_BIND || '0.0.0.0',
  certDir: resolve(root, '.certs'),
  ttlMs: clampInt(process.env.REMOTE_PAIR_TTL_MS, 30_000, 3_600_000, 300_000),
  disabled: /^(1|true|yes)$/i.test(process.env.REMOTE_CAMERA_DISABLE || ''),
  wsPath: '/remote-ws',
  maxRooms: 16,
  maxSdpBytes: 200_000,
  maxMessageBytes: 256 * 1024,
  certDays: 365,
  certRenewBeforeMs: 7 * 24 * 3600 * 1000,
};

const REMOTE_HINTS = {
  cert: '首次用手机扫码打开时，浏览器会提示“连接不安全”或“证书无效”。这是电脑本地生成的自签名证书，仅用于局域网直连，画面不会上传云端。Android Chrome：点“高级”→“继续前往 <电脑局域网 IP>（不安全）”；iOS Safari：点“显示详细信息”→“访问此网站”。不要在公共 Wi-Fi 上忽略证书警告。',
  firewall: '手机打不开页面或一直等待：确认手机和电脑连接同一个 Wi-Fi；Windows 首次运行会弹出防火墙提示，请允许 Node.js 访问“专用网络”；如已拒绝，可在“Windows 安全中心 - 防火墙和网络保护 - 允许应用通过防火墙”中勾选 Node.js，或放行 TCP 4174 端口（可用 REMOTE_CAMERA_PORT 修改）。路由器开启“AP 隔离 / 访客网络”时两台设备无法互访。电脑有 VPN / 虚拟网卡 / 多网卡时，二维码下方可切换“备用网卡”地址；也可以用 REMOTE_CAMERA_HOST=电脑局域网 IP 固定首选地址。',
  screen: '手机端会尝试用 Wake Lock 保持屏幕常亮（Android Chrome 支持；部分 iOS Safari 版本不支持，可在系统设置中延长自动锁屏时间）。',
  ios: 'Android Chrome 为主要支持浏览器；iOS 需 Safari 14.3 及以上。若 iOS 上 WebSocket 被自签名证书拦截，请先在手机上安装并信任该证书，或改用 Android 手机。',
  privacy: 'WebRTC 点对点直连，不使用云服务器、STUN 或 TURN，不录制也不保存画面；停止配对或关闭手机页面即断开。',
};

const TOKEN_RE = /^[A-Za-z0-9_-]{24,64}$/;
const CLOSE_CODES = {
  bad_request: 4001,
  evicted: 4002,
  pairing_invalid: 4003,
  pairing_expired: 4004,
  pairing_used: 4005,
  pc_not_ready: 4006,
  pc_exists: 4007,
  peer_left: 4009,
  expired: 4010,
  server_shutdown: 4011,
};

const remote = {
  available: false,
  reason: '',
  hosts: [],
  cert: null,
  httpsServer: null,
  wss: null,
  rooms: new Map(),
  startedAt: 0,
};

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function logRemote(message) {
  console.log(`  [remote] ${message}`);
}

function defaultRouteAddress() {
  // UDP connect 不发包，只让系统选出默认路由使用的本机地址（避免多网卡 / 虚拟网卡时选错 Wi-Fi 地址）
  let sock = null;
  try {
    sock = dgram.createSocket('udp4');
    sock.connect(53, '8.8.8.8');
    return String(sock.address().address || '');
  } catch {
    return '';
  } finally {
    try { if (sock) sock.close(); } catch {}
  }
}

function listLanHosts() {
  const found = [];
  let interfaces = {};
  try {
    interfaces = os.networkInterfaces();
  } catch {}
  for (const [name, addresses] of Object.entries(interfaces)) {
    for (const addr of addresses || []) {
      if (!addr || addr.family !== 'IPv4' || addr.internal) continue;
      const address = String(addr.address || '');
      if (!address || address.startsWith('127.') || address.startsWith('169.254.')) continue;
      const virtual = /(vethernet|hyper-v|wsl|docker|vmware|virtualbox|vbox|loopback|tailscale|zerotier|wintun|radmin|hamachi|utun|tap|tun|vpn|bridge)/i.test(name);
      const privateIp = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address);
      found.push({ name, address, virtual, privateIp });
    }
  }
  const routeAddr = defaultRouteAddress();
  // 真实 Wi-Fi / 有线网卡优先；同类里默认路由地址最优先、私网地址优先；虚拟网卡保留为备选
  found.sort((a, b) => Number(a.virtual) - Number(b.virtual)
    || Number(b.address === routeAddr) - Number(a.address === routeAddr)
    || Number(b.privateIp) - Number(a.privateIp)
    || a.name.localeCompare(b.name));
  const seen = new Set();
  const hosts = [];
  for (const item of found) {
    if (seen.has(item.address)) continue;
    seen.add(item.address);
    hosts.push(item.address);
  }
  const forced = String(process.env.REMOTE_CAMERA_HOST || '').trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(forced) && forced.split('.').every((n) => Number(n) >= 0 && Number(n) <= 255)) {
    return [forced, ...hosts.filter((h) => h !== forced)];
  }
  return hosts;
}

function describeListenError(err, listenPort) {
  const code = err && err.code;
  if (code === 'EADDRINUSE') return `HTTPS 端口 ${listenPort} 已被占用，请关闭占用该端口的程序，或设置 REMOTE_CAMERA_PORT 使用其他端口`;
  if (code === 'EACCES') return `没有权限监听 HTTPS 端口 ${listenPort}，请换用大于 1024 的端口（REMOTE_CAMERA_PORT）`;
  if (code === 'EADDRNOTAVAIL') return `无法绑定监听地址 ${REMOTE.bindHost}，请检查 REMOTE_CAMERA_BIND`;
  return (err && err.message) || '未知错误';
}

const CERT_FILE = join(REMOTE.certDir, 'remote-camera-cert.pem');
const KEY_FILE = join(REMOTE.certDir, 'remote-camera-key.pem');
const META_FILE = join(REMOTE.certDir, 'remote-camera-meta.json');

// 自签名证书：SAN 覆盖当前所有局域网 IPv4 + localhost/127.0.0.1；IP 变化或证书缺失/即将过期时重新生成。
async function loadOrCreateCert(hosts) {
  const now = Date.now();
  try {
    const [cert, key, metaRaw] = await Promise.all([
      readFile(CERT_FILE, 'utf8'),
      readFile(KEY_FILE, 'utf8'),
      readFile(META_FILE, 'utf8'),
    ]);
    const meta = JSON.parse(metaRaw);
    const x509 = new X509Certificate(cert);
    const validTo = new Date(x509.validTo).getTime();
    const covered = Array.isArray(meta.hosts) && hosts.every((h) => meta.hosts.includes(h));
    const fresh = Number.isFinite(validTo) && validTo - now > REMOTE.certRenewBeforeMs;
    if (covered && fresh && cert.includes('BEGIN CERTIFICATE') && key.includes('PRIVATE KEY')) {
      return {
        cert,
        key,
        hosts: meta.hosts,
        fingerprint: x509.fingerprint256,
        validTo: new Date(validTo).toISOString(),
        reused: true,
      };
    }
  } catch {}

  const altNames = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' },
  ];
  const hostname = String(os.hostname() || '').trim();
  if (/^[A-Za-z0-9.-]{1,253}$/.test(hostname)) altNames.push({ type: 2, value: hostname });
  for (const lanHost of hosts) altNames.push({ type: 7, ip: lanHost });

  const notBefore = new Date(now - 5 * 60 * 1000);
  const notAfter = new Date(now + REMOTE.certDays * 24 * 3600 * 1000);
  const pems = await selfsigned.generate(
    [
      { name: 'commonName', value: 'MOS Remote Camera (LAN)' },
      { name: 'organizationName', value: 'MOS Local' },
    ],
    {
      keyType: 'rsa',
      keySize: 2048,
      algorithm: 'sha256',
      notBeforeDate: notBefore,
      notAfterDate: notAfter,
      extensions: [
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
        { name: 'extKeyUsage', serverAuth: true },
        { name: 'subjectAltName', altNames },
      ],
    },
  );
  await mkdir(REMOTE.certDir, { recursive: true });
  await writeFile(CERT_FILE, pems.cert, { encoding: 'utf8', mode: 0o644 });
  await writeFile(KEY_FILE, pems.private, { encoding: 'utf8', mode: 0o600 });
  const meta = {
    hosts,
    createdAt: new Date(now).toISOString(),
    notAfter: notAfter.toISOString(),
    fingerprint: pems.fingerprint,
  };
  await writeFile(META_FILE, JSON.stringify(meta, null, 2), 'utf8');
  return {
    cert: pems.cert,
    key: pems.private,
    hosts,
    fingerprint: pems.fingerprint,
    validTo: notAfter.toISOString(),
    reused: false,
  };
}

async function initRemoteCamera() {
  if (REMOTE.disabled) {
    remote.available = false;
    remote.reason = '手机无线摄像头已通过 REMOTE_CAMERA_DISABLE 关闭';
    return remote;
  }
  if (!Number.isInteger(REMOTE.httpsPort) || REMOTE.httpsPort <= 0 || REMOTE.httpsPort > 65535) {
    remote.available = false;
    remote.reason = `REMOTE_CAMERA_PORT 无效：${process.env.REMOTE_CAMERA_PORT}`;
    console.warn(`[remote] ${remote.reason}`);
    return remote;
  }
  try {
    const hosts = listLanHosts();
    remote.hosts = hosts;
    const certInfo = await loadOrCreateCert(hosts);
    remote.cert = certInfo;

    const httpsServer = https.createServer({ key: certInfo.key, cert: certInfo.cert }, handleRemoteHttpsRequest);
    const wss = new WebSocketServer({
      noServer: true,
      clientTracking: false,
      perMessageDeflate: false,
      maxPayload: REMOTE.maxMessageBytes,
    });
    remote.wss = wss;
    httpsServer.on('upgrade', handleRemoteUpgrade);
    httpsServer.on('clientError', (_err, socket) => {
      try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch {}
    });

    await new Promise((resolveListen, rejectListen) => {
      const onError = (err) => {
        httpsServer.removeListener('listening', onListening);
        rejectListen(err);
      };
      const onListening = () => {
        httpsServer.removeListener('error', onError);
        resolveListen();
      };
      httpsServer.once('error', onError);
      httpsServer.once('listening', onListening);
      try {
        httpsServer.listen(REMOTE.httpsPort, REMOTE.bindHost);
      } catch (err) {
        onError(err);
      }
    });
    httpsServer.on('error', (err) => {
      console.warn('[remote] HTTPS 服务错误：', err && err.message);
    });
    remote.httpsServer = httpsServer;
    remote.startedAt = Date.now();

    if (!hosts.length) {
      remote.available = false;
      remote.reason = '未检测到局域网 IPv4 地址：请先连接 Wi-Fi 或网线，再重启服务';
    } else {
      remote.available = true;
      remote.reason = '';
    }
    logRemote(`HTTPS 配对服务已启动：${remote.available ? `https://${hosts[0]}:${REMOTE.httpsPort}/remote` : remote.reason}`);
    if (hosts.length > 1) logRemote(`其他可用局域网地址：${hosts.slice(1).map((h) => `${h}:${REMOTE.httpsPort}`).join('、')}`);
    if (certInfo.reused) logRemote(`复用已有自签名证书（SAN 覆盖 ${hosts.join('、') || 'localhost'}）`);
    else logRemote(`已生成自签名证书（SAN 覆盖 ${hosts.concat('127.0.0.1', 'localhost').join('、')}）`);
  } catch (err) {
    remote.available = false;
    remote.reason = `HTTPS 配对服务启动失败：${describeListenError(err, REMOTE.httpsPort)}`;
    console.warn(`[remote] ${remote.reason}`);
  }
  return remote;
}

function remoteHttpsBase() {
  const hosts = remote.hosts && remote.hosts.length ? remote.hosts : ['127.0.0.1'];
  const primary = hosts[0];
  return { hosts, primary, base: `https://${primary}:${REMOTE.httpsPort}` };
}

function pairingUrl(lanHost, token) {
  return `https://${lanHost}:${REMOTE.httpsPort}/remote${token ? `?t=${token}` : ''}`;
}

function remoteInfoPayload() {
  const { hosts, primary } = remoteHttpsBase();
  return {
    name: REMOTE.name,
    available: !!remote.available,
    reason: remote.reason || '',
    httpsPort: REMOTE.httpsPort,
    httpPort: port,
    bindHost: REMOTE.bindHost,
    hosts,
    primaryHost: remote.hosts.length ? primary : '',
    urls: remote.hosts.map((h) => ({ host: h, url: pairingUrl(h) })),
    ttlMs: REMOTE.ttlMs,
    cert: remote.cert
      ? { fingerprint: remote.cert.fingerprint, validTo: remote.cert.validTo, reused: !!remote.cert.reused }
      : null,
    hints: REMOTE_HINTS,
  };
}

/* ---------------- 配对房间与信令 ---------------- */

function sendJson(ws, payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function safeClose(ws, code, reason) {
  if (!ws) return;
  try {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close(code, reason);
  } catch {}
}

function rejectSocket(ws, code, message) {
  const closeCode = CLOSE_CODES[code] || 4000;
  const payload = JSON.stringify({ type: 'error', code, message });
  try {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload, () => safeClose(ws, closeCode, code));
    } else {
      safeClose(ws, closeCode, code);
    }
  } catch {
    safeClose(ws, closeCode, code);
  }
  const fallback = setTimeout(() => safeClose(ws, closeCode, code), 800);
  fallback.unref?.();
}

function stopExpiryTimer(room) {
  if (room.expiryTimer) {
    clearTimeout(room.expiryTimer);
    room.expiryTimer = null;
  }
}

function destroyRoom(room, reason) {
  if (!room || room.closed) return;
  room.closed = true;
  stopExpiryTimer(room);
  remote.rooms.delete(room.token);
  if (!reason) return;
  for (const peer of [room.pc, room.phone]) {
    if (!peer) continue;
    if (peer.readyState === WebSocket.OPEN) sendJson(peer, { type: 'expired', reason });
    safeClose(peer, CLOSE_CODES.expired, 'expired');
  }
}

function cleanupExpiredRooms() {
  const now = Date.now();
  for (const room of [...remote.rooms.values()]) {
    if (!room.phone && now > room.expiresAt) destroyRoom(room, 'pairing_expired');
  }
}

function createPairingRoom() {
  cleanupExpiredRooms();
  if (remote.rooms.size >= REMOTE.maxRooms) {
    const oldest = [...remote.rooms.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
    if (oldest) {
      logRemote('配对房间数量达到上限，回收最早的配对');
      for (const peer of [oldest.pc, oldest.phone]) {
        if (peer && peer.readyState === WebSocket.OPEN) sendJson(peer, { type: 'expired', reason: 'evicted' });
      }
      destroyRoom(oldest);
    }
  }
  const token = randomBytes(24).toString('base64url');
  const now = Date.now();
  const room = {
    token,
    createdAt: now,
    expiresAt: now + REMOTE.ttlMs,
    ttlMs: REMOTE.ttlMs,
    pc: null,
    phone: null,
    claimed: false,
    closed: false,
    expiryTimer: null,
  };
  // 仅在等待手机扫码阶段计时；手机加入后取消过期定时器，通话期间不会因 TTL 被踢断
  room.expiryTimer = setTimeout(() => {
    if (remote.rooms.get(token) === room && !room.phone) {
      logRemote('配对已过期，已清理');
      destroyRoom(room, 'pairing_expired');
    }
  }, REMOTE.ttlMs);
  room.expiryTimer.unref?.();
  remote.rooms.set(token, room);
  return room;
}

// ---------- 局域网 WebRTC 候选增强 ----------
// 真实手机 / 浏览器常把 host 候选地址替换成 mDNS（xxx.local）；跨设备局域网里 mDNS 经常解析失败，
// 表现为“手机扫码了但一直连不上”。这里在信令中继时把 mDNS 候选地址重写为可直连的局域网 IP：
// - 手机 → 电脑：用 WS 连接的对端地址（手机局域网 IP）；
// - 电脑 → 手机：用电脑默认路由 / 同网段局域网 IP。
// 仅当手机确实从局域网 IP 连入时启用（回环 / 自动化测试保持原样），且只改 `.local` 地址，不引入 STUN/TURN。
function normalizeRemoteAddress(addr) {
  return String(addr || '').replace(/^::ffff:/i, '').trim();
}

function isLanIpv4(ip) {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(String(ip || ''));
}

function pickPcLanIp(phoneIp) {
  const hosts = (remote.hosts || []).filter(isLanIpv4);
  if (!hosts.length) return '';
  const prefix = String(phoneIp || '').split('.').slice(0, 3).join('.');
  return hosts.find((h) => h.split('.').slice(0, 3).join('.') === prefix) || hosts[0];
}

function rewriteCandidateMdns(candidate, ip) {
  if (!candidate || typeof candidate.candidate !== 'string' || !ip) return candidate;
  const m = candidate.candidate.match(/^(candidate:\S+\s+\d+\s+\S+\s+\d+\s+)(\S+)(\s+\d+\s+typ\s+\S+.*)$/);
  if (!m || !/\.local$/i.test(m[2])) return candidate;
  return { ...candidate, candidate: m[1] + ip + m[3] };
}

function rewriteSdpMdns(sdp, ip) {
  if (!ip || typeof sdp !== 'string' || !sdp) return sdp;
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  const lines = sdp.split(/\r?\n/).map((line) => {
    const m = line.match(/^(a=candidate:\S+\s+\d+\s+\S+\s+\d+\s+)(\S+)(\s+\d+\s+typ\s+\S+.*)$/);
    if (!m || !/\.local$/i.test(m[2])) return line;
    return m[1] + ip + m[3];
  });
  // split 已保留末尾空元素，join 即可原样保留结尾换行；不要再补一个，否则多出空行会让浏览器报 Invalid SDP line
  return lines.join(eol);
}

function handleRemoteUpgrade(req, socket, head) {
  let pathname = '';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {}
  if (pathname !== REMOTE.wsPath || !remote.wss) {
    try { socket.destroy(); } catch {}
    return;
  }
  try {
    remote.wss.handleUpgrade(req, socket, head, (ws) => handleRemoteSocket(ws, req));
  } catch {
    try { socket.destroy(); } catch {}
  }
}

function handleRemoteSocket(ws, req) {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    rejectSocket(ws, 'bad_request', '配对请求无效');
    return;
  }
  const role = url.searchParams.get('role');
  const token = url.searchParams.get('t') || '';
  if (role !== 'pc' && role !== 'phone') {
    rejectSocket(ws, 'bad_request', '配对角色无效');
    return;
  }
  if (!TOKEN_RE.test(token)) {
    rejectSocket(ws, 'pairing_invalid', '配对信息无效或已失效，请在电脑端重新开始配对并扫描新的二维码');
    return;
  }
  const room = remote.rooms.get(token);
  if (!room) {
    rejectSocket(ws, 'pairing_invalid', '配对信息无效或已失效，请在电脑端重新开始配对并扫描新的二维码');
    return;
  }
  if (!room.phone && Date.now() > room.expiresAt) {
    destroyRoom(room, 'pairing_expired');
    rejectSocket(ws, 'pairing_expired', '配对已过期，请在电脑端重新生成二维码');
    return;
  }

  if (role === 'pc') {
    if (room.pc && room.pc.readyState === WebSocket.OPEN) {
      rejectSocket(ws, 'pc_exists', '该配对已连接电脑端');
      return;
    }
    room.pc = ws;
    ws.__remoteRole = 'pc';
    ws.__remoteToken = token;
    ws.__remoteAddr = normalizeRemoteAddress(req.socket.remoteAddress);
    sendJson(ws, { type: 'ready', role: 'pc', expiresAt: room.expiresAt, ttlMs: room.ttlMs });
    logRemote('电脑端已就绪，等待手机扫码配对');
  } else {
    if (room.claimed || room.phone) {
      rejectSocket(ws, 'pairing_used', '该二维码已被使用；如需重新连接，请在电脑端重新开始配对');
      return;
    }
    if (!room.pc || room.pc.readyState !== WebSocket.OPEN) {
      rejectSocket(ws, 'pc_not_ready', '电脑端尚未就绪，请稍后重试');
      return;
    }
    room.claimed = true;
    room.phone = ws;
    stopExpiryTimer(room);
    ws.__remoteRole = 'phone';
    ws.__remoteToken = token;
    ws.__remoteAddr = normalizeRemoteAddress(req.socket.remoteAddress);
    sendJson(ws, { type: 'ready', role: 'phone' });
    sendJson(room.pc, { type: 'phone-joined' });
    logRemote('手机已加入，开始 WebRTC 协商');
  }

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    const current = remote.rooms.get(token);
    if (!current || (current.pc !== ws && current.phone !== ws)) return;
    let msg;
    try {
      msg = JSON.parse(data.toString('utf8'));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
    const peer = role === 'pc' ? current.phone : current.pc;
    if (!peer || peer.readyState !== WebSocket.OPEN) return;
    const phoneAddr = normalizeRemoteAddress(current.phone && current.phone.__remoteAddr);
    const phoneLan = isLanIpv4(phoneAddr) ? phoneAddr : '';
    const pcLan = phoneLan ? pickPcLanIp(phoneLan) : '';
    const rewriteIp = role === 'phone' ? phoneLan : pcLan;
    if (rewriteIp && !current.mdnsRewriteLogged) {
      current.mdnsRewriteLogged = true;
      logRemote(`已启用局域网候选重写（手机 ${phoneLan || '—'} / 电脑 ${pcLan || '—'}）：mDNS 候选将改写为局域网 IP`);
    }

    // 仅中继 WebRTC 信令，不转发任意数据
    if (msg.type === 'offer' || msg.type === 'answer') {
      if (role === 'pc' && msg.type === 'offer') return;
      if (role === 'phone' && msg.type === 'answer') return;
      if (typeof msg.sdp !== 'string' || !msg.sdp || msg.sdp.length > REMOTE.maxSdpBytes) return;
      const sdp = rewriteIp ? rewriteSdpMdns(msg.sdp, rewriteIp) : msg.sdp;
      sendJson(peer, { type: msg.type, sdp });
      return;
    }
    if (msg.type === 'ice') {
      let candidate = msg.candidate ?? null;
      if (candidate !== null) {
        if (typeof candidate === 'string') {
          candidate = { candidate: candidate.slice(0, 4096), sdpMid: null, sdpMLineIndex: null, usernameFragment: null };
        } else if (typeof candidate === 'object' && !Array.isArray(candidate)) {
          candidate = {
            candidate: typeof candidate.candidate === 'string' ? candidate.candidate.slice(0, 4096) : '',
            sdpMid: typeof candidate.sdpMid === 'string' ? candidate.sdpMid.slice(0, 64) : null,
            sdpMLineIndex: Number.isInteger(candidate.sdpMLineIndex) ? candidate.sdpMLineIndex : null,
            usernameFragment: typeof candidate.usernameFragment === 'string' ? candidate.usernameFragment.slice(0, 256) : null,
          };
          if (!candidate.candidate) return;
        } else {
          return;
        }
      }
      if (candidate && rewriteIp) candidate = rewriteCandidateMdns(candidate, rewriteIp);
      sendJson(peer, { type: 'ice', candidate });
      return;
    }
    if (msg.type === 'bye') {
      sendJson(peer, { type: 'bye', reason: typeof msg.reason === 'string' ? msg.reason.slice(0, 120) : 'bye' });
    }
  });

  ws.on('close', () => handleRemoteClose(ws, token, role));
  ws.on('error', () => {
    try { ws.terminate(); } catch {}
  });
}

function handleRemoteClose(ws, token, role) {
  const room = remote.rooms.get(token);
  if (!room) return;
  if (role === 'pc' && room.pc === ws) {
    room.pc = null;
    if (room.phone) {
      sendJson(room.phone, { type: 'pc-left' });
      safeClose(room.phone, CLOSE_CODES.peer_left, 'peer-left');
    }
    destroyRoom(room);
    logRemote('电脑端已断开，配对已清理');
  } else if (role === 'phone' && room.phone === ws) {
    room.phone = null;
    if (room.pc) {
      sendJson(room.pc, { type: 'phone-left' });
      safeClose(room.pc, CLOSE_CODES.peer_left, 'peer-left');
    }
    destroyRoom(room);
    logRemote('手机已断开，配对已清理');
  }
}

/* ---------------- 远程摄像头 HTTP 接口 ---------------- */

function sendJsonResponse(res, status, payload) {
  const body = JSON.stringify(payload);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  try {
    res.writeHead(status, headers);
    res.end(res.req && res.req.method === 'HEAD' ? undefined : body);
  } catch {}
}

function methodNotAllowed(res, allow) {
  try {
    res.writeHead(405, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      Allow: allow,
    });
    res.end(JSON.stringify({ error: 'method_not_allowed', message: `仅支持 ${allow}` }));
  } catch {}
}

async function handleRemoteInfo(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    methodNotAllowed(res, 'GET, HEAD');
    return;
  }
  await remoteReady;
  sendJsonResponse(res, 200, remoteInfoPayload());
}

async function handleRemotePair(req, res) {
  if (req.method !== 'POST') {
    methodNotAllowed(res, 'POST');
    return;
  }
  // 丢弃请求体（当前不需要参数；保留 read 防止连接悬挂）
  try {
    req.resume();
  } catch {}
  await remoteReady;
  if (!remote.available) {
    const payload = remoteInfoPayload();
    sendJsonResponse(res, 503, {
      error: 'remote_unavailable',
      message: remote.reason || '手机无线摄像头当前不可用',
      reason: remote.reason || '',
      ...payload,
    });
    return;
  }
  let room;
  try {
    room = createPairingRoom();
  } catch (err) {
    sendJsonResponse(res, 500, { error: 'pair_failed', message: '创建配对失败：' + ((err && err.message) || '未知错误') });
    return;
  }
  const { hosts, primary } = remoteHttpsBase();
  const url = pairingUrl(primary, room.token);
  let qrDataUrl;
  try {
    qrDataUrl = await QRCode.toDataURL(url, { width: 420, margin: 2, errorCorrectionLevel: 'M' });
  } catch (err) {
    destroyRoom(room);
    sendJsonResponse(res, 500, { error: 'qr_failed', message: '二维码生成失败：' + ((err && err.message) || '未知错误') });
    return;
  }
  logRemote(`已生成配对二维码（有效期 ${Math.round(REMOTE.ttlMs / 1000)} 秒，地址 ${primary}:${REMOTE.httpsPort}）`);
  sendJsonResponse(res, 200, {
    token: room.token,
    url,
    qrDataUrl,
    host: primary,
    hosts,
    urls: hosts.map((h) => ({ host: h, url: pairingUrl(h, room.token) })),
    httpsPort: REMOTE.httpsPort,
    expiresAt: room.expiresAt,
    ttlMs: REMOTE.ttlMs,
    hints: REMOTE_HINTS,
  });
}

async function handleRemoteQr(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    methodNotAllowed(res, 'GET, HEAD');
    return;
  }
  const raw = url.searchParams.get('url') || '';
  const format = (url.searchParams.get('format') || 'png').toLowerCase();
  try {
    if (!raw || raw.length > 1024) throw new Error('length');
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol');
  } catch {
    sendJsonResponse(res, 400, { error: 'invalid_url', message: 'url 参数必须是 http/https 链接（不超过 1024 字符）' });
    return;
  }
  try {
    if (format === 'json') {
      const dataUrl = await QRCode.toDataURL(raw, { width: 420, margin: 2, errorCorrectionLevel: 'M' });
      sendJsonResponse(res, 200, { url: raw, dataUrl, qrDataUrl: dataUrl, format: 'png' });
      return;
    }
    if (format === 'svg') {
      const svg = await QRCode.toString(raw, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Content-Length': Buffer.byteLength(svg),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : svg);
      return;
    }
    if (format === 'png') {
      const png = await QRCode.toBuffer(raw, { type: 'png', width: 420, margin: 2, errorCorrectionLevel: 'M' });
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': png.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : png);
      return;
    }
    sendJsonResponse(res, 400, { error: 'invalid_format', message: 'format 仅支持 png / svg / json' });
  } catch (err) {
    sendJsonResponse(res, 500, { error: 'qr_failed', message: '二维码生成失败：' + ((err && err.message) || '未知错误') });
  }
}

/* ---------------- 手机页面（仅 HTTPS 4174 暴露） ---------------- */

const PHONE_ASSETS = {
  '/remote': ['index.html', 'text/html; charset=utf-8'],
  '/remote/': ['index.html', 'text/html; charset=utf-8'],
  '/remote/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/remote/phone.js': ['phone.js', 'text/javascript; charset=utf-8'],
  '/remote/phone.css': ['phone.css', 'text/css; charset=utf-8'],
};

const PHONE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "media-src 'self' blob: mediastream:",
  "connect-src 'self' ws: wss:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

async function handleRemoteHttpsRequest(req, res) {
  try {
    const url = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    if (pathname === '/') {
      res.writeHead(302, { Location: `/remote${url.search}`, 'Cache-Control': 'no-store' }).end();
      return;
    }
    if (pathname === '/favicon.ico') {
      res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' }).end('405 Method Not Allowed');
      return;
    }
    const entry = PHONE_ASSETS[pathname];
    if (!entry) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('404 Not Found');
      return;
    }
    const data = await readFile(join(root, 'remote', entry[0]));
    res.writeHead(200, {
      'Content-Type': entry[1],
      'Content-Length': data.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(self)',
      'Content-Security-Policy': PHONE_CSP,
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    try {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('404 Not Found');
    } catch {}
  }
}

/* ---------------- HTTP 静态服务（保持原有行为） ---------------- */

async function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  // 不通过静态服务暴露本地证书私钥、git 元数据等
  if (/^\/(\.certs|\.git|\.desktop-profile|node_modules)(\/|$)/.test(pathname)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
    return;
  }
  const filePath = resolve(join(root, normalize(pathname)));
  if (!filePath.startsWith(root)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  const info = await stat(filePath);
  if (!info.isFile()) throw new Error('not a file');
  const ext = extname(filePath).toLowerCase();
  // wasm / 模型 / vendor / 测试模型长期不变：允许浏览器磁盘缓存，避免每次冷启动重新下载几十 MB
  const immutable = /\/(vendor|models|test\/assets)\//.test(pathname) || ['.wasm', '.task', '.data'].includes(ext);
  const cacheControl = immutable ? 'public, max-age=31536000, immutable' : 'no-cache';
  const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  const baseHeaders = {
    'Cache-Control': cacheControl,
    ETag: etag,
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
  };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, baseHeaders).end();
    return;
  }
  const data = await readFile(filePath);
  res.writeHead(200, {
    ...baseHeaders,
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': data.length,
  });
  res.end(data);
}

/* ---------------- 本机 Live2D 模型文件夹（应用内选择器，不走系统原生弹窗） ---------------- */

function isLoopbackRequest(req) {
  const addr = normalizeRemoteAddress(req.socket && req.socket.remoteAddress);
  return addr === '127.0.0.1' || addr === '::1' || addr === 'localhost';
}

async function readLocalJson(req, maxBytes = 64 * 1024) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > maxBytes) throw new Error('too_large');
  }
  return raw ? JSON.parse(raw) : {};
}

async function handleLocalLive2D(req, res, url) {
  // 只允许本机回环访问；不返回 CORS 头，局域网 / 其它网页读不到结果。
  if (!isLoopbackRequest(req)) {
    sendJsonResponse(res, 403, { ok: false, error: '仅允许本机访问' });
    return;
  }
  const crossSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (crossSite === 'cross-site') {
    sendJsonResponse(res, 403, { ok: false, error: '仅允许同源页面访问' });
    return;
  }
  const sub = url.pathname.slice('/api/local/live2d/'.length);
  if (sub === 'list') {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST');
    let body;
    try { body = await readLocalJson(req); } catch { return sendJsonResponse(res, 400, { ok: false, error: '请求格式错误' }); }
    const result = await localLive2D.list(body && body.path);
    // 逻辑错误（路径不存在等）走 200 + ok:false，避免浏览器控制台刷 “Failed to load resource”
    sendJsonResponse(res, 200, result);
    return;
  }
  if (sub === 'scan') {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST');
    let body;
    try { body = await readLocalJson(req); } catch { return sendJsonResponse(res, 400, { ok: false, error: '请求格式错误' }); }
    const result = await localLive2D.scan(body && body.path);
    sendJsonResponse(res, 200, result);
    return;
  }
  if (sub === 'files') {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST');
    let body;
    try { body = await readLocalJson(req, 16 * 1024); } catch { return sendJsonResponse(res, 400, { ok: false, error: '请求格式错误' }); }
    const result = await localLive2D.modelFiles(body && body.token, body && body.modelPath);
    sendJsonResponse(res, 200, result);
    return;
  }
  if (sub === 'file') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(res, 'GET');
    const result = await localLive2D.fileFor(url.searchParams.get('token'), url.searchParams.get('rel'));
    if (!result.ok) {
      sendJsonResponse(res, result.code === 'token' ? 403 : 404, result);
      return;
    }
    try {
      res.writeHead(200, {
        'Content-Type': result.mime,
        'Content-Length': result.size,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : result.data);
    } catch {}
    return;
  }
  sendJsonResponse(res, 404, { ok: false, error: 'not_found' });
}

async function handleHttpRequest(req, res) {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('400 Bad Request');
    return;
  }
  if (url.pathname.startsWith('/api/local/live2d/')) return handleLocalLive2D(req, res, url);
  if (url.pathname.startsWith('/api/ai/')) return aiProxy.handle(req, res, url);
  if (url.pathname === '/remote-info') return handleRemoteInfo(req, res);
  if (url.pathname === '/remote-pair') return handleRemotePair(req, res);
  if (url.pathname === '/remote-qr') return handleRemoteQr(req, res, url);
  if (url.pathname === '/translate') return handleTranslate(req, res);
  try {
    return await serveStatic(req, res, url);
  } catch {
    // 与旧行为一致：静态文件不存在 / 不可读时返回 404（而不是 500）
    if (!res.headersSent) res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
    else try { res.end(); } catch {}
  }
}

// ---------- 无障碍翻译代理（可选在线翻译；文本会发送到第三方翻译服务） ----------
function normalizeTranslateLang(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v) return '';
  if (v === 'zh' || v === 'zh-cn' || v === 'cn' || v.startsWith('zh-')) return 'zh-CN';
  if (v === 'en' || v === 'en-us' || v === 'en-gb' || v.startsWith('en-')) return 'en-US';
  return '';
}

function splitTranslateChunks(text, maxLen = 360) {
  const chars = Array.from(String(text || ''));
  if (chars.length <= maxLen) return [String(text || '')];
  const chunks = [];
  let buf = '';
  for (const ch of chars) {
    buf += ch;
    if (buf.length >= maxLen || /[。！？!?；;\n]/.test(ch)) {
      if (buf.trim()) chunks.push(buf);
      buf = '';
    }
  }
  if (buf.trim()) chunks.push(buf);
  return chunks;
}

async function myMemoryTranslate(text, from, to) {
  const pair = `${from === 'zh-CN' ? 'zh-CN' : 'en'}|${to === 'zh-CN' ? 'zh-CN' : 'en'}`;
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(pair)}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = await resp.json();
  const out = data && data.responseData && data.responseData.translatedText;
  if (!out || (data.responseStatus && Number(data.responseStatus) !== 200)) {
    throw new Error((data && data.responseDetails) || 'translation failed');
  }
  return String(out).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

async function handleTranslate(req, res) {
  if (req.method !== 'POST') {
    methodNotAllowed(res, 'POST');
    return;
  }
  let raw = '';
  try {
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 40000) throw new Error('too large');
    }
  } catch {
    sendJsonResponse(res, 413, { ok: false, error: 'too_large', message: '文本过长' });
    return;
  }
  let body;
  try {
    body = JSON.parse(raw || '{}');
  } catch {
    sendJsonResponse(res, 400, { ok: false, error: 'bad_json', message: '请求格式错误' });
    return;
  }
  const text = String((body && body.text) || '').trim();
  const from = normalizeTranslateLang(body && body.from);
  const to = normalizeTranslateLang(body && body.to);
  if (!text) {
    sendJsonResponse(res, 400, { ok: false, error: 'empty_text', message: '没有需要翻译的文本' });
    return;
  }
  if (text.length > 2000) {
    sendJsonResponse(res, 413, { ok: false, error: 'too_long', message: '单次翻译最多 2000 字' });
    return;
  }
  if (!from || !to || from === to) {
    sendJsonResponse(res, 400, { ok: false, error: 'bad_lang', message: '目前支持中文 ↔ English' });
    return;
  }
  try {
    const chunks = splitTranslateChunks(text);
    const parts = [];
    for (const chunk of chunks) {
      parts.push(await myMemoryTranslate(chunk, from, to));
    }
    sendJsonResponse(res, 200, {
      ok: true,
      translatedText: parts.join(from === 'zh-CN' ? ' ' : ''),
      provider: 'mymemory',
      from,
      to,
    });
  } catch (err) {
    console.warn('[translate] 在线翻译失败：', err && err.message);
    sendJsonResponse(res, 502, {
      ok: false,
      error: 'translate_failed',
      message: '在线翻译暂不可用（需要联网；文本会发送到第三方翻译服务）。可尝试关闭“在线翻译”使用内置短语库。',
    });
  }
}

const server = http.createServer((req, res) => {
  handleHttpRequest(req, res).catch((err) => {
    console.warn('[studio] 请求处理失败：', err && err.message);
    try {
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('500 Internal Server Error');
      else res.end();
    } catch {}
  });
});
server.on('upgrade', handleRemoteUpgrade);

function bridgeReachable() {
  return new Promise((resolveResult) => {
    const socket = net.connect({ host: '127.0.0.1', port: 8765 });
    const done = (ok) => {
      socket.destroy();
      resolveResult(ok);
    };
    socket.setTimeout(300, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

let bridgeChild = null;
async function ensureBridge() {
  if (await bridgeReachable()) return;
  // 本地桥（跨程序按键 + VMC/OSC）随静态服务一起启动，用户不再需要单独开终端
  bridgeChild = spawn(process.execPath, [resolve(root, 'bridge/server.mjs')], {
    cwd: root,
    stdio: 'ignore',
    windowsHide: true,
  });
  bridgeChild.on('error', (err) => console.warn('[studio] 本地桥启动失败：', err.message));
  bridgeChild.on('exit', (code) => {
    if (code) console.warn(`[studio] 本地桥已退出（code ${code}）`);
    bridgeChild = null;
  });
  console.log('  本地桥：已自动启动 ws://127.0.0.1:8765');
}

process.on('exit', () => {
  try { if (bridgeChild) bridgeChild.kill(); } catch {}
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const room of [...remote.rooms.values()]) {
    for (const peer of [room.pc, room.phone]) {
      if (peer && peer.readyState === WebSocket.OPEN) {
        sendJson(peer, { type: 'bye', reason: 'server_shutdown' });
        safeClose(peer, CLOSE_CODES.server_shutdown, 'server-shutdown');
      }
    }
    destroyRoom(room);
  }
  try { remote.wss && remote.wss.close(); } catch {}
  try { remote.httpsServer && remote.httpsServer.close(); } catch {}
  try { server.close(); } catch {}
  try { if (bridgeChild) bridgeChild.kill(); } catch {}
  const timer = setTimeout(() => process.exit(0), 400);
  timer.unref?.();
  if (signal) process.exitCode = 0;
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

// 证书路径 / 提示文案等常量全部就绪后再启动远程摄像头（内部会 await 证书生成与 HTTPS 监听）
const remoteReady = initRemoteCamera();

server.listen(port, host, () => {
  console.log(`\n  MOS · Motion Studio  →  http://${host}:${port}/\n`);
  console.log(`  手势模式：http://${host}:${port}/?autostart=1&mode=hand`);
  console.log(`  融合模式：http://${host}:${port}/?autostart=1&mode=fusion`);
  console.log('  跨程序（PPT / 标签 / 软件 / 系统鼠标）：npm run global，或双击 start-global.bat');
  console.log('  后台运行：桌面窗口可最小化或被其他程序覆盖，手保持在摄像头画面内即可继续控制前台\n');
  ensureBridge();
});
