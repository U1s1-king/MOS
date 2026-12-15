// MOS 静态服务：正确的 MIME + 缓存策略 + 自动拉起本地桥
import http from 'node:http';
import net from 'node:net';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1';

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

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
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
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
  }
});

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

server.listen(port, host, () => {
  console.log(`\n  MOS · Motion Studio  →  http://${host}:${port}/\n`);
console.log(`  手势模式：http://${host}:${port}/?autostart=1&mode=hand`);
console.log(`  融合模式：http://${host}:${port}/?autostart=1&mode=fusion`);
console.log('  跨程序（PPT / 标签 / 软件 / 系统鼠标）：npm run global，或双击 start-global.bat');
console.log('  后台运行：桌面窗口可最小化或被其他程序覆盖，手保持在摄像头画面内即可继续控制前台\n');
  ensureBridge();
});
