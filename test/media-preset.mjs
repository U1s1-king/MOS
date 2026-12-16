import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

// 影音预设：标准手势 → 媒体 / 音量系统动作（经本地桥白名单，bridgeDry 只校验并 ack）
// 每个手势稳定约 0.2 秒触发一次；按住不连发，手移开 / 换手势后可再次触发。

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.MOS_BASE || 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1400, height: 900 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });

await page.goto(BASE + '/?autostart=1&preset=media&bridge=1&bridgeDry=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 15000 });
await sleep(400);

const initial = await page.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  active: document.querySelector('#gesturePresets button.active')?.dataset.preset,
  order: Array.from(document.querySelectorAll('#gesturePresets button')).map((b) => b.dataset.preset),
  legend: document.getElementById('gestureLegend').textContent,
  tiles: Array.from(document.querySelectorAll('#gestureLegend .media-tile')).map((t) => ({
    hand: t.querySelector('.media-hand')?.textContent || '',
    action: t.querySelector('.media-action')?.textContent || '',
    icon: !!t.querySelector('.media-action svg'),
    handIcon: !!t.querySelector('.media-hand-icon svg'),
    tip: t.getAttribute('title') || '',
  })),
  legendTitle: document.getElementById('gestureLegend').getAttribute('title') || '',
  page: window.__demo.page,
  headSwipe: window.__demo.state.headSwipe,
}));
assert.equal(initial.preset, 'media');
assert.equal(initial.active, 'media');
assert.equal(initial.order.length, 8);
assert.match(initial.legend, /播放|暂停/);
assert.match(initial.legend, /音量/);
// 影音说明必须是直观的“手势 → 动作”对照卡，不把 PowerShell / 毫秒数等技术细节堆给用户
assert.equal(initial.tiles.length, 7, '影音对照应有 7 个手势 → 动作卡片');
assert.deepEqual(initial.tiles.map((t) => t.hand), ['握拳', '剪刀手', '食指向上', '张开手掌', '竖大拇指', '倒大拇指', '拇指+食指+小指（我爱你）']);
assert.deepEqual(initial.tiles.map((t) => t.action), ['播放 / 暂停', '下一首', '上一首', '静音', '音量 +', '音量 −', '停止']);
assert.ok(initial.tiles.every((t) => t.icon), '每个动作应带媒体图标');
assert.ok(initial.tiles.every((t) => t.handIcon), '每个手势应带手势小图');
assert.ok(initial.tiles[6].tip.includes('拇指') && initial.tiles[6].tip.includes('食指') && initial.tiles[6].tip.includes('小指'), '“我爱你”手势应说明是哪三根手指');
assert.ok(initial.tiles[6].tip.includes('ILoveYou') || initial.tiles[6].tip.includes('MediaPipe'), '悬停提示应解释 ILoveYou 来源');
assert.ok(initial.legend.includes('拇指+食指+小指'), '对照卡应直接写出“拇指+食指+小指”，不只用“我爱你手势”这个名字');
assert.equal(/PowerShell|常驻媒体助手|0\.11 秒|不执行任意脚本/.test(initial.legend), false, '侧栏不应出现技术术语 / 毫秒数');
assert.ok(initial.legendTitle.includes('本地桥'), '技术细节放在 title 提示里');
assert.equal(initial.page, 0);

// 版式：每行手势图左对齐、不压文字；箭头在行内；动作右对齐（防止“倒大拇指”旋转把图标甩到下一行）
const geo = await page.evaluate(() => Array.from(document.querySelectorAll('#gestureLegend .media-tile')).map((t) => {
  const tr = t.getBoundingClientRect();
  const ir = t.querySelector('.media-hand-icon').getBoundingClientRect();
  const hr = t.querySelector('.media-hand').getBoundingClientRect();
  const ar = t.querySelector('.media-arrow').getBoundingClientRect();
  const ac = t.querySelector('.media-action').getBoundingClientRect();
  return {
    hand: t.querySelector('.media-hand').textContent,
    iconX: Math.round(ir.x - tr.x), iconRight: Math.round(ir.right), labelX: Math.round(hr.x),
    iconY: Math.round(ir.y - tr.y), arrowInside: ar.x > tr.x && ar.right < tr.right,
    actionRight: Math.round(tr.right - ac.right),
  };
}));
assert.ok(geo.every((g) => g.iconX === geo[0].iconX), `每行手势图应左对齐：${JSON.stringify(geo)}`);
assert.ok(geo.every((g) => g.iconRight <= g.labelX + 1), `手势图不应压到文字：${JSON.stringify(geo)}`);
assert.ok(geo.every((g) => g.iconY >= 0 && g.iconY <= 8), `手势图应在行内垂直居中：${JSON.stringify(geo)}`);
assert.ok(geo.every((g) => g.arrowInside), `箭头应在行内：${JSON.stringify(geo)}`);
assert.ok(geo.every((g) => Math.abs(g.actionRight - geo[0].actionRight) <= 2), `动作应右对齐：${JSON.stringify(geo)}`);

// 切到其它预设：对照卡隐藏，恢复一句话说明；切回影音再出现
await page.evaluate(() => window.__demo.setGesturePreset('pointer'));
await sleep(130);
const pointerLegend = await page.evaluate(() => ({
  tiles: document.querySelectorAll('#gestureLegend .media-tile').length,
  text: document.getElementById('gestureLegend').textContent,
}));
assert.equal(pointerLegend.tiles, 0);
assert.match(pointerLegend.text, /双手|悬停/);
await page.evaluate(() => window.__demo.setGesturePreset('media'));
await sleep(160);
assert.equal(await page.evaluate(() => document.querySelectorAll('#gestureLegend .media-tile').length), 7);

await page.evaluate(() => {
  window.__demo.state.mode = 'hand';
  window.__setHand = (gesture, score = 0.9) => {
    const h = window.__demo.pointerHandAt(700, 450, 0.9, { gesture, gestureScore: score });
    window.__demo.hands = gesture ? [h] : [];
  };
  window.__mediaFire = (gesture, base, fn) => {
    window.__setHand(gesture);
    window.__demo.testControls(base);
    window.__setHand(gesture);
    window.__demo.testControls(base + 240);
    if (fn) fn();
  };
});
const mediaLog = () => page.evaluate(() => window.__demo.media.log.map((e) => ({ gesture: e.gesture, action: e.action, command: e.command, direction: e.direction, label: e.label, ok: e.ok, dryRun: e.dryRun })));
const acks = () => page.evaluate(() => window.__demo.bridge.acks.map((a) => ({ action: a.action, ok: a.ok, dryRun: a.dryRun })));

const cases = [
  ['Closed_Fist', 'media', 'playpause', '', /播放/],
  ['Victory', 'media', 'next', '', /下一首/],
  ['Pointing_Up', 'media', 'prev', '', /上一首/],
  ['Open_Palm', 'volume', '', 'mute', /静音/],
  ['Thumb_Up', 'volume', '', 'up', /音量/],
  ['Thumb_Down', 'volume', '', 'down', /音量/],
  ['ILoveYou', 'media', 'stop', '', /停止/],
];
const base = 1000;
for (let i = 0; i < cases.length; i++) {
  const [gesture, action, command, direction] = cases[i];
  await page.evaluate(({ gesture, base }) => {
    window.__setHand(null);
    window.__demo.testControls(base - 420);
    window.__mediaFire(gesture, base);
  }, { gesture, base: base + i * 1000 });
  await sleep(180);
  const log = await mediaLog();
  const last = log[log.length - 1];
  assert.equal(last.gesture, gesture, `最后一条应为 ${gesture}：${JSON.stringify(last)}`);
  assert.equal(last.action, action);
  assert.equal(last.command, command);
  assert.equal(last.direction, direction);
  assert.equal(last.ok, true, `动作应成功发送：${JSON.stringify(last)}`);
  assert.equal(last.dryRun, true);
}
// bridgeDry 下桥应返回 system-media / system-volume ack，且不 spawn 真实动作
await sleep(300);
const ackList = await acks();
assert.ok(ackList.some((a) => a.action === 'system-media' && a.ok && a.dryRun), `应有 system-media dry-run ack：${JSON.stringify(ackList)}`);
assert.ok(ackList.some((a) => a.action === 'system-volume' && a.ok && a.dryRun), `应有 system-volume dry-run ack：${JSON.stringify(ackList)}`);
const logAfterCases = (await mediaLog()).length;
assert.equal(logAfterCases, cases.length);

// 按住同一手势不连发；手移开再回来可再次触发
await page.evaluate(() => {
  window.__setHand(null);
  window.__demo.testControls(9000);
  window.__mediaFire('Victory', 10000);
});
await sleep(180);
const once = (await mediaLog()).length;
await page.evaluate(() => {
  window.__setHand('Victory');
  window.__demo.testControls(10400);
  window.__setHand('Victory');
  window.__demo.testControls(11000);
  window.__setHand('Victory');
  window.__demo.testControls(12000);
});
await sleep(120);
assert.equal((await mediaLog()).length, once, '按住同一手势不应连续触发');
await page.evaluate(() => {
  window.__setHand(null);
  window.__demo.testControls(12500);
  window.__setHand('Victory');
  window.__demo.testControls(13000);
  window.__setHand('Victory');
  window.__demo.testControls(13240);
});
await sleep(160);
assert.equal((await mediaLog()).length, once + 1, '手移开后再次做同一手势应重新触发');

// 低置信度 / 无手势不触发；影音预设不翻页
await page.evaluate(() => {
  const count = window.__demo.media.log.length;
  window.__setHand('Open_Palm', 0.3);
  window.__demo.testControls(14000);
  window.__setHand('Open_Palm', 0.3);
  window.__demo.testControls(14300);
  window.__demo.media._probe = count;
});
await sleep(120);
assert.equal((await mediaLog()).length, once + 1, '低置信度手势不应触发');
assert.equal(await page.evaluate(() => window.__demo.page), 0, '影音预设不应翻页');
assert.equal(await page.evaluate(() => window.__demo.state.headSwipe), false);

console.log(JSON.stringify({ initial: { preset: initial.preset, order: initial.order }, media: await mediaLog(), acks: ackList.slice(-6), errors }, null, 1));
await browser.close();
assert.deepEqual(errors, []);
