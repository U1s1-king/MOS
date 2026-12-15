// 跨程序捕捉启动器：用独立 Chrome 配置启动应用窗口，并关闭后台/遮挡节流
// 用法：node scripts/launch-global.mjs [模式] [页面]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.PORT || 4173;
const mode = process.argv[2] || 'fusion';
const page = process.argv[3] || '0';
const URL = `http://127.0.0.1:${PORT}/?autostart=1&mode=${mode}&page=${page}&global=1`;

function reachable(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => { res.resume(); resolve(true); });
    req.on('error', () => resolve(false));
    req.setTimeout(1200, () => { req.destroy(); resolve(false); });
  });
}

function tcpReachable(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(300, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

if (!(await reachable(`http://127.0.0.1:${PORT}/`))) {
  const server = spawn(process.execPath, [path.join(root, 'server.mjs')], {
    cwd: root,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  server.unref();
  console.log(`[global] 已启动本地服务 http://127.0.0.1:${PORT}/`);
  await new Promise((r) => setTimeout(r, 800));
}

if (!(await tcpReachable(8765))) {
  const bridge = spawn(process.execPath, [path.join(root, 'bridge', 'server.mjs')], {
    cwd: root,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  bridge.unref();
  console.log('[global] 已自动启动本地桥 ws://127.0.0.1:8765');
  await new Promise((r) => setTimeout(r, 400));
}

const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const chrome = candidates.find((p) => fs.existsSync(p));
if (!chrome) {
  console.error('[global] 没找到 Chrome / Edge，请设置环境变量 CHROME_PATH 后重试');
  process.exit(1);
}

const profile = path.join(root, '.chrome-mocap-profile');
const args = [
  `--app=${URL}`,
  `--user-data-dir=${profile}`,
  '--window-size=1400,840',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  '--disable-features=CalculateNativeWinOcclusion',
  '--autoplay-policy=no-user-gesture-required',
  '--no-first-run',
  '--no-default-browser-check',
];
const child = spawn(chrome, args, { stdio: 'ignore', detached: false });
child.on('error', (err) => console.error('[global] 启动失败：', err.message));
console.log('[global] 已用防节流参数启动应用窗口：', URL);
console.log('[global] 本地桥默认已开启；在页面右侧确认“全局按键桥”状态即可跨程序发送方向键 / Ctrl+Tab / Alt+Tab');
console.log('[global] 用目标程序（PPT 等）盖住这个窗口即可继续检测，但不要最小化它；最小化会暂停摄像头检测');
console.log('[global] 关闭这个 Chrome 窗口即可结束');
