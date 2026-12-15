import assert from 'node:assert/strict';
const BASE = 'http://127.0.0.1:4173';

// wasm / 模型 / vendor：长缓存，避免每次冷启动重新下载几十 MB
for (const path of [
  '/vendor/tasks-vision/wasm/vision_wasm_internal.js',
  '/vendor/tasks-vision/wasm/vision_wasm_internal.wasm',
  '/models/gesture_recognizer.task',
  '/models/face_landmarker.task',
]) {
  const res = await fetch(BASE + path, { method: 'HEAD' });
  assert.equal(res.status, 200, path);
  assert.match(res.headers.get('cache-control') || '', /immutable/, path + ' cache-control');
  assert.ok(res.headers.get('etag'), path + ' etag');
}

// 应用源码：可缓存但需重新校验，ETag 命中返回 304
const first = await fetch(BASE + '/src/main.js', { cache: 'no-store' });
assert.equal(first.status, 200);
assert.equal(first.headers.get('cache-control'), 'no-cache');
const etag = first.headers.get('etag');
assert.ok(etag);
const again = await fetch(BASE + '/src/main.js', { headers: { 'If-None-Match': etag } });
assert.equal(again.status, 304);

const html = await fetch(BASE + '/', { cache: 'no-store' });
assert.equal(html.status, 200);
assert.equal(html.headers.get('cache-control'), 'no-cache');

console.log(JSON.stringify({ ok: true, etag }, null, 1));
