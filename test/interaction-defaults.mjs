import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1500, height: 950 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });

// 默认：双手应用内“指向 + 悬停单击”；bridgeDry=1 仅记录消息，不真实移动系统鼠标
await page.goto(BASE + '/?bridgeDry=1&autostart=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 8000 });
await sleep(500);

const initial = await page.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  active: document.querySelector('#gesturePresets button.active')?.dataset.preset,
  order: Array.from(document.querySelectorAll('#gesturePresets button')).map(b => b.dataset.preset),
  headSwipe: window.__demo.state.headSwipe,
  headChecked: document.getElementById('headSwipeToggle').checked,
  pointerReach: window.__demo.state.pointerReach,
  reachChecked: document.getElementById('pointerReachToggle')?.checked,
  legend: document.getElementById('gestureLegend').textContent,
  ringStatus: document.getElementById('ringStatus').textContent,
  overlay: window.__demo.overlay,
  page: window.__demo.page,
}));
assert.equal(initial.preset, 'pointer', '默认应为双手应用内指向');
assert.equal(initial.active, 'pointer');
assert.deepEqual(initial.order, ['pointer', 'system', 'mouse', 'media', 'standard', 'hands', 'pageOnly', 'off']);
assert.equal(initial.pointerReach, true, '边缘扩展默认开启');
assert.equal(initial.reachChecked, true);
assert.equal(initial.headSwipe, false, '头部翻页默认关闭');
assert.equal(initial.headChecked, false);
assert.match(initial.legend, /双手|悬停/);
assert.match(initial.ringStatus, /双手应用内指向/);
assert.equal(initial.overlay.shouldShow, false, '应用内指向不应显示系统悬浮圆环');
assert.equal(initial.overlay.globalPointer, false);
assert.equal(initial.overlay.pointerMode, 'app');
assert.equal(initial.overlay.pointerReach.enabled, true);
assert.equal(initial.overlay.pointerReach.margin, 0.12);

await page.evaluate(() => {
  window.__demo.state.mode = 'hand';
  window.__pointerHand = (clientX, clientY, pinch, overrides) => window.__demo.pointerHandAt(clientX, clientY, pinch, overrides || {});
  window.__targetCenter = (index) => {
    const el = document.querySelector(`.page-dot[data-page="${index}"]`);
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, el };
  };
  window.__events = [];
  window.addEventListener('mocap:switch', e => window.__events.push({ i: e.detail.index, source: e.detail.source }));
});
const mouseActions = () => page.evaluate(() => window.__demo.bridge.mouse.map(m => m.action));
const bridgeActions = () => page.evaluate(() => window.__demo.bridge.actions.map(a => a.action));
async function headTurn(dir) {
  await page.evaluate((d) => {
    window.__demo.hands = [];
    const n = performance.now();
    window.__demo.testHead(n, 0);
    window.__demo.testHead(n + 10, d * 0.5);
  }, dir);
  await sleep(220);
  await page.evaluate((d) => window.__demo.testHead(performance.now(), d * 0.5), dir);
  await sleep(450);
}

// 1) 默认双手指向：左手悬停 Live2D 页（1），右手悬停粒子库页（2）；两个应用内光标同时存在
const hover = await page.evaluate(() => {
  const a = window.__targetCenter(1);
  const b = window.__targetCenter(2);
  window.__demo.hands = [
    window.__pointerHand(a.x, a.y, 0.85, { key: 'Left0', handedness: 'Left' }),
    window.__pointerHand(b.x, b.y, 0.85, { key: 'Right0', handedness: 'Right' }),
  ];
  window.__demo.testControls(performance.now());
  const ov = window.__demo.overlay;
  return {
    c1: document.getElementById('pointerCursor').classList.contains('visible'),
    c2: document.getElementById('pointerCursor2').classList.contains('visible'),
    hover1: a.el.classList.contains('pointer-hover'),
    hover2: b.el.classList.contains('pointer-hover'),
    hoveredCount: document.querySelectorAll('.pointer-hover').length,
    pointerMode: ov.pointerMode,
    shouldShow: ov.shouldShow,
    mouse: window.__demo.bridge.mouse.length,
    activeCursors: ov.appCursors.filter((c) => c.shown).length,
  };
});
assert.equal(hover.c1, true, '左手光标应显示');
assert.equal(hover.c2, true, '右手光标应显示');
assert.equal(hover.hover1, true, '左手应悬停 Live2D 页');
assert.equal(hover.hover2, true, '右手应悬停粒子库页');
assert.equal(hover.hoveredCount, 2, '两只手应能同时悬停两个不同目标');
assert.equal(hover.activeCursors, 2);
assert.equal(hover.pointerMode, 'app');
assert.equal(hover.shouldShow, false);
assert.equal(hover.mouse, 0, '应用内指向不应向桥发送系统鼠标移动');
await page.screenshot({ path: 'test/shots/102-pointer.png' });

// 左手捏合：点击左手悬停的页面，右手光标保持
await sleep(350);
await page.evaluate(() => {
  const a = window.__targetCenter(1);
  // 右手移到非目标区域，避免“悬停超过 0.8 秒自动点击”在左手捏合时同时触发右手停留点击
  window.__demo.hands = [
    window.__pointerHand(a.x, a.y, 0.15, { key: 'Left0', handedness: 'Left' }),
    window.__pointerHand(700, 100, 0.85, { key: 'Right0', handedness: 'Right' }),
  ];
  window.__demo.testControls(performance.now());
});
await sleep(300);
assert.equal(await page.evaluate(() => window.__demo.page), 1, '左手捏合应点击左手悬停的 Live2D 页');
assert.equal(await page.evaluate(() => document.getElementById('pointerCursor2').classList.contains('visible')), true, '右手光标应保持');
assert.equal((await mouseActions()).length, 0, '默认双手指向不应产生任何系统鼠标动作');
assert.ok(!(await bridgeActions()).some(a => ['next', 'prev', 'ctrlTab', 'appNext', 'appPrev'].includes(a)));

// 2) 悬停约 0.8 秒自动单击（不捏合），仍不驱动系统鼠标
await page.evaluate(() => { window.__demo.hands = []; window.__demo.testControls(performance.now()); });
await sleep(700);
const t0 = await page.evaluate(() => {
  const t = window.__targetCenter(0);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.9)];
  const now = performance.now();
  window.__demo.testControls(now);
  return now;
});
await page.evaluate((base) => {
  const t = window.__targetCenter(0);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.9)];
  window.__demo.testControls(base + 950);
}, t0);
await sleep(300);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '悬停约 0.8 秒应自动单击');
assert.equal((await mouseActions()).length, 0, '悬停单击也应留在应用内，不驱动系统鼠标');

// 2.5) 边缘扩展：右侧贴近屏幕边缘的按钮，手在摄像头画面内（归一化 < 0.9）即可悬停；关闭后需更靠近边缘
const edge = await page.evaluate(() => {
  window.__demo.hands = [];
  window.__demo.testControls(performance.now());
  const el = document.getElementById('cameraRefresh');
  const r = el.getBoundingClientRect();
  const t = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  const on = window.__pointerHand(t.x, t.y, 0.9).landmarks[8].x;
  const toggle = document.getElementById('pointerReachToggle');
  toggle.click();
  const off = window.__pointerHand(t.x, t.y, 0.9).landmarks[8].x;
  const saved = localStorage.getItem('mocap.pointerReach');
  const stateOff = { reach: window.__demo.state.pointerReach, checked: toggle.checked };
  toggle.click();
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.9)];
  window.__demo.testControls(performance.now());
  return {
    on: +on.toFixed(3), off: +off.toFixed(3), saved, stateOff,
    restored: { reach: window.__demo.state.pointerReach, checked: toggle.checked },
    hover: el.classList.contains('pointer-hover'),
  };
});
assert.equal(edge.stateOff.reach, false);
assert.equal(edge.stateOff.checked, false);
assert.equal(edge.saved, '0');
assert.equal(edge.restored.reach, true);
assert.equal(edge.restored.checked, true);
assert.ok(edge.on >= 0.12 && edge.on <= 0.88, `开启边缘扩展时，右侧按钮对应的手部坐标应落在有效区内：${JSON.stringify(edge)}`);
assert.ok(edge.off < edge.on - 0.02, `关闭边缘扩展后，手需要更靠近画面边缘（on=${edge.on}, off=${edge.off}）：${JSON.stringify(edge)}`);
assert.equal(edge.hover, true, '重新开启边缘扩展后应能悬停右侧按钮');

// 3) 切到标准预设：应用内光标隐藏，头部翻页仍默认关闭
await page.evaluate(() => window.__demo.setGesturePreset('standard'));
await sleep(250);
assert.equal(await page.evaluate(() => document.getElementById('pointerCursor').classList.contains('visible')), false);
assert.equal(await page.evaluate(() => document.getElementById('pointerCursor2').classList.contains('visible')), false);
assert.equal(await page.evaluate(() => window.__demo.state.headSwipe), false);
const actionsBeforeHead = (await bridgeActions()).length;
await headTurn(1);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '标准预设下头部默认不翻页');
assert.equal((await bridgeActions()).length, actionsBeforeHead);
await page.evaluate(() => window.__demo.hands = []);

// 4) 打开“头部翻页”后才翻页；关闭后不再翻页
await page.evaluate(() => document.getElementById('headSwipeToggle').click());
await sleep(200);
const headOn = await page.evaluate(() => ({
  on: window.__demo.state.headSwipe,
  saved: localStorage.getItem('mocap.headSwipe'),
  checked: document.getElementById('headSwipeToggle').checked,
}));
assert.deepEqual(headOn, { on: true, saved: '1', checked: true });
await sleep(650);
await headTurn(1);
assert.equal(await page.evaluate(() => window.__demo.page), 1, '打开头部翻页后右扭应翻页');
assert.ok((await bridgeActions()).includes('next'));
await sleep(700);
await headTurn(-1);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '打开头部翻页后左扭应回上一页');
await page.evaluate(() => document.getElementById('headSwipeToggle').click());
await sleep(250);
await sleep(650);
await headTurn(1);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '关闭头部翻页后不应再翻页');

// 5) 空气鼠标仍可显式选择；空气鼠标下头部翻页不生效
await page.evaluate(() => window.__demo.setGesturePreset('mouse'));
await sleep(300);
assert.equal(await page.evaluate(() => window.__demo.state.gesturePreset), 'mouse');
assert.ok((await page.evaluate(() => document.getElementById('gestureLegend').textContent)).includes('空气鼠标'));
await page.evaluate(() => document.getElementById('headSwipeToggle').click());
await sleep(200);
assert.equal(await page.evaluate(() => window.__demo.state.headSwipe), true);
await headTurn(1);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '空气鼠标模式不应响应头部翻页');
await page.evaluate(() => document.getElementById('headSwipeToggle').click());
await sleep(200);

// 6) 旧版本持久化的“空气鼠标 / 标准”不覆盖新默认“指向”；新 key 独立保存
await page.evaluate(() => {
  localStorage.removeItem('mocap.gesturePreset3');
  localStorage.removeItem('mocap.headSwipe');
  localStorage.setItem('mocap.gesturePreset2', 'mouse');
  localStorage.setItem('mocap.gesturePreset', 'standard');
});
const page2 = await browser.newPage();
await page2.goto(BASE + '/?bridgeDry=1&autostart=1', { waitUntil: 'domcontentloaded' });
await page2.waitForFunction('window.__ready === true');
await sleep(400);
const migrated = await page2.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  active: document.querySelector('#gesturePresets button.active')?.dataset.preset,
  headSwipe: window.__demo.state.headSwipe,
  saved: localStorage.getItem('mocap.gesturePreset3'),
  oldSaved: localStorage.getItem('mocap.gesturePreset2'),
  pointerMode: window.__demo.overlay.pointerMode,
  pointerReach: window.__demo.state.pointerReach,
}));
assert.equal(migrated.preset, 'pointer', '旧 localStorage 的鼠标 / 标准值应被忽略，默认回到双手应用内指向');
assert.equal(migrated.active, 'pointer');
assert.equal(migrated.headSwipe, false);
assert.equal(migrated.saved, null);
assert.equal(migrated.pointerMode, 'app');
assert.equal(migrated.pointerReach, true);
await page2.close();

// 7) 显式切到“系统”预设（测试用 overlay=1 走系统级逻辑）：系统鼠标 + 圆环，而不是应用内光标
const page3 = await browser.newPage();
await page3.goto(BASE + '/?bridgeDry=1&autostart=1&overlay=1&preset=system', { waitUntil: 'domcontentloaded' });
await page3.waitForFunction('window.__ready === true');
await page3.waitForFunction('window.__demo.bridge.connected === true', { timeout: 8000 });
await sleep(400);
const sys = await page3.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  overlay: window.__demo.overlay,
  ringStatus: document.getElementById('ringStatus').textContent,
}));
assert.equal(sys.preset, 'system');
assert.equal(sys.overlay.globalPointer, true);
assert.equal(sys.overlay.pointerMode, 'system');
assert.equal(sys.overlay.shouldShow, true);
assert.match(sys.ringStatus, /系统指向/);
await page3.close();

console.log(JSON.stringify({ initial: { preset: initial.preset, order: initial.order, ring: initial.ringStatus }, hover, edge, headOn, migrated, sys: { mode: sys.overlay.pointerMode }, errors }, null, 1));
await browser.close();
assert.deepEqual(errors, []);
