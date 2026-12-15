// 手机无线摄像头（局域网）集成测试：真实 Chromium + 假摄像头 + 自签名 HTTPS + WebRTC
// 前提：test/assets/hand2.y4m 存在（gitignored，本地测试素材）；Chrome 位于 CHROME_PATH 或默认路径。
// 若 4173 服务未启动，本脚本会自行启动 `node server.mjs` 并在结束时关闭；若 4173 已被旧版服务占用，
// 会给出明确提示（需重启 npm start）。
import assert from 'node:assert/strict';
import path from 'node:path';
import https from 'node:https';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import WebSocket from 'ws';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = (process.env.MOS_TEST_BASE || 'http://127.0.0.1:4173').replace(/\/+$/, '');
const Y4M = path.resolve(ROOT, 'test/assets/hand2.y4m');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const TOKEN_FMT = /^[A-Za-z0-9_-]{24,64}$/;
const WAIT = { polling: 100 };
// 全局看门狗：正常流程 < 30s；若意外挂起则带诊断强制退出，避免无限等待
const WATCHDOG_MS = 150000;

const diagnostics = {
  checks: [],
  pcPageErrors: [],
  phonePageErrors: [],
  serverLog: '',
  spawnedServer: false,
};

let browser = null;
let pcPage = null;
let phonePage = null;
let serverInfo = null;
let phoneBase = '';
let spawnedChild = null;
let watchdog = null;

function ok(name, extra) {
  diagnostics.checks.push(name);
  console.log(` - ok: ${name}${extra ? ` (${extra})` : ''}`);
}

async function fetchJson(url, timeoutMs = 4000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, data, text };
}

function httpsGet(url, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    // 用自定义 Agent 直连：部分开发机设置了 HTTP(S)_PROXY + NODE_USE_ENV_PROXY=1，
    // Node 默认的 http/https 会把局域网地址也交给代理，导致 TLS 被重置。
    const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: false });
    const req = https.get(url, { agent, rejectUnauthorized: false, timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('timeout', () => req.destroy(new Error('https timeout')));
    req.on('error', reject);
  });
}

async function probeServer() {
  try {
    const res = await fetch(`${BASE}/remote-info`, { signal: AbortSignal.timeout(1500) });
    if (res.status === 404) return { state: 'stale' };
    if (!res.ok) return { state: 'http-error', status: res.status };
    return { state: 'ok', info: await res.json() };
  } catch {
    return { state: 'down' };
  }
}

async function ensureServer() {
  let probe = await probeServer();
  if (probe.state === 'stale') {
    throw new Error(`端口 ${new URL(BASE).port} 上运行的是旧版 MOS 服务（/remote-info 返回 404）。请先结束旧的 node server.mjs 进程并重新执行 npm start 后再运行本测试。`);
  }
  if (probe.state === 'down') {
    const listenPort = new URL(BASE).port || '4173';
    const remotePort = process.env.REMOTE_CAMERA_PORT || '4174';
    const log = [];
    const child = spawn(process.execPath, ['server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, PORT: listenPort, REMOTE_CAMERA_PORT: remotePort },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    diagnostics.spawnedServer = true;
    spawnedChild = child;
    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      log.push(text);
      diagnostics.serverLog += text;
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      log.push(text);
      diagnostics.serverLog += text;
    });
    child.on('error', (err) => { diagnostics.serverLog += `\n[spawn error] ${err.message}`; });
    let exited = null;
    child.on('exit', (code) => { exited = code; });
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      await sleep(350);
      if (exited !== null) throw new Error(`服务启动失败（exit ${exited}）：\n${log.join('')}`);
      probe = await probeServer();
      if (probe.state === 'ok' || probe.state === 'stale') break;
      if (probe.state === 'http-error') throw new Error(`服务返回异常 HTTP ${probe.status}：\n${log.join('')}`);
    }
    if (probe.state !== 'ok') throw new Error(`等待服务启动超时（25s）：\n${log.join('')}`);
  }
  const infoRes = await fetchJson(`${BASE}/remote-info`);
  assert.equal(infoRes.status, 200, '/remote-info 状态码');
  const info = infoRes.data;
  assert.ok(info && info.available === true, `/remote-info.available 应为 true，实际：${JSON.stringify(info && { available: info.available, reason: info.reason })}`);
  assert.ok(Array.isArray(info.hosts) && info.hosts.length > 0, '/remote-info.hosts 应包含至少一个局域网 IPv4');
  assert.ok(Number.isInteger(info.httpsPort) && info.httpsPort > 0, '/remote-info.httpsPort');
  return info;
}

function wsProbe(url, options = {}) {
  return new Promise((resolve) => {
    const messages = [];
    let closed = null;
    let settled = false;
    let socket;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ messages, closed });
    };
    const timer = setTimeout(() => {
      try { socket && socket.terminate(); } catch {}
      finish();
    }, 6000);
    try {
      socket = new WebSocket(url, options);
    } catch (err) {
      closed = { code: -1, reason: String((err && err.message) || err) };
      finish();
      return;
    }
    socket.on('message', (data) => {
      try { messages.push(JSON.parse(data.toString())); } catch {}
    });
    socket.on('close', (code, reason) => {
      closed = { code, reason: reason ? reason.toString() : '' };
      finish();
    });
    socket.on('error', () => { /* close 随后触发 */ });
  });
}

async function pcEval(fn, ...args) {
  return pcPage.evaluate(fn, ...args);
}

async function main() {
  watchdog = setTimeout(() => {
    console.error(`\n[remote-camera test] 全局超时（${WATCHDOG_MS / 1000}s），强制退出。已通过检查：${diagnostics.checks.length} 项`);
    console.error(JSON.stringify({ checks: diagnostics.checks, pcPageErrors: diagnostics.pcPageErrors, phonePageErrors: diagnostics.phonePageErrors }, null, 2));
    process.exit(1);
  }, WATCHDOG_MS);

  assert.ok(existsSync(CHROME), `找不到 Chrome：${CHROME}（可通过 CHROME_PATH 指定）`);
  assert.ok(existsSync(Y4M), `找不到假摄像头素材：${Y4M}（test/assets 不入库，请本地准备 hand2.y4m）`);

  serverInfo = await ensureServer();
  phoneBase = `https://${serverInfo.primaryHost}:${serverInfo.httpsPort}/remote`;
  ok('服务与 /remote-info', `hosts=${serverInfo.hosts.join(',')} httpsPort=${serverInfo.httpsPort}`);

  // 1) 现有 HTTP 静态服务不受影响
  const rootRes = await fetch(`${BASE}/`, { cache: 'no-store' });
  const rootHtml = await rootRes.text();
  assert.equal(rootRes.status, 200, 'GET / 应保持 200');
  assert.match(rootRes.headers.get('content-type') || '', /text\/html/, 'GET / Content-Type');
  assert.ok(rootHtml.includes('MOS'), 'GET / 仍返回 MOS 页面');
  assert.equal(rootRes.headers.get('cache-control'), 'no-cache');
  ok('HTTP 静态服务保持正常');

  // 2) 二维码接口：PNG / SVG / JSON data URL / 非法参数
  const qrTarget = `${phoneBase}?t=example-token-for-qr`;
  const qrPng = await fetch(`${BASE}/remote-qr?url=${encodeURIComponent(qrTarget)}`);
  const qrPngBuf = Buffer.from(await qrPng.arrayBuffer());
  assert.equal(qrPng.status, 200, 'QR PNG 状态码');
  assert.match(qrPng.headers.get('content-type') || '', /image\/png/, 'QR PNG Content-Type');
  assert.equal(qrPngBuf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'QR PNG 文件头');
  assert.ok(qrPngBuf.length > 500, 'QR PNG 应包含有效图像数据');
  const qrSvg = await fetch(`${BASE}/remote-qr?url=${encodeURIComponent(qrTarget)}&format=svg`);
  const qrSvgText = await qrSvg.text();
  assert.equal(qrSvg.status, 200);
  assert.match(qrSvg.headers.get('content-type') || '', /image\/svg\+xml/);
  assert.ok(qrSvgText.includes('<svg'), 'QR SVG 内容');
  const qrJson = await fetchJson(`${BASE}/remote-qr?url=${encodeURIComponent(qrTarget)}&format=json`);
  assert.equal(qrJson.status, 200);
  assert.match(qrJson.data.qrDataUrl || '', /^data:image\/png;base64,[A-Za-z0-9+/=]+$/, 'QR JSON dataURL');
  assert.equal(Buffer.from(qrJson.data.qrDataUrl.split(',')[1], 'base64').subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'QR JSON dataURL 解码后应为 PNG');
  const qrBad = await fetchJson(`${BASE}/remote-qr?url=${encodeURIComponent('javascript:alert(1)')}`);
  assert.equal(qrBad.status, 400, '非 http/https 的 url 应返回 400');
  const qrMissing = await fetchJson(`${BASE}/remote-qr`);
  assert.equal(qrMissing.status, 400, '缺少 url 应返回 400');
  const pairGet = await fetchJson(`${BASE}/remote-pair`);
  assert.equal(pairGet.status, 405, 'GET /remote-pair 应返回 405');
  ok('二维码接口（PNG / SVG / JSON / 参数校验）');

  // 3) HTTPS 手机页：只暴露手机页面资源；/ 重定向到 /remote；不暴露 PC 源码
  const httpsRoot = phoneBase.replace(/\/remote$/, '');
  const httpsIndex = await httpsGet(`${httpsRoot}/`);
  assert.equal(httpsIndex.status, 302, 'HTTPS / 应 302');
  assert.equal(httpsIndex.headers.location, '/remote', 'HTTPS / 重定向到 /remote');
  const httpsPage = await httpsGet(phoneBase);
  assert.equal(httpsPage.status, 200, 'HTTPS /remote 状态码');
  assert.match(httpsPage.headers['content-type'] || '', /text\/html/, 'HTTPS /remote Content-Type');
  assert.ok(httpsPage.body.includes('手机无线摄像头'), '手机页应包含产品名');
  assert.ok(httpsPage.body.includes('phone.js'), '手机页应引用 phone.js');
  assert.match(String(httpsPage.headers['content-security-policy'] || ''), /default-src 'none'/, '手机页应有 CSP');
  assert.equal(httpsPage.headers['cache-control'], 'no-store');
  const httpsApp = await httpsGet(`${httpsRoot}/index.html`);
  assert.equal(httpsApp.status, 404, 'HTTPS 不应暴露 PC 应用页面');
  const httpsCerts = await httpsGet(`${httpsRoot}/.certs/remote-camera-key.pem`);
  assert.equal(httpsCerts.status, 404, 'HTTPS 不应暴露证书私钥');
  const httpCerts = await fetch(`${BASE}/.certs/remote-camera-key.pem`);
  assert.equal(httpCerts.status, 404, 'HTTP 静态服务也不应暴露证书私钥');
  ok('HTTPS 仅暴露手机页面（重定向 / CSP / 路径隔离）');

  // 4) 浏览器：PC 页（同源 harness）+ 手机页（HTTPS + 假摄像头 + 忽略自签名证书）
  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: [
      '--no-sandbox',
      '--autoplay-policy=no-user-gesture-required',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${Y4M}`,
      '--ignore-certificate-errors',
      // 默认不禁用 mDNS（与真实手机端一致）；仅在无头环境 mDNS 异常时可用 MOS_TEST_DISABLE_MDNS=1 排查
      ...(process.env.MOS_TEST_DISABLE_MDNS === '1' ? ['--disable-features=WebRtcHideLocalIpsWithMdns'] : []),
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
    defaultViewport: { width: 1280, height: 900 },
  });
  pcPage = await browser.newPage();
  pcPage.on('pageerror', (err) => diagnostics.pcPageErrors.push(`pageerror: ${err.message}`));
  pcPage.on('console', (msg) => {
    if (msg.type() === 'error') diagnostics.pcPageErrors.push(`console: ${msg.text()}`);
  });
  // harness 是 /remote-info（JSON，无 favicon 声明），浏览器会自动请求 /favicon.ico；
  // 这里直接应答该请求，避免把无关的 404 控制台噪音算作页面错误。
  await pcPage.setRequestInterception(true);
  pcPage.on('request', (req) => {
    if (req.url().endsWith('/favicon.ico')) req.respond({ status: 200, contentType: 'image/x-icon', body: '' }).catch(() => {});
    else req.continue().catch(() => {});
  });
  // 用同源 200 的 JSON 页作为 harness（不加载现有 app 页面，避免与 lead 的 UI 改动互相影响）
  const harnessRes = await pcPage.goto(`${BASE}/remote-info`, { waitUntil: 'domcontentloaded', timeout: 15000 });
  assert.equal(harnessRes.status(), 200, 'PC harness 页面状态码');
  ok('Chromium 启动（WebRTC + 假摄像头 + 忽略自签名证书）');

  // 5) PC 端创建远程摄像头，开始配对
  const started = await pcPage.evaluate(async () => {
    const mod = await import('/src/remote-camera.js');
    const stateLog = [];
    const errorLog = [];
    const streamLog = [];
    const rc = mod.createRemoteCamera({
      onState: (state, detail) => stateLog.push({ state, reason: (detail && detail.reason) || null }),
      onError: (err) => errorLog.push({ code: (err && err.code) || null, message: (err && err.message) || '' }),
      onStream: (stream) => streamLog.push({ tracks: stream.getTracks().length, video: stream.getVideoTracks().length }),
    });
    window.__rcTest = { mod, rc, stateLog, errorLog, streamLog };
    const pairing = await rc.startPairing();
    const wait = rc.waitForStream(60000).then(
      (stream) => ({ ok: true, stream }),
      (err) => ({ ok: false, code: (err && err.code) || null, message: (err && err.message) || '' }),
    );
    window.__rcTest.wait = wait;
    return {
      pairing,
      state: rc.state,
      pairingGetter: rc.pairing,
      stateLog: stateLog.slice(),
      exportedId: mod.REMOTE_CAMERA_ID,
      waitForStreamIsFn: typeof rc.waitForStream === 'function',
      stopIsFn: typeof rc.stop === 'function',
      destroyIsFn: typeof rc.destroy === 'function',
    };
  });

  assert.equal(started.exportedId, '__remote__', 'REMOTE_CAMERA_ID 应为 __remote__');
  assert.ok(started.waitForStreamIsFn && started.stopIsFn && started.destroyIsFn, '模块 API 不完整');
  const pairing = started.pairing;
  assert.ok(pairing && pairing.token && TOKEN_FMT.test(pairing.token), '配对 token 应为 24-64 位随机串');
  assert.equal(started.state, 'waiting', 'startPairing 后 state 应为 waiting');
  assert.ok(started.stateLog.some((item) => item.state === 'waiting'), 'onState 应收到 waiting');
  assert.ok(pairing.url.startsWith('https://'), '配对链接应为 HTTPS');
  const parsedUrl = new URL(pairing.url);
  assert.equal(parsedUrl.protocol, 'https:', '配对链接协议');
  assert.equal(parsedUrl.port, String(serverInfo.httpsPort), '配对链接端口');
  assert.equal(parsedUrl.pathname, '/remote', '配对链接路径');
  assert.equal(parsedUrl.searchParams.get('t'), pairing.token, '配对链接应携带 token');
  assert.ok(serverInfo.hosts.includes(parsedUrl.hostname), '配对链接主机应为局域网 IP');
  assert.equal(pairing.host, parsedUrl.hostname, 'pairing.host 应与主链接一致');
  assert.deepEqual(pairing.hosts, serverInfo.hosts, 'pairing.hosts 应列出所有局域网 IP');
  assert.match(pairing.qrDataUrl, /^data:image\/png;base64,[A-Za-z0-9+/=]+$/, 'pairing.qrDataUrl 应为 PNG data URL');
  assert.equal(Buffer.from(pairing.qrDataUrl.split(',')[1], 'base64').subarray(0, 8).toString('hex'), '89504e470d0a1a0a', '二维码 data URL 解码后应为 PNG');
  assert.ok(pairing.hints && pairing.hints.cert && pairing.hints.cert.includes('证书'), 'pairing.hints 应包含证书提示');
  assert.ok(pairing.hints.firewall && pairing.hints.firewall.includes('防火墙'), 'pairing.hints 应包含防火墙提示');
  ok('startPairing 返回 {url, qrDataUrl, host, hosts, token, hints}，state=waiting', `host=${pairing.host}`);

  // 6) 打开手机页面（HTTPS + 自签名证书 + 假摄像头）
  phonePage = await browser.newPage();
  await phonePage.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  phonePage.on('pageerror', (err) => diagnostics.phonePageErrors.push(`pageerror: ${err.message}`));
  phonePage.on('console', (msg) => {
    if (msg.type() === 'error') diagnostics.phonePageErrors.push(`console: ${msg.text()}`);
  });
  const phoneNav = await phonePage.goto(pairing.url, { waitUntil: 'domcontentloaded', timeout: 20000 });
  assert.equal(phoneNav.status(), 200, '手机页 HTTPS 加载状态码');
  await phonePage.waitForFunction("document.body.dataset.state === 'connected'", { timeout: 30000, ...WAIT });
  await phonePage.waitForFunction("(() => { const v = document.getElementById('preview'); return v && v.videoWidth > 0 && v.videoHeight > 0; })()", { timeout: 15000, ...WAIT });
  await sleep(400);

  const phoneConnected = await phonePage.evaluate(() => {
    const v = document.getElementById('preview');
    const stream = window.__remotePhone.localStream;
    const tracks = stream ? stream.getVideoTracks().map((t) => ({ kind: t.kind, readyState: t.readyState, enabled: t.enabled })) : [];
    return {
      state: window.__remotePhone.state,
      facing: window.__remotePhone.facing,
      bodyState: document.body.dataset.state,
      badge: document.getElementById('statusBadge').textContent,
      status: document.getElementById('status').textContent,
      videoW: v.videoWidth,
      videoH: v.videoHeight,
      paused: v.paused,
      readyState: v.readyState,
      hasSrcObject: !!v.srcObject,
      tracks,
      facingText: document.getElementById('facingTag').textContent,
      facingVisible: !document.getElementById('facingTag').hidden,
      stopVisible: !document.getElementById('stopBtn').hidden,
      toggleVisible: !document.getElementById('toggleCamera').hidden,
      toggleDisabled: document.getElementById('toggleCamera').disabled,
      retryHidden: document.getElementById('retryBtn').hidden,
      secure: window.isSecureContext,
      wakeLockApi: 'wakeLock' in navigator,
    };
  });
  assert.equal(phoneConnected.state, 'connected', '手机页状态应为 connected');
  assert.equal(phoneConnected.bodyState, 'connected');
  assert.equal(phoneConnected.badge, '已连接');
  assert.equal(phoneConnected.tracks.length, 1, '手机端应有 1 条视频轨');
  assert.equal(phoneConnected.tracks[0].kind, 'video');
  assert.equal(phoneConnected.tracks[0].readyState, 'live');
  assert.ok(phoneConnected.videoW > 0 && phoneConnected.videoH > 0, `手机预览尺寸应 > 0（实际 ${phoneConnected.videoW}x${phoneConnected.videoH}）`);
  assert.equal(phoneConnected.paused, false, '手机预览应自动播放');
  assert.ok(phoneConnected.readyState >= 2, '手机预览应已就绪');
  assert.equal(phoneConnected.hasSrcObject, true);
  assert.equal(phoneConnected.facing, 'environment', '默认应为后置摄像头');
  assert.equal(phoneConnected.facingVisible, true);
  assert.equal(phoneConnected.stopVisible, true);
  assert.equal(phoneConnected.toggleVisible, true);
  assert.equal(phoneConnected.toggleDisabled, false);
  assert.equal(phoneConnected.retryHidden, true);
  assert.equal(phoneConnected.secure, true, '手机页应为安全上下文（HTTPS）');
  ok('手机页 HTTPS 打开、摄像头预览启动、状态显示已连接', `preview=${phoneConnected.videoW}x${phoneConnected.videoH}`);

  // 7) PC 端收到真实 MediaStream（仅视频轨道）并可播放
  const pcReceived = await pcPage.evaluate(async () => {
    const t = window.__rcTest;
    const result = await t.wait;
    if (!result.ok) {
      return { ok: false, code: result.code, message: result.message, states: t.stateLog.slice(), errors: t.errorLog.slice() };
    }
    const stream = result.stream;
    window.__rcTest.stream = stream;
    const track = stream.getVideoTracks()[0] || null;
    window.__rcTest.trackId = track ? track.id : null;
    const tracks = stream.getTracks().map((tr) => ({ kind: tr.kind, readyState: tr.readyState, enabled: tr.enabled, muted: tr.muted }));
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.setAttribute('playsinline', '');
    document.body.appendChild(video);
    video.srcObject = stream;
    await video.play();
    await new Promise((resolve) => {
      if (video.videoWidth > 0 && video.videoHeight > 0) { resolve(); return; }
      const timer = setTimeout(resolve, 6000);
      video.addEventListener('loadeddata', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
    window.__rcTest.video = video;
    return {
      ok: true,
      isMediaStream: stream instanceof MediaStream,
      isVideoOnly: stream.getTracks().length === 1 && stream.getVideoTracks().length === 1 && stream.getAudioTracks().length === 0,
      tracks,
      state: t.rc.state,
      states: t.stateLog.slice(),
      errors: t.errorLog.slice(),
      streamLog: t.streamLog.slice(),
      videoW: video.videoWidth,
      videoH: video.videoHeight,
      paused: video.paused,
      readyState: video.readyState,
      trackId: track ? track.id : null,
    };
  });
  assert.equal(pcReceived.ok, true, `PC waitForStream 应成功：${JSON.stringify(pcReceived)}`);
  assert.equal(pcReceived.isMediaStream, true, 'PC 端应收到真实 MediaStream');
  assert.equal(pcReceived.isVideoOnly, true, 'PC 端 MediaStream 应仅包含 1 条视频轨道');
  assert.equal(pcReceived.tracks[0].kind, 'video');
  assert.equal(pcReceived.tracks[0].readyState, 'live', 'PC 端视频轨道应为 live');
  assert.equal(pcReceived.state, 'connected', 'PC 端 state 应为 connected');
  assert.equal(pcReceived.streamLog.length, 1, 'onStream 应触发一次');
  assert.equal(pcReceived.streamLog[0].video, 1);
  const stateSeq = pcReceived.states.map((item) => item.state);
  assert.ok(stateSeq.includes('waiting'), `状态序列应包含 waiting：${stateSeq.join(' -> ')}`);
  assert.ok(stateSeq.includes('connecting'), `状态序列应包含 connecting：${stateSeq.join(' -> ')}`);
  assert.ok(stateSeq.includes('connected'), `状态序列应包含 connected：${stateSeq.join(' -> ')}`);
  assert.ok(stateSeq.indexOf('waiting') < stateSeq.indexOf('connecting') && stateSeq.indexOf('connecting') < stateSeq.indexOf('connected'), `状态顺序应为 waiting -> connecting -> connected：${stateSeq.join(' -> ')}`);
  assert.deepEqual(pcReceived.errors, [], '连接成功时不应有 onError');
  assert.ok(pcReceived.videoW > 0 && pcReceived.videoH > 0, `PC 端 video 应能播放出画面（实际 ${pcReceived.videoW}x${pcReceived.videoH}）`);
  assert.equal(pcReceived.paused, false, 'PC 端 video 应处于播放状态');
  assert.match(String(pcReceived.trackId || ''), /\S+/, 'PC 端视频轨应有 id');
  ok('WebRTC 将手机视频轨送达 PC：MediaStream 仅视频、可播放', `pcVideo=${pcReceived.videoW}x${pcReceived.videoH}`);

  // 7b) 轨道已到达后再次调用 waitForStream：应立即返回同一个 MediaStream
  const waitAgain = await pcPage.evaluate(async () => {
    const t = window.__rcTest;
    const stream = await t.rc.waitForStream(500);
    return { sameStream: stream === t.stream, isMediaStream: stream instanceof MediaStream, tracks: stream.getVideoTracks().length };
  });
  assert.equal(waitAgain.sameStream, true, '已连接后 waitForStream 应立即返回同一 MediaStream');
  assert.equal(waitAgain.isMediaStream, true);
  assert.equal(waitAgain.tracks, 1);
  ok('已连接后再次 waitForStream 立即返回同一 MediaStream');

  // 8) 前置 / 后置摄像头切换：预览切换且 PC 端视频轨不断流
  const pcFramesBefore = await pcPage.evaluate(() => ({ t: window.__rcTest.video.currentTime, w: window.__rcTest.video.videoWidth, id: window.__rcTest.trackId }));
  await phonePage.bringToFront();
  await phonePage.click('#toggleCamera');
  await phonePage.waitForFunction("window.__remotePhone.facing === 'user' && document.body.dataset.state === 'connected' && document.getElementById('facingTag').textContent === '前置摄像头'", { timeout: 15000, ...WAIT });
  await sleep(700);
  const phoneAfterToggle = await phonePage.evaluate(() => {
    const v = document.getElementById('preview');
    return {
      facing: window.__remotePhone.facing,
      facingText: document.getElementById('facingTag').textContent,
      toggleText: document.getElementById('toggleCamera').textContent,
      status: document.getElementById('status').textContent,
      videoW: v.videoWidth,
      videoH: v.videoHeight,
      paused: v.paused,
      tracks: window.__remotePhone.localStream ? window.__remotePhone.localStream.getVideoTracks().map((t) => ({ readyState: t.readyState, enabled: t.enabled })) : [],
    };
  });
  assert.equal(phoneAfterToggle.facing, 'user', '切换后 facing 应为前置');
  assert.equal(phoneAfterToggle.facingText, '前置摄像头');
  assert.equal(phoneAfterToggle.toggleText, '切换到后置');
  assert.ok(phoneAfterToggle.videoW > 0 && phoneAfterToggle.videoH > 0, '切换后手机预览尺寸应 > 0');
  assert.equal(phoneAfterToggle.paused, false);
  assert.equal(phoneAfterToggle.tracks.length, 1);
  assert.equal(phoneAfterToggle.tracks[0].readyState, 'live');
  assert.ok(phoneAfterToggle.status.includes('前置'), `切换后状态应提示前置：${phoneAfterToggle.status}`);
  await pcPage.bringToFront();
  await sleep(700);
  const pcAfterToggle = await pcPage.evaluate(() => {
    const v = window.__rcTest.video;
    const stream = window.__rcTest.stream;
    const track = stream.getVideoTracks()[0];
    return {
      state: window.__rcTest.rc.state,
      trackId: track ? track.id : null,
      trackState: track ? track.readyState : null,
      videoW: v.videoWidth,
      videoH: v.videoHeight,
      paused: v.paused,
      currentTime: v.currentTime,
      errors: window.__rcTest.errorLog.slice(),
    };
  });
  assert.equal(pcAfterToggle.state, 'connected', '切换摄像头后 PC 仍应 connected');
  assert.equal(pcAfterToggle.trackId, pcFramesBefore.id, '切换摄像头（replaceTrack）后 PC 端视频轨应保持不变');
  assert.equal(pcAfterToggle.trackState, 'live');
  assert.ok(pcAfterToggle.videoW > 0 && pcAfterToggle.videoH > 0, '切换后 PC 视频尺寸应 > 0');
  assert.ok(pcAfterToggle.currentTime > pcFramesBefore.t - 0.01, '切换后 PC 视频应继续播放（currentTime 前进）');
  assert.deepEqual(pcAfterToggle.errors, [], '切换摄像头不应触发 onError');
  ok('前后摄像头切换（replaceTrack，不中断 PC 视频流）');

  // 9) PC 主动停止：state idle、轨道停止、手机端收到断开
  await pcPage.evaluate(() => { window.__rcTest.rc.stop(); });
  await sleep(200);
  const pcStopped = await pcPage.evaluate(() => {
    const t = window.__rcTest;
    const track = t.stream && t.stream.getVideoTracks()[0];
    return {
      state: t.rc.state,
      pairing: t.rc.pairing,
      trackState: track ? track.readyState : null,
      states: t.stateLog.slice(),
      errors: t.errorLog.slice(),
    };
  });
  assert.equal(pcStopped.state, 'idle', 'PC stop() 后 state 应为 idle');
  assert.equal(pcStopped.pairing, null, 'stop() 后 pairing 应为 null');
  assert.equal(pcStopped.trackState, 'ended', 'stop() 后返回的视频轨应停止');
  assert.deepEqual(pcStopped.errors, [], '用户主动 stop() 不应触发 onError');
  await phonePage.waitForFunction("document.body.dataset.state === 'disconnected'", { timeout: 12000, ...WAIT });
  const phoneAfterPcStop = await phonePage.evaluate(() => {
    const v = document.getElementById('preview');
    return {
      state: window.__remotePhone.state,
      badge: document.getElementById('statusBadge').textContent,
      status: document.getElementById('status').textContent,
      detail: document.getElementById('statusDetail').textContent,
      hasSrcObject: !!v.srcObject,
      stopHidden: document.getElementById('stopBtn').hidden,
      toggleHidden: document.getElementById('toggleCamera').hidden,
      localStreamNull: window.__remotePhone.localStream === null,
      retryHidden: document.getElementById('retryBtn').hidden,
    };
  });
  assert.equal(phoneAfterPcStop.state, 'disconnected');
  assert.equal(phoneAfterPcStop.badge, '已断开');
  assert.ok(phoneAfterPcStop.status.includes('电脑端'), `手机端应提示电脑端断开：${phoneAfterPcStop.status}`);
  assert.equal(phoneAfterPcStop.hasSrcObject, false, '断开后手机预览应释放');
  assert.equal(phoneAfterPcStop.localStreamNull, true, '断开后手机摄像头轨道应停止');
  assert.equal(phoneAfterPcStop.stopHidden, true);
  assert.equal(phoneAfterPcStop.toggleHidden, true);
  assert.equal(phoneAfterPcStop.retryHidden, true, '配对已失效后不显示重试');
  ok('PC stop() 清理 WebRTC/轨道，手机端进入 disconnected');

  // 10) 第二次配对：验证 token 单次使用（第二台手机被拒），再验证手机端停止
  const second = await pcPage.evaluate(async () => {
    const t = window.__rcTest;
    t.stateLog.length = 0;
    t.errorLog.length = 0;
    t.streamLog.length = 0;
    const pairing = await t.rc.startPairing();
    const wait = t.rc.waitForStream(60000).then(
      (stream) => {
        t.stream = stream;
        t.trackId = stream.getVideoTracks()[0] ? stream.getVideoTracks()[0].id : null;
        return { ok: true, stream };
      },
      (err) => ({ ok: false, code: (err && err.code) || null, message: (err && err.message) || '' }),
    );
    window.__rcTest.wait2 = wait;
    return { pairing, state: t.rc.state };
  });
  assert.equal(second.state, 'waiting');
  const secondNav = await phonePage.goto(second.pairing.url, { waitUntil: 'domcontentloaded', timeout: 20000 });
  assert.equal(secondNav.status(), 200, '第二次手机页加载状态码');
  await phonePage.bringToFront();
  await phonePage.waitForFunction("document.body.dataset.state === 'connected'", { timeout: 30000, ...WAIT });
  await sleep(300);
  const secondWait = await pcPage.evaluate(async () => {
    const t = window.__rcTest;
    const result = await t.wait2;
    return { ok: result.ok, code: result.code || null, message: result.message || '', state: t.rc.state, errors: t.errorLog.slice() };
  });
  assert.equal(secondWait.ok, true, `第二次配对 waitForStream 应成功：${JSON.stringify(secondWait)}`);
  assert.equal(secondWait.state, 'connected');

  // 第二台“手机”用同一个 token 连接：应被拒绝（pairing_used），且不影响已建立的连接
  const reuse = await wsProbe(`${BASE.replace(/^http/, 'ws')}/remote-ws?role=phone&t=${encodeURIComponent(second.pairing.token)}`);
  const reuseErr = reuse.messages.find((m) => m.type === 'error');
  assert.ok(reuseErr, `重复使用 token 应收到 error 帧：${JSON.stringify(reuse)}`);
  assert.equal(reuseErr.code, 'pairing_used', '重复使用 token 应返回 pairing_used');
  assert.equal(reuse.closed && reuse.closed.code, 4005, '重复使用 token 应以 4005 关闭');
  await sleep(300);
  const stillConnected = await phonePage.evaluate(() => ({ state: window.__remotePhone.state, body: document.body.dataset.state }));
  assert.equal(stillConnected.state, 'connected', '重复 token 请求不应影响已连接的手机');
  ok('token 单次使用：重复连接返回 pairing_used，已连接会话不受影响');

  // 手机端主动停止 -> PC 进入 disconnected 并触发 onError(phone_disconnected)
  await phonePage.bringToFront();
  await phonePage.click('#stopBtn', { timeout: 10000 });
  await phonePage.waitForFunction("document.body.dataset.state === 'disconnected'", { timeout: 8000, ...WAIT });
  const phoneStopped = await phonePage.evaluate(() => ({
    state: window.__remotePhone.state,
    status: document.getElementById('status').textContent,
    badge: document.getElementById('statusBadge').textContent,
    localStreamNull: window.__remotePhone.localStream === null,
    stopHidden: document.getElementById('stopBtn').hidden,
  }));
  assert.equal(phoneStopped.state, 'disconnected');
  assert.equal(phoneStopped.badge, '已停止');
  assert.ok(phoneStopped.status.includes('已停止'), `手机端停止提示：${phoneStopped.status}`);
  assert.equal(phoneStopped.stopHidden, true);
  await sleep(600);
  const pcAfterPhoneStop = await pcPage.evaluate(() => {
    const t = window.__rcTest;
    const track = t.stream && t.stream.getVideoTracks()[0];
    return {
      state: t.rc.state,
      pairing: t.rc.pairing,
      trackState: track ? track.readyState : null,
      errors: t.errorLog.slice(),
      states: t.stateLog.slice(),
    };
  });
  assert.equal(pcAfterPhoneStop.state, 'disconnected', '手机停止后 PC state 应为 disconnected');
  assert.equal(pcAfterPhoneStop.pairing, null);
  assert.ok(pcAfterPhoneStop.errors.some((item) => item.code === 'phone_disconnected'), `PC 应收到 phone_disconnected：${JSON.stringify(pcAfterPhoneStop.errors)}`);
  assert.equal(pcAfterPhoneStop.trackState, 'ended', '手机停止后 PC 轨道应变 ended');
  await pcPage.evaluate(() => { window.__rcTest.rc.stop(); });
  const afterDisconnectStop = await pcPage.evaluate(() => ({ state: window.__rcTest.rc.state, errors: window.__rcTest.errorLog.length }));
  assert.equal(afterDisconnectStop.state, 'idle', 'disconnected 后调用 stop() 应回到 idle');
  ok('手机端主动停止：PC 进入 disconnected 并收到 phone_disconnected，stop() 回到 idle');

  // 11) 等待超时：waitForStream(timeoutMs) 拒绝、state=error、onError(timeout)、房间被清理
  const timeoutResult = await pcPage.evaluate(async () => {
    const t = window.__rcTest;
    t.stateLog.length = 0;
    t.errorLog.length = 0;
    const pairing = await t.rc.startPairing();
    const result = await t.rc.waitForStream(600).then(
      () => ({ ok: true }),
      (err) => ({ ok: false, code: (err && err.code) || null, message: (err && err.message) || '' }),
    );
    return {
      pairing,
      result,
      state: t.rc.state,
      pairingGetter: t.rc.pairing,
      states: t.stateLog.slice(),
      errors: t.errorLog.slice(),
    };
  });
  assert.equal(timeoutResult.result.ok, false, 'waitForStream 超时应拒绝');
  assert.equal(timeoutResult.result.code, 'timeout', '超时错误码应为 timeout');
  assert.equal(timeoutResult.state, 'error', '超时后 state 应为 error');
  assert.equal(timeoutResult.pairingGetter, null, '超时后 pairing 应为 null');
  assert.ok(timeoutResult.errors.some((item) => item.code === 'timeout'), `超时后 onError 应收到 timeout：${JSON.stringify(timeoutResult.errors)}`);
  assert.ok(timeoutResult.states.some((item) => item.state === 'waiting') && timeoutResult.states.some((item) => item.state === 'error'));
  await sleep(250); // 等 PC 端 WS 关闭在服务端完成房间清理
  const timeoutTokenProbe = await wsProbe(`${BASE.replace(/^http/, 'ws')}/remote-ws?role=phone&t=${encodeURIComponent(timeoutResult.pairing.token)}`);
  const timeoutTokenErr = timeoutTokenProbe.messages.find((m) => m.type === 'error');
  assert.ok(timeoutTokenErr, '超时清理后旧 token 应被拒绝');
  assert.ok(['pairing_invalid', 'pairing_expired'].includes(timeoutTokenErr.code), `旧 token 错误码：${timeoutTokenErr.code}`);
  await pcPage.evaluate(() => { window.__rcTest.rc.stop(); });
  assert.equal(await pcPage.evaluate(() => window.__rcTest.rc.state), 'idle');
  ok('waitForStream 超时：拒绝 timeout、state=error、onError、令牌清理', `tokenCode=${timeoutTokenErr.code}`);

  // 12) 等待中用户取消：waitForStream 以 cancelled 拒绝、不触发 onError、state=idle
  const cancelResult = await pcPage.evaluate(async () => {
    const t = window.__rcTest;
    t.stateLog.length = 0;
    t.errorLog.length = 0;
    const pairing = await t.rc.startPairing();
    const wait = t.rc.waitForStream(60000).then(
      () => ({ ok: true }),
      (err) => ({ ok: false, code: (err && err.code) || null, message: (err && err.message) || '' }),
    );
    const stateBeforeStop = t.rc.state;
    t.rc.stop();
    const result = await wait;
    return {
      pairing,
      stateBeforeStop,
      result,
      state: t.rc.state,
      pairingGetter: t.rc.pairing,
      errors: t.errorLog.slice(),
      states: t.stateLog.slice(),
    };
  });
  assert.equal(cancelResult.stateBeforeStop, 'waiting');
  assert.equal(cancelResult.result.ok, false, 'stop() 后等待中的 waitForStream 应拒绝');
  assert.equal(cancelResult.result.code, 'cancelled', '取消错误码应为 cancelled');
  assert.equal(cancelResult.state, 'idle');
  assert.equal(cancelResult.pairingGetter, null);
  assert.deepEqual(cancelResult.errors, [], '用户取消不应触发 onError');
  await sleep(250); // 等 PC 端 WS 关闭在服务端完成房间清理
  const cancelTokenProbe = await wsProbe(`${BASE.replace(/^http/, 'ws')}/remote-ws?role=phone&t=${encodeURIComponent(cancelResult.pairing.token)}`);
  const cancelTokenErr = cancelTokenProbe.messages.find((m) => m.type === 'error');
  assert.ok(cancelTokenErr, '取消后旧 token 应被拒绝');
  assert.ok(['pairing_invalid', 'pairing_expired'].includes(cancelTokenErr.code));
  ok('等待中 stop()：waitForStream 拒绝 cancelled、不触发 onError、旧 token 失效');

  // 13) 非法 token / 非法 role / 未知房间 / wss 路径：优雅失败，不崩溃服务
  const wsBase = BASE.replace(/^http/, 'ws');
  const badUnknown = await wsProbe(`${wsBase}/remote-ws?role=pc&t=${'A'.repeat(32)}`);
  const badUnknownErr = badUnknown.messages.find((m) => m.type === 'error');
  assert.ok(badUnknownErr, '未知 token 应收到 error 帧');
  assert.equal(badUnknownErr.code, 'pairing_invalid');
  assert.equal(badUnknown.closed && badUnknown.closed.code, 4003);
  const badRole = await wsProbe(`${wsBase}/remote-ws?role=attacker&t=${'B'.repeat(32)}`);
  const badRoleErr = badRole.messages.find((m) => m.type === 'error');
  assert.ok(badRoleErr, '非法 role 应收到 error 帧');
  assert.equal(badRoleErr.code, 'bad_request');
  assert.equal(badRole.closed && badRole.closed.code, 4001);
  const badShort = await wsProbe(`${wsBase}/remote-ws?role=pc&t=short`);
  const badShortErr = badShort.messages.find((m) => m.type === 'error');
  assert.ok(badShortErr, '过短 token 应收到 error 帧');
  assert.equal(badShortErr.code, 'pairing_invalid');
  const wssProbe = await wsProbe(`wss://${serverInfo.primaryHost}:${serverInfo.httpsPort}/remote-ws?role=phone&t=${'C'.repeat(32)}`, { rejectUnauthorized: false });
  const wssErr = wssProbe.messages.find((m) => m.type === 'error');
  assert.ok(wssErr, 'HTTPS 信令也应优雅拒绝未知 token');
  assert.equal(wssErr.code, 'pairing_invalid');
  assert.equal(wssProbe.closed && wssProbe.closed.code, 4003);
  // 服务仍然存活，静态与远程接口正常
  assert.equal((await fetch(`${BASE}/`, { cache: 'no-store' })).status, 200);
  assert.equal((await fetchJson(`${BASE}/remote-info`)).data.available, true);
  ok('未知 token / 非法 role / 过短 token / wss 未知 token 均优雅失败，服务未崩溃');

  // 14) 手机页缺少 token 时显示明确错误；不触发摄像头/WS
  await phonePage.goto(phoneBase, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await phonePage.waitForFunction("document.body.dataset.state === 'error'", { timeout: 8000, ...WAIT });
  const noToken = await phonePage.evaluate(() => ({
    state: window.__remotePhone.state,
    badge: document.getElementById('statusBadge').textContent,
    status: document.getElementById('status').textContent,
    detail: document.getElementById('statusDetail').textContent,
    retryHidden: document.getElementById('retryBtn').hidden,
    stopHidden: document.getElementById('stopBtn').hidden,
  }));
  assert.equal(noToken.state, 'error');
  assert.equal(noToken.badge, '缺少参数');
  assert.ok(noToken.status.includes('缺少配对参数'), `缺少 token 应提示：${noToken.status}`);
  assert.ok(noToken.detail.includes('二维码'), '缺少 token 应引导重新扫码');
  assert.equal(noToken.retryHidden, true);
  assert.equal(noToken.stopHidden, true);
  ok('手机页缺少配对参数时显示明确错误');

  // 15) destroy() 语义
  const destroyResult = await pcPage.evaluate(async () => {
    const t = window.__rcTest;
    const rc2 = t.mod.createRemoteCamera({});
    const pairing = await rc2.startPairing();
    const wait = rc2.waitForStream(60000).then(() => null, (err) => err && err.code);
    rc2.destroy();
    const waitCode = await wait;
    let secondStartCode = null;
    try { await rc2.startPairing(); } catch (err) { secondStartCode = err && err.code; }
    let waitAfterCode = null;
    try { await rc2.waitForStream(100); } catch (err) { waitAfterCode = err && err.code; }
    rc2.stop();
    return { pairingToken: pairing.token, state: rc2.state, waitCode, secondStartCode, waitAfterCode };
  });
  assert.equal(destroyResult.state, 'closed', 'destroy() 后 state 应为 closed');
  assert.equal(destroyResult.waitCode, 'cancelled', 'destroy() 使等待中的 waitForStream 以 cancelled 拒绝');
  assert.equal(destroyResult.secondStartCode, 'destroyed', 'destroy() 后 startPairing 应抛 destroyed');
  assert.equal(destroyResult.waitAfterCode, 'destroyed', 'destroy() 后 waitForStream 应抛 destroyed');
  ok('destroy()：state=closed，等待者取消，后续调用抛出 destroyed');

  // 16) 降级：HTTPS 端口被占用时 HTTP 主服务仍可用，/remote-info available:false + reason，/remote-pair 503
  {
    const conflictPort = '4183';
    const conflictLog = [];
    const conflictChild = spawn(process.execPath, ['server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, PORT: conflictPort, REMOTE_CAMERA_PORT: String(serverInfo.httpsPort) },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    conflictChild.stdout.on('data', (chunk) => conflictLog.push(chunk.toString()));
    conflictChild.stderr.on('data', (chunk) => conflictLog.push(chunk.toString()));
    try {
      let degradedInfo = null;
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        await sleep(300);
        try {
          const res = await fetchJson(`http://127.0.0.1:${conflictPort}/remote-info`, 1500);
          if (res.status === 200 && res.data) { degradedInfo = res.data; break; }
        } catch {}
      }
      assert.ok(degradedInfo, `降级服务应能启动（日志：${conflictLog.join('')}）`);
      assert.equal(degradedInfo.available, false, 'HTTPS 端口冲突时 /remote-info.available 应为 false');
      assert.ok(typeof degradedInfo.reason === 'string' && degradedInfo.reason.includes('HTTPS'), `降级原因应清晰可读：${degradedInfo.reason}`);
      const degradedRoot = await fetch(`http://127.0.0.1:${conflictPort}/`, { cache: 'no-store' });
      assert.equal(degradedRoot.status, 200, '降级时现有 HTTP 应用仍应可用');
      const degradedPair = await fetch(`http://127.0.0.1:${conflictPort}/remote-pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(4000),
      });
      const degradedPairData = await degradedPair.json();
      assert.equal(degradedPair.status, 503, '降级时 /remote-pair 应返回 503');
      assert.equal(degradedPairData.error, 'remote_unavailable');
      assert.ok(String(degradedPairData.message || '').length > 0, '降级时应返回可展示的错误说明');
      assert.equal((await fetchJson(`http://127.0.0.1:${conflictPort}/remote-info`)).data.available, false, '降级后服务仍存活');
      ok('HTTPS 端口冲突时优雅降级：HTTP 应用可用、available:false + reason、/remote-pair 503');
    } finally {
      try { conflictChild.kill(); } catch {}
      await sleep(300);
    }
  }

  // 17) 页面无未捕获异常 / 控制台错误
  assert.deepEqual(diagnostics.pcPageErrors, [], `PC 页面错误：${JSON.stringify(diagnostics.pcPageErrors)}`);
  assert.deepEqual(diagnostics.phonePageErrors, [], `手机页面错误：${JSON.stringify(diagnostics.phonePageErrors)}`);
  ok('PC / 手机页面无未捕获异常与控制台错误');
}

try {
  await main();
} catch (err) {
  console.error('\n[remote-camera test] 失败：', err && err.stack ? err.stack : err);
  console.error('\n[remote-camera test] 诊断信息：');
  console.error(JSON.stringify({
    checks: diagnostics.checks,
    pcPageErrors: diagnostics.pcPageErrors,
    phonePageErrors: diagnostics.phonePageErrors,
    spawnedServer: diagnostics.spawnedServer,
    serverLogTail: diagnostics.serverLog.split(/\r?\n/).slice(-25).join('\n'),
  }, null, 2));
  try {
    if (phonePage && !phonePage.isClosed()) {
      const state = await phonePage.evaluate(() => ({
        bodyState: document.body && document.body.dataset.state,
        status: document.getElementById('status') && document.getElementById('status').textContent,
        detail: document.getElementById('statusDetail') && document.getElementById('statusDetail').textContent,
        badge: document.getElementById('statusBadge') && document.getElementById('statusBadge').textContent,
        debug: window.__remotePhone ? {
          state: window.__remotePhone.state,
          facing: window.__remotePhone.facing,
          pcState: window.__remotePhone.pc && window.__remotePhone.pc.connectionState,
          pcIce: window.__remotePhone.pc && window.__remotePhone.pc.iceConnectionState,
          wsState: window.__remotePhone.ws && window.__remotePhone.ws.readyState,
          hasStream: !!window.__remotePhone.localStream,
        } : null,
      }));
      console.error('手机页状态：', JSON.stringify(state));
    }
    if (pcPage && !pcPage.isClosed()) {
      const pc = await pcPage.evaluate(() => (window.__rcTest ? {
        state: window.__rcTest.rc.state,
        states: window.__rcTest.stateLog,
        errors: window.__rcTest.errorLog,
        streamLog: window.__rcTest.streamLog,
      } : null));
      console.error('PC 状态：', JSON.stringify(pc));
    }
  } catch {}
  process.exitCode = 1;
} finally {
  if (watchdog) clearTimeout(watchdog);
  try { if (browser) await browser.close(); } catch {}
  // 若本测试自行启动了服务，则关闭它（复用外部服务时不动）
  if (diagnostics.spawnedServer) {
    try { if (spawnedChild && spawnedChild.exitCode === null) spawnedChild.kill(); } catch {}
  }
  const passed = diagnostics.checks.length > 0 && process.exitCode !== 1;
  console.log(JSON.stringify({ ok: passed, checks: diagnostics.checks.length, pageErrors: { pc: diagnostics.pcPageErrors.length, phone: diagnostics.phonePageErrors.length }, spawnedServer: diagnostics.spawnedServer }, null, 1));
}
