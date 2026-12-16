import assert from 'node:assert/strict';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const Y4M = path.resolve('test/assets/hand2.y4m');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// UI 端到端：选择「手机无线摄像头（局域网）」→ 二维码弹窗 → 手机页 WebRTC → 开始捕捉。
// 使用假摄像头 + 忽略自签名证书；画面通过真实本机 HTTPS 4174 + WebRTC 回传。
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader',
    '--ignore-certificate-errors','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${Y4M}`],
  defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push('PC:' + e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push('PC:' + m.text()); });

await page.goto(BASE + '/?bridge=0', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await sleep(300);

// 相机下拉应包含远程摄像头选项
const options = await page.evaluate(() => Array.from(document.querySelectorAll('#cameraSelect option')).map(o => [o.value, o.textContent]));
assert.ok(options.some(([v, t]) => v === '__remote__' && t.includes('手机无线摄像头（局域网）')), '相机下拉应包含「手机无线摄像头（局域网）」');

// 选择远程：打开配对弹窗、二维码与链接
await page.select('#cameraSelect', '__remote__');
await page.waitForFunction('window.__demo.remote.modalOpen === true', { timeout: 10000 });
await page.waitForFunction('window.__demo.remote.pairing && window.__demo.remote.pairing.hasQr', { timeout: 15000 });
const pairing = await page.evaluate(() => window.__demo.remote.pairing);
assert.equal(pairing.url.startsWith('https://'), true, '手机配对地址应为 HTTPS');
assert.ok(pairing.url.includes('/remote?t='), '手机配对地址应带一次性 token');
assert.ok(pairing.httpsPort === 4174 || pairing.httpsPort > 0);
const modal = await page.evaluate(() => ({
  hidden: document.getElementById('remoteModal').classList.contains('hidden'),
  status: document.getElementById('remoteStatus').textContent,
  qr: (document.getElementById('remoteQr').getAttribute('src') || '').startsWith('data:image/png;base64,'),
  url: document.getElementById('remoteUrl').value,
  hint: document.getElementById('remoteHint').textContent,
  refresh: document.getElementById('cameraRefresh').textContent,
  title: document.getElementById('remoteTitle').textContent,
  chip: document.getElementById('cameraChipText')?.textContent,
}));
assert.equal(modal.hidden, false);
assert.equal(modal.qr, true, '应显示二维码图片');
assert.equal(modal.url, pairing.url);
assert.match(modal.status, /等待手机扫码/);
assert.match(modal.title, /手机无线摄像头（局域网）/);
assert.equal(modal.refresh, '显示配对二维码');
assert.equal(modal.chip, '手机无线摄像头（等待配对）');
assert.ok(modal.hint.includes('自签名证书') || modal.hint.includes('证书'), '等待状态应提示自签名证书');
await page.screenshot({ path: 'test/shots/109-remote-pairing.png' });

// 多网卡：二维码下方显示地址切换；换地址时链接与二维码一起更新（单网卡时隐藏）
const hostState = await page.evaluate(() => ({
  hosts: window.__demo.remote.pairing.hosts,
  rowHidden: document.getElementById('remoteHostRow').classList.contains('hidden'),
  options: Array.from(document.querySelectorAll('#remoteHostSelect option')).map((o) => o.value),
}));
assert.equal(hostState.rowHidden, hostState.hosts.length <= 1, '只有多网卡时才显示地址切换');
if (hostState.hosts.length > 1) {
  const alt = hostState.hosts[hostState.hosts.length - 1];
  await page.select('#remoteHostSelect', alt);
  await page.waitForFunction((h) => window.__demo.remote.pairing.selectedHost === h && window.__demo.remote.pairing.otherQrReady.includes(h), { timeout: 8000 }, alt);
  const switched = await page.evaluate((h) => ({
    input: document.getElementById('remoteUrl').value,
    selectedUrl: window.__demo.remote.pairing.selectedUrl,
    qr: (document.getElementById('remoteQr').getAttribute('src') || '').startsWith('data:image/png;base64,'),
    urlHasHost: document.getElementById('remoteUrl').value.includes('//' + h + ':'),
  }), alt);
  assert.equal(switched.input, switched.selectedUrl, '切换网卡后输入框应显示对应地址');
  assert.equal(switched.urlHasHost, true, '切换后地址应包含所选网卡 IP');
  assert.equal(switched.qr, true, '切换网卡后应重新生成对应二维码');
  // 换回推荐地址，后续手机仍用主地址连接
  await page.select('#remoteHostSelect', hostState.hosts[0]);
  await page.waitForFunction((h) => window.__demo.remote.pairing.selectedHost === h, { timeout: 5000 }, hostState.hosts[0]);
}

// 手机页（HTTPS + 假摄像头）→ WebRTC → PC 进入 connected
const phone = await browser.newPage();
const phoneErrors = [];
phone.on('pageerror', e => phoneErrors.push('PHONE:' + e.message));
phone.on('console', m => { if (m.type() === 'error') phoneErrors.push('PHONE:' + m.text()); });
await phone.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await phone.goto(pairing.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForFunction('window.__demo.remote.state === "connected"', { timeout: 45000, polling: 250 });
assert.equal(await page.evaluate(() => window.__demo.remote.state), 'connected');
await page.waitForFunction('!window.__demo.remote.modalOpen', { timeout: 5000, polling: 250 });
const phoneInfo = await phone.evaluate(() => ({
  title: document.title,
  url: location.href,
  status: document.querySelector('#status')?.textContent || '',
  video: (() => { const v = document.querySelector('video'); return v ? { w: v.videoWidth, h: v.videoHeight } : null; })(),
}));
assert.match(phoneInfo.title, /MOS 手机无线摄像头/);
assert.ok(phoneInfo.video && phoneInfo.video.w > 0, '手机端应显示摄像头预览');

// 开始手势捕捉：远程流进入现有 pipeline，启动轨道泵 / Worker
await page.evaluate(() => document.getElementById('startCamera').click());
await page.waitForFunction('window.__demo.state.camera === true && window.__demo.state.tracking === true', { timeout: 20000, polling: 250 });
await page.waitForFunction('document.getElementById("cam").videoWidth > 0', { timeout: 10000, polling: 250 });
await page.waitForFunction('window.__demo.worker.ready === true', { timeout: 60000, polling: 250 });
await sleep(1200);
const capture = await page.evaluate(() => ({
  mode: window.__demo.state.mode,
  camera: window.__demo.state.camera,
  tracking: window.__demo.state.tracking,
  video: { w: document.getElementById('cam').videoWidth, h: document.getElementById('cam').videoHeight, live: !!document.getElementById('cam').srcObject },
  remote: window.__demo.remote,
  worker: window.__demo.worker.ready,
  onboardHidden: document.getElementById('onboard').classList.contains('hidden'),
  chip: document.getElementById('cameraChipText')?.textContent,
  status: document.getElementById('cameraStatus')?.textContent,
  detect: window.__demo.detect.resultCount,
}));
assert.equal(capture.mode, 'hand');
assert.equal(capture.tracking, true);
assert.equal(capture.video.live, true);
assert.ok(capture.video.w > 0, 'PC 视频应有来自手机的分辨率');
assert.equal(capture.worker, true);
assert.equal(capture.onboardHidden, true);
assert.equal(capture.chip, '手机无线摄像头（局域网）');
assert.ok(capture.remote.state === 'connected');
await page.screenshot({ path: 'test/shots/110-remote-capture.png' });

// 手机断开：停止捕捉、保留错误弹窗，可取消并回到默认摄像头
await phone.close();
await page.waitForFunction('window.__demo.remote.modalOpen === true && window.__demo.remote.state === "error"', { timeout: 15000, polling: 250 });
const disconnected = await page.evaluate(() => ({
  camera: window.__demo.state.camera,
  tracking: window.__demo.state.tracking,
  state: window.__demo.remote.state,
  error: window.__demo.remote.error,
  modalOpen: window.__demo.remote.modalOpen,
  status: document.getElementById('remoteStatus')?.textContent,
  hint: document.getElementById('remoteHint')?.textContent,
}));
assert.equal(disconnected.camera, false, '手机断开后应停止捕捉');
assert.equal(disconnected.tracking, false);
assert.equal(disconnected.state, 'error');
assert.ok(disconnected.error.includes('手机') || disconnected.error.includes('连接'), '应给出明确错误');
assert.match(disconnected.status, /手机|连接|配对/);
await page.evaluate(() => document.getElementById('remoteCancel').click());
await page.waitForFunction('window.__demo.remote.modalOpen === false', { timeout: 5000, polling: 250 });
const cancelled = await page.evaluate(() => ({
  cameraId: window.__demo.state.cameraId,
  modalHidden: document.getElementById('remoteModal').classList.contains('hidden'),
  select: document.getElementById('cameraSelect').value,
  chip: document.getElementById('cameraChipText')?.textContent,
}));
assert.equal(cancelled.cameraId, '');
assert.equal(cancelled.modalHidden, true);
assert.equal(cancelled.select, '');
assert.ok(!cancelled.chip.includes('手机无线摄像头'), '取消后应恢复默认摄像头标签');

console.log(JSON.stringify({
  pairing: { host: pairing.host, httpsPort: pairing.httpsPort, urlHasToken: pairing.url.includes('/remote?t=') },
  modal: { qr: modal.qr, status: modal.status, refresh: modal.refresh },
  phone: phoneInfo,
  capture: { mode: capture.mode, video: capture.video, worker: capture.worker, detect: capture.detect, chip: capture.chip },
  disconnected: { state: disconnected.state, error: disconnected.error, camera: disconnected.camera },
  cancelled,
  phoneErrors,
  errors,
}, null, 1));
await browser.close();
assert.deepEqual(phoneErrors, []);
assert.deepEqual(errors, []);
