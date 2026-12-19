import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

// Live2D 互动 / 待机表演回归：
// - 表情按语义自动命名（开心 / 生气 / 难过 / 害羞 / 惊讶…），动作组显示友好名与快捷互动按钮；
// - 鼠标移动 → 模型眼神 / 头部跟随（focusController 目标随左右移动变号）；
// - 点击命中区域（头 / 嘴 / 身体）→ 对应互动动作 + 爱心特效 + 状态提示；
// - 长按抚摸 → 动作 + 害羞 / 开心表情；拖动模型、双击复位；
// - 无脸时自动待机动作 / 随机表情；关闭“待机表演”后停止自动动作（保留眨眼呼吸）；设置持久化；
// - moc3（Haru）与 moc2（Shizuku）都验证；模型素材仅使用本地测试示例（不随仓库提交）。

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.MOS_BASE || 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text().slice(0, 200)); });

await page.goto(BASE + '/?autostart=1&bridge=0&page=1&live2d=demo3', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.live2d.loaded === true', { timeout: 60000 });
await sleep(900);

const geom = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  const r = document.getElementById('live2dCanvas').getBoundingClientRect();
  const bd = v.model.getBounds();
  return {
    canvas: { x: r.left, y: r.top, w: r.width, h: r.height },
    bounds: { x: bd.x, y: bd.y, w: bd.width, h: bd.height },
    hints: v.exprHints.map((h) => ({ name: h.name, label: h.label, emotion: h.emotion })),
    quick: v.quickReactions.map((q) => ({ group: q.group, label: q.label })),
    hitAreas: v.hitAreas.slice(),
    buttons: Array.from(document.querySelectorAll('#live2dExprs .btn')).map((b) => ({ text: b.textContent, expr: b.dataset.expr, emotion: b.dataset.emotion, title: b.title })),
    motions: Array.from(document.querySelectorAll('#live2dMotion option')).map((o) => ({ value: o.value, text: o.textContent })),
    quickUi: Array.from(document.querySelectorAll('#live2dQuick .btn')).map((b) => ({ group: b.dataset.group, text: b.textContent })),
    autoToggle: document.getElementById('live2dAutoToggle')?.checked,
    autoEnabled: window.__demo.live2d.auto,
    status: document.getElementById('live2dStatus').textContent,
  };
});
const X = (f) => geom.canvas.x + geom.bounds.x + geom.bounds.w * f;
const Y = (f) => geom.canvas.y + geom.bounds.y + geom.bounds.h * f;

// ---------- 1) 语义标签 / 快捷按钮 ----------
assert.equal(geom.hints.length, 8);
assert.ok(geom.hints.some((h) => h.label === '开心' && h.emotion === 'happy'));
assert.ok(geom.hints.some((h) => h.label === '生气' && h.emotion === 'angry'));
assert.ok(geom.hints.some((h) => h.label === '难过' && h.emotion === 'sad'));
assert.ok(geom.hints.some((h) => h.label === '害羞' && h.emotion === 'shy'));
assert.ok(geom.hints.some((h) => h.label === '惊讶' && h.emotion === 'surprised'));
assert.equal(geom.buttons.length, 8);
assert.ok(geom.buttons.some((b) => b.text === '开心' && b.expr === 'f04' && b.title.includes('f04')));
assert.equal(geom.buttons.some((b) => b.text === 'f00'), false, '表情按钮不应直接显示原始 f00 名称');
assert.equal(geom.quickUi.length, 2, 'Haru 应有 Tap + Idle 两个快捷互动');
assert.ok(geom.quickUi.some((q) => q.group === 'Tap'));
assert.ok(geom.quickUi.some((q) => q.group === 'Idle'));
assert.ok(geom.motions.some((m) => m.value === 'Tap' && m.text.includes('互动')));
assert.ok(geom.motions.some((m) => m.value === 'Idle' && m.text.includes('待机')));
assert.equal(geom.autoToggle, true);
assert.equal(geom.autoEnabled, true);
assert.ok(geom.status.includes('互动 2'));
console.log(JSON.stringify({ labels: geom.hints.map((h) => h.label + '/' + h.emotion), quick: geom.quickUi.map((q) => q.text), motions: geom.motions.map((m) => m.text) }));

// ---------- 2) 眼神 / 头部跟随鼠标 ----------
await page.mouse.move(X(0.86), Y(0.42));
await sleep(750);
const lookR = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  return { tx: v.look.tx, hasPointer: v.look.hasPointer, focusX: v.model.internalModel.focusController.targetX, focusY: v.model.internalModel.focusController.targetY };
});
assert.equal(lookR.hasPointer, true);
assert.ok(lookR.focusX > 0.45, `鼠标在右侧时模型应看向右边：${JSON.stringify(lookR)}`);
await page.mouse.move(X(0.14), Y(0.42));
await sleep(850);
const lookL = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  return { tx: v.look.tx, focusX: v.model.internalModel.focusController.targetX };
});
assert.ok(lookL.focusX < -0.45, `鼠标在左侧时模型应看向左边：${JSON.stringify(lookL)}`);
assert.ok(lookL.tx < lookR.tx - 200, '看向坐标应随鼠标左右移动');
console.log(JSON.stringify({ look: { right: lookR.focusX, left: lookL.focusX } }));

// ---------- 3) 点击命中：摸头 / 戳身体 ----------
await sleep(250);
await page.mouse.click(X(0.5), Y(0.15));
await page.waitForFunction(() => window.__demo.live2d.instance?.auto.reactionCount >= 1, { timeout: 5000 });
await sleep(520);
const head = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  return { last: { ...v.auto.lastReaction }, count: v.auto.reactionCount, fx: document.querySelectorAll('.live2d-fx').length, status: document.getElementById('live2dStatus').textContent, playing: v.model.internalModel.motionManager.playing };
});
assert.equal(head.last.kind, 'tap');
assert.equal(head.last.area, 'head');
assert.equal(head.last.group, 'Tap');
assert.equal(head.last.label, '摸了摸头');
assert.ok(head.last.hitAreas.includes('head'), 'Haru 头顶命中 Head');
assert.equal(head.count, 1);
assert.ok(head.fx >= 1, '点击后应有爱心 / 文字特效');
assert.match(head.status, /摸了摸头/);
assert.equal(head.playing, true, '点击后应开始播放互动动作');
await sleep(650);
await page.mouse.click(X(0.5), Y(0.72));
await page.waitForFunction(() => window.__demo.live2d.instance?.auto.reactionCount >= 2, { timeout: 5000 });
await sleep(550);
const body = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  return { last: { ...v.auto.lastReaction }, count: v.auto.reactionCount, status: document.getElementById('live2dStatus').textContent };
});
assert.equal(body.last.kind, 'tap');
assert.equal(body.last.area, 'body');
assert.equal(body.last.group, 'Tap');
assert.equal(body.last.label, '戳了戳');
assert.equal(body.count, 2);
assert.match(body.status, /戳了戳/);
console.log(JSON.stringify({ taps: { head: head.last.label + ':' + head.last.area, body: body.last.label + ':' + body.last.area } }));

// ---------- 4) 表情按钮：按情绪触发并保持（不被自动动作立刻覆盖） ----------
const happy = geom.buttons.findIndex((b) => b.expr === 'f04');
await page.evaluate((i) => document.querySelectorAll('#live2dExprs .btn')[i].click(), happy);
await page.waitForFunction(() => window.__demo.live2d.instance?.currentExpr === 'f04', { timeout: 8000 });
await sleep(400);
const expr = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  const em = v.model.internalModel.motionManager.expressionManager;
  return {
    currentExpr: v.currentExpr,
    auto: v.auto.currentAutoExpr,
    manualAt: v.auto.manualExprAt,
    isCurrent: em.currentExpression === em.expressions[4],
    active: document.querySelectorAll('#live2dExprs .btn')[4].classList.contains('is-active'),
    pressed: document.querySelectorAll('#live2dExprs .btn')[4].getAttribute('aria-pressed'),
    status: document.getElementById('live2dStatus').textContent,
  };
});
assert.equal(expr.currentExpr, 'f04', '点击“开心”应切到 f04 表情');
assert.equal(expr.isCurrent, true, 'ExpressionManager 当前表情应为 f04');
assert.equal(expr.auto, '', '手动表情不应被标记为自动表情');
assert.ok(expr.manualAt > 0);
assert.match(expr.status, /开心/);
assert.equal(expr.active, true, '手动选中的表情按钮应高亮');
assert.equal(expr.pressed, 'true');
await sleep(700);
assert.equal(await page.evaluate(() => window.__demo.live2d.instance.currentExpr), 'f04', '手动表情应保持，不应被待机动作立刻重置');
// 再点一次同一表情：取消固定，恢复自动随机表情
await page.evaluate((i) => document.querySelectorAll('#live2dExprs .btn')[i].click(), happy);
await page.waitForFunction(() => window.__demo.live2d.instance?.currentExpr === '' && document.getElementById('live2dStatus').textContent.includes('自动'), { timeout: 5000 }).catch(() => {});
const exprOff = await page.evaluate((i) => ({
  currentExpr: window.__demo.live2d.instance.currentExpr,
  active: document.querySelectorAll('#live2dExprs .btn')[i].classList.contains('is-active'),
  status: document.getElementById('live2dStatus').textContent,
}), happy);
assert.equal(exprOff.currentExpr, '', '再次点击应取消手动表情');
assert.equal(exprOff.active, false);
assert.match(exprOff.status, /自动/);
console.log(JSON.stringify({ expression: expr }));

// 并发竞态：自动随机表情和手动点击同一个表情同时发起加载时，手动点击必须成功（不能被 reserve 竞争吞掉）
await page.evaluate(() => window.__demo.live2d.instance.resetExpression());
const race = await page.evaluate(async () => {
  const v = window.__demo.live2d.instance;
  const autoP = v.setExpression('f04', 4, { auto: true });
  const manualP = v.setExpression('f04', 4);
  const [autoOk, manualOk] = await Promise.all([autoP, manualP]);
  return { autoOk, manualOk, currentExpr: v.currentExpr };
});
assert.equal(race.manualOk, true, `并发时手动表情应成功：${JSON.stringify(race)}`);
assert.equal(race.currentExpr, 'f04');
console.log(JSON.stringify({ expressionRace: race }));

// ---------- 5) 长按抚摸：动作 + 害羞 / 开心表情 ----------
await page.mouse.move(X(0.5), Y(0.16));
await page.mouse.down();
await sleep(470);
await page.mouse.up();
await page.waitForFunction(() => {
  const v = window.__demo.live2d.instance;
  return v && v.auto.patCount >= 1 && v.auto.lastReaction && v.auto.lastReaction.kind === 'pat' && !!v.currentExpr;
}, { timeout: 8000 }).catch(() => {});
await sleep(650);
const pat = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  return {
    last: { ...v.auto.lastReaction }, patCount: v.auto.patCount, currentExpr: v.currentExpr,
    fxPat: document.querySelectorAll('.live2d-fx.is-pat').length, status: document.getElementById('live2dStatus').textContent,
  };
});
assert.equal(pat.last.kind, 'pat');
assert.equal(pat.last.area, 'head');
assert.match(pat.last.label, /^抚摸/);
assert.ok(['happy', 'shy'].includes(vHint(pat.last.expr)), `抚摸表情应为开心 / 害羞，实际 ${pat.last.expr}`);
assert.equal(pat.currentExpr, pat.last.expr);
assert.equal(pat.patCount, 1);
assert.ok(pat.fxPat >= 1, '抚摸应有更大的爱心特效');
assert.match(pat.status, /抚摸/);
function vHint(name) { return (geom.hints.find((h) => h.name === name) || {}).emotion || ''; }
console.log(JSON.stringify({ pat: { label: pat.last.label, expr: pat.last.expr, status: pat.status } }));

// ---------- 6) 拖动模型 + 双击复位 ----------
const beforeXY = await page.evaluate(() => ({ x: window.__demo.live2d.instance.model.x, y: window.__demo.live2d.instance.model.y }));
await page.mouse.move(X(0.5), Y(0.58));
await page.mouse.down();
await page.mouse.move(X(0.5) + 80, Y(0.58) + 40, { steps: 6 });
await sleep(120);
await page.mouse.up();
await sleep(300);
const dragged = await page.evaluate(() => ({
  x: window.__demo.live2d.instance.model.x, y: window.__demo.live2d.instance.model.y,
  status: document.getElementById('live2dStatus').textContent,
}));
assert.ok(Math.abs(dragged.x - beforeXY.x - 80) <= 3, `拖动应移动模型 x：${JSON.stringify({ beforeXY, dragged })}`);
assert.ok(Math.abs(dragged.y - beforeXY.y - 40) <= 3);
assert.match(dragged.status, /已移动模型/);
// 双击复位：点在模型右侧的空白stage区域（左侧被模型库卡片遮住，不能再点 X(.18)）
const blankX = geom.canvas.x + geom.canvas.w * 0.68;
const blankY = geom.canvas.y + geom.canvas.h * 0.5;
await page.mouse.click(blankX, blankY);
await sleep(90);
await page.mouse.click(blankX, blankY);
await sleep(450);
const reset = await page.evaluate(() => ({
  x: window.__demo.live2d.instance.model.x, y: window.__demo.live2d.instance.model.y,
  stage: { ...window.__demo.live2d.instance.stageSize },
  status: document.getElementById('live2dStatus').textContent,
}));
assert.ok(Math.abs(reset.x - reset.stage.w / 2) <= 1 && Math.abs(reset.y - reset.stage.h * 0.52) <= 1, `双击应复位到舞台中央：${JSON.stringify({ beforeXY, reset })}`);
assert.match(reset.status, /已复位/);
console.log(JSON.stringify({ drag: { dx: Math.round(dragged.x - beforeXY.x), dy: Math.round(dragged.y - beforeXY.y), reset: reset.status } }));

// ---------- 7) 自动待机动作 / 随机表情；关闭开关后停止 ----------
const auto0 = await page.evaluate(() => ({ ...window.__demo.live2d.instance.auto }));
await page.evaluate(() => { const v = window.__demo.live2d.instance; v.auto.manualExprAt = 0; v.auto.manualMotionAt = 0; });
let auto1 = null;
for (let i = 0; i < 24; i++) {
  await sleep(500);
  auto1 = await page.evaluate(() => ({ ...window.__demo.live2d.instance.auto }));
  if (auto1.idleCount > auto0.idleCount && auto1.exprCount > auto0.exprCount) break;
}
assert.ok(auto1.idleCount > auto0.idleCount, `无摄像头时应自动播放待机动作：${JSON.stringify({ before: auto0.idleCount, after: auto1.idleCount })}`);
assert.ok(auto1.exprCount > auto0.exprCount, `无摄像头时应随机切换表情：${JSON.stringify({ before: auto0.exprCount, after: auto1.exprCount })}`);
assert.ok(['happy', 'shy', 'surprised', 'angry', 'sad'].includes(vHint(auto1.lastAutoExpr)), `自动表情应选情绪类表情：${auto1.lastAutoExpr}`);
assert.ok(auto1.currentAutoExpr !== '' || auto1.lastAutoExpr !== '');
console.log(JSON.stringify({ auto: { idle: auto1.idleCount, expr: auto1.exprCount, lastExpr: auto1.lastAutoExpr, current: auto1.currentAutoExpr } }));

// 关闭待机表演：不再自动动作；手动表情 / 眨眼呼吸仍保留
await page.evaluate(() => document.getElementById('live2dAutoToggle').click());
await sleep(250);
const off = await page.evaluate(() => ({
  auto: window.__demo.live2d.auto,
  enabled: window.__demo.live2d.instance.auto.enabled,
  saved: localStorage.getItem('mocap.live2dAuto'),
  toggle: document.getElementById('live2dAutoToggle').checked,
  idleTimer: window.__demo.live2d.instance.idleTimer,
}));
assert.equal(off.enabled, false);
assert.equal(off.toggle, false);
assert.equal(off.saved, '0');
assert.equal(off.idleTimer, 0, '关闭后应清掉待机定时器');
const idleBefore = await page.evaluate(() => window.__demo.live2d.instance.auto.idleCount);
await sleep(5200);
const idleAfter = await page.evaluate(() => window.__demo.live2d.instance.auto.idleCount);
assert.equal(idleAfter, idleBefore, '关闭待机表演后不应再自动播放待机动作');
// 重新开启并持久化
await page.evaluate(() => document.getElementById('live2dAutoToggle').click());
await sleep(300);
const on = await page.evaluate(() => ({
  enabled: window.__demo.live2d.instance.auto.enabled,
  saved: localStorage.getItem('mocap.live2dAuto'),
  toggle: document.getElementById('live2dAutoToggle').checked,
  idleTimer: window.__demo.live2d.instance.idleTimer,
}));
assert.equal(on.enabled, true);
assert.equal(on.saved, '1');
assert.equal(on.toggle, true);
assert.ok(on.idleTimer > 0, '重新开启后应重新启动待机定时器');
console.log(JSON.stringify({ autoToggle: { off: off.saved, on: on.saved, idleBefore, idleAfter } }));

// ---------- 8) 快捷互动按钮（不依赖命中区域） ----------
const quickBefore = await page.evaluate(() => window.__demo.live2d.instance.auto.reactionCount);
await page.evaluate(() => document.querySelector('#live2dQuick .btn[data-group="Tap"]').click());
await sleep(500);
const quick = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  return { last: { ...v.auto.lastReaction }, count: v.auto.reactionCount, status: document.getElementById('live2dStatus').textContent };
});
assert.equal(quick.last.kind, 'quick');
assert.equal(quick.last.area, 'quick');
assert.equal(quick.last.group, 'Tap');
assert.equal(quick.count, quickBefore + 1);
assert.match(quick.status, /互动/);
console.log(JSON.stringify({ quick: { label: quick.last.label, status: quick.status } }));

// ---------- 9) moc2 / Shizuku：头 / 嘴 / 身体命中与快捷按钮 ----------
await page.evaluate(() => window.__demo.loadLive2DDemo('moc2'));
await page.waitForFunction('window.__demo.live2d.instance?.kind === 2 && window.__demo.live2d.loaded === true', { timeout: 60000 });
await sleep(1400);
const geo2 = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  const r = document.getElementById('live2dCanvas').getBoundingClientRect();
  const bd = v.model.getBounds();
  return {
    canvas: { x: r.left, y: r.top, w: r.width, h: r.height },
    bounds: { x: bd.x, y: bd.y, w: bd.width, h: bd.height },
    hints: v.exprHints.map((h) => ({ name: h.name, label: h.label, emotion: h.emotion })),
    quick: v.quickReactions.map((q) => ({ group: q.group, label: q.label })),
    hitAreas: v.hitAreas.slice(),
  };
});
const X2 = (f) => geo2.canvas.x + geo2.bounds.x + geo2.bounds.w * f;
const Y2 = (f) => geo2.canvas.y + geo2.bounds.y + geo2.bounds.h * f;
assert.ok(geo2.hints.some((h) => h.label === '难过' && h.emotion === 'sad'));
assert.ok(geo2.hints.some((h) => h.label === '闪亮' && h.emotion === 'shy'));
assert.ok(geo2.hints.some((h) => h.label === '认真'));
assert.deepEqual(geo2.quick.map((q) => q.label), ['戳一戳', '捏脸', '摇头', '摸头', '待机']);
assert.ok(geo2.hitAreas.includes('head') && geo2.hitAreas.includes('mouth') && geo2.hitAreas.includes('body'));

const rc0 = await page.evaluate(() => window.__demo.live2d.instance.auto.reactionCount);
await page.mouse.click(X2(0.5), Y2(0.08)); // 头顶
await page.waitForFunction((n) => window.__demo.live2d.instance.auto.reactionCount > n, { timeout: 5000 }, rc0).catch(() => {});
await sleep(350);
const mHead = await page.evaluate(() => ({ ...window.__demo.live2d.instance.auto.lastReaction }));
assert.equal(mHead.area, 'head');
assert.equal(mHead.group, 'flick_head');
assert.equal(mHead.label, '摸了摸头');
await sleep(600);
// 待机 / 摸头动作会让头部和嘴的 drawable 轻微移动；按当前命中区域找“嘴”点再点，避免固定 42% 在低帧率下落到 head
const mouthPt = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  const r = document.getElementById('live2dCanvas').getBoundingClientRect();
  const bd = v.model.getBounds();
  for (let fy = 0.34; fy <= 0.54; fy += 0.01) {
    for (let fx = 0.44; fx <= 0.56; fx += 0.01) {
      const x = bd.x + bd.width * fx;
      const y = bd.y + bd.height * fy;
      const hit = v.model.hitTest(x, y) || [];
      if (hit.some((h) => /mouth/i.test(String(h)))) return { x: r.left + x, y: r.top + y };
    }
  }
  return { x: r.left + bd.x + bd.width * 0.5, y: r.top + bd.y + bd.height * 0.42 };
});
const rc1 = await page.evaluate(() => window.__demo.live2d.instance.auto.reactionCount);
await page.mouse.click(mouthPt.x, mouthPt.y); // 嘴 / 脸
await page.waitForFunction((n) => window.__demo.live2d.instance.auto.reactionCount > n, { timeout: 5000 }, rc1).catch(() => {});
await sleep(350);
const mMouth = await page.evaluate(() => ({ ...window.__demo.live2d.instance.auto.lastReaction }));
assert.equal(mMouth.area, 'mouth');
assert.equal(mMouth.group, 'pinch_in');
assert.equal(mMouth.label, '戳了戳脸');
await sleep(600);
const rc2 = await page.evaluate(() => window.__demo.live2d.instance.auto.reactionCount);
await page.mouse.click(X2(0.5), Y2(0.82)); // 身体
await page.waitForFunction((n) => window.__demo.live2d.instance.auto.reactionCount > n, { timeout: 5000 }, rc2).catch(() => {});
await sleep(350);
const mBody = await page.evaluate(() => ({ ...window.__demo.live2d.instance.auto.lastReaction }));
assert.equal(mBody.area, 'body');
assert.equal(mBody.group, 'tap_body');
assert.equal(mBody.label, '戳了戳');
const mStatus = await page.evaluate(() => document.getElementById('live2dStatus').textContent);
assert.match(mStatus, /戳了戳/);
console.log(JSON.stringify({ shizuku: { quick: geo2.quick.map((q) => q.label), head: mHead.group, mouth: mMouth.group, body: mBody.group, hints: geo2.hints.map((h) => h.label + '/' + h.emotion) } }));

console.log(JSON.stringify({ errors }, null, 1));
await browser.close();
assert.deepEqual(errors, []);
