import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

// 跟随稳定性：面部映射值写入后，core 读回值必须持续等于映射值（而不是被待机动作/自动呼吸/眨眼覆盖）。
// 覆盖 Haru（moc3，无 cdi3，ParamTere 别名）与 Shizuku（moc2，PARAM_* 命名、PARAM_BODY_X/TERE）。
// 容差：角度类参数（模型范围 > ±2 度）允许 0.5 度，其余归一化参数允许 0.05；
// 映射值在内部模型 afterMotionUpdate 钩子里写入，正常读回误差仅 float32 舍入（< 1e-4），
// 留出的余量用于覆盖检测/渲染帧之间的错位，不用于掩盖映射错误。
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.MOS_BASE || 'http://127.0.0.1:4173';
const FACE = path.resolve('test/assets/face1.y4m');
const MODELS = [
  { key: 'haru', kind: 4, shot: '97-live2d-follow.png', url: 'test/assets/live2d/haru/haru_greeter_t03.model3.json' },
  { key: 'shizuku', kind: 2, shot: '97-live2d-follow-shizuku.png', url: 'test/assets/live2d/shizuku/shizuku.model.json' },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync('test/shots', { recursive: true });

const failures = [];
function check(cond, msg) {
  if (!cond) {
    failures.push(msg);
    console.error('FAIL: ' + msg);
  }
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${FACE}`],
  defaultViewport: { width: 1200, height: 800 },
});
const page = await browser.newPage();
const errors = [];
const benign = (t) => t.startsWith('INFO:') || t.includes('WebGL') || t.includes('OpenGL') || t.includes('ERR_FILE_NOT_FOUND') || t.includes('XNNPACK');
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !benign(m.text())) errors.push(m.text()); });

const runs = [];
for (const model of MODELS) {
  await page.goto(BASE + '/?autostart=1&bridge=0&mode=face&page=1&model=' + encodeURIComponent(model.url), { waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.__ready === true');
  await page.waitForFunction('window.__demo.live2d.loaded === true', { timeout: 60000 });
  await page.waitForFunction('window.__demo.faces.length > 0', { timeout: 60000 });
  await sleep(600);

  // 观察 8 秒（覆盖待机动作 7 秒定时器）：面部参数应持续等于映射目标，而不是被待机动作覆盖
  const run = await page.evaluate(async () => {
    const v = window.__demo.live2d.instance;
    const d = v.mappingDebug;
    const core = v.model.internalModel.coreModel;
    const get = (id) => {
      try { return v.kind === 4 ? core.getParameterValueById(id) : core.getParamFloat(id); } catch { return null; }
    };
    // 逐角色容差：角度/身体角度（度）0.5；归一化参数 0.05
    const tolOf = (role) => {
      const f = (d.fit && d.fit[role]) || {};
      const range = f.range || [0, 1];
      const angleLike = f.mode === 'degrees' && Math.max(Math.abs(range[0]), Math.abs(range[1])) > 2;
      return angleLike ? 0.5 : 0.05;
    };
    // 未平滑目标（targets）与读回值的差值由 One-Euro 平滑产生；静态人脸下应收敛，
    // 这里给角度 3 度、归一化 0.25（呼吸相位滞后最大约 0.13）的宽松上限，仅用于发现「完全没跟上」。
    const targetTolOf = (role) => {
      const tol = tolOf(role);
      if (role === 'breath') return 0.35;
      return tol >= 0.5 ? 3 : 0.25;
    };
    let maxDiff = 0, worstRole = '', worstNorm = 0, maxTargetDiff = 0, worstTargetRole = '', worstTargetNorm = 0;
    let samples = 0, faceSamples = 0, missed = 0;
    const start = performance.now();
    while (performance.now() - start < 8000) {
      await new Promise((r) => setTimeout(r, 500));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      if (!window.__demo.faces.length || d.applying !== 'face') { missed++; continue; }
      faceSamples++;
      for (const role of Object.keys(d.values || {})) {
        const id = d.roles[role];
        if (!id) continue;
        const mapped = d.values[role];
        const actual = get(id);
        if (mapped == null || actual == null) continue;
        const diff = Math.abs(mapped - actual);
        const tol = tolOf(role);
        const norm = diff / tol;
        if (norm > worstNorm) { worstNorm = norm; maxDiff = diff; worstRole = role; }
        const target = d.targets ? d.targets[role] : null;
        if (target != null) {
          const td = Math.abs(target - actual);
          const tn = td / targetTolOf(role);
          if (tn > worstTargetNorm) { worstTargetNorm = tn; maxTargetDiff = td; worstTargetRole = role; }
        }
        samples++;
      }
    }
    // 再确认模型确实在渲染
    const before = v.app.renderer.extract.canvas(v.app.stage).toDataURL('image/png');
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const after = v.app.renderer.extract.canvas(v.app.stage).toDataURL('image/png');
    return {
      kind: v.kind,
      model: v.modelName,
      available: d.available,
      cdi3: d.cdi3,
      fittedCount: d.fittedCount,
      roleCount: d.roleCount,
      roles: Object.keys(d.values || {}).length,
      applying: d.applying,
      holding: d.holding,
      checkedSamples: samples,
      faceSamples,
      missedSamples: missed,
      maxDiff: Number(maxDiff.toFixed(6)),
      worstRole,
      worstTolerance: worstRole ? tolOf(worstRole) : null,
      maxNormDiff: Number(worstNorm.toFixed(4)),
      maxTargetDiff: Number(maxTargetDiff.toFixed(6)),
      worstTargetRole,
      maxTargetNormDiff: Number(worstTargetNorm.toFixed(4)),
      rendered: before.length > 1000 && after.length > 1000,
      followed: worstNorm <= 1 && worstTargetNorm <= 1,
    };
  });

  run.key = model.key;
  runs.push(run);
  await page.screenshot({ path: 'test/shots/' + model.shot });

  check(run.kind === model.kind, `${model.key}: 模型运行时类型应为 ${model.kind}，实际 ${run.kind}`);
  check(run.available >= 40, `${model.key}: 自动映射参数数量异常（available=${run.available}）`);
  check(run.fittedCount >= 18, `${model.key}: 自动适配角色过少（fittedCount=${run.fittedCount}）`);
  check(run.roles >= 18, `${model.key}: 已写入角色过少（${run.roles}）`);
  check(run.faceSamples >= 10, `${model.key}: 有效人脸采样过少（${run.faceSamples}）`);
  check(run.applying === 'face', `${model.key}: 结束时映射未处于人脸保持状态（${run.applying}）`);
  check(run.followed === true, `${model.key}: 跟随失败 worst=${run.worstRole} maxDiff=${run.maxDiff} maxTargetDiff=${run.maxTargetDiff}(${run.worstTargetRole})`);
  check(run.rendered === true, `${model.key}: 模型未渲染`);
}

for (const e of errors) failures.push('page error: ' + e);
check(errors.length === 0, `页面错误：${errors.slice(0, 4).join(' | ')}`);

const followed = failures.length === 0;
console.log(JSON.stringify({ followed, runs, failures, errors: errors.slice(0, 8) }, null, 1));
await browser.close();
if (!followed) process.exit(1);
