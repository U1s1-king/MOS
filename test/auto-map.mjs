import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { buildParamMapping, fitRoleValue, normalizeParamId } from '../src/live2d.js';

// 自动映射验证：
// 1) Node 侧用合成参数表验证选参数/选范围/按范围适配（不依赖具体模型名）；
// 2) 浏览器里用 Haru（moc3，无 cdi3）与 Shizuku（moc2，PARAM_*）验证：
//    映射已建立、语义角色映射到模型真实存在的参数、自动适配范围生效、写回值在范围内且与 core 读回一致。
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.MOS_BASE || 'http://127.0.0.1:4173';
const FACE = path.resolve('test/assets/face1.y4m');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync('test/shots', { recursive: true });

const failures = [];
function check(cond, msg) {
  if (!cond) {
    failures.push(msg);
    console.error('FAIL: ' + msg);
  }
}

/* --------------------------- 1) 纯函数单元检查 --------------------------- */
const mk = (arr) => arr.map(([id, min, max, def]) => ({ id, min, max, default: def ?? 0 }));
const EXPECTED_ROLES = ['angleX', 'angleY', 'angleZ', 'eyeLOpen', 'eyeROpen', 'mouthOpen', 'mouthForm', 'browLY', 'browRY', 'browLForm', 'browRForm', 'eyeLSmile', 'eyeRSmile', 'eyeBallX', 'eyeBallY', 'bodyAngleX', 'bodyAngleY', 'bodyAngleZ', 'breath', 'cheek'];

check(normalizeParamId('PARAM_ANGLE_X') === 'paramanglex' && normalizeParamId('ParamAngleX') === 'paramanglex', '参数 ID 归一化应兼容 moc2/moc3 命名');

// Haru 风格：没有 ParamCheek，脸红在 ParamTere；嘴形默认 1；角度范围 ±30
const haruLike = mk([
  ['ParamAngleX', -30, 30, 0], ['ParamAngleY', -30, 30, 0], ['ParamAngleZ', -30, 30, 0],
  ['ParamEyeLOpen', 0, 2, 1], ['ParamEyeROpen', 0, 2, 1], ['ParamEyeLSmile', 0, 1, 0], ['ParamEyeRSmile', 0, 1, 0],
  ['ParamEyeBallX', -1, 1, 0], ['ParamEyeBallY', -1, 1, 0],
  ['ParamBrowLY', -1, 1, 0], ['ParamBrowRY', -1, 1, 0], ['ParamBrowLForm', -1, 1, 0], ['ParamBrowRForm', -1, 1, 0],
  ['ParamMouthForm', -1, 1, 1], ['ParamMouthOpenY', 0, 1, 0], ['ParamTere', 0, 1, 0],
  ['ParamBodyAngleX', -10, 10, 0], ['ParamBodyAngleY', -10, 10, 0], ['ParamBodyAngleZ', -10, 10, 0], ['ParamBreath', 0, 1, 0],
]);
const hm = buildParamMapping({
  catalog: haruLike,
  groups: [{ Name: 'EyeBlink', Ids: ['ParamEyeLOpen', 'ParamEyeROpen'] }, { Name: 'LipSync', Ids: ['ParamMouthOpenY'] }],
});
check(Object.keys(hm.roles).length === 20 && hm.skipped.length === 0, 'Haru 风格合成表应映射全部 20 个角色');
check(hm.roles.cheek === 'ParamTere', `Haru 风格应把 cheek 映射到 ParamTere，实际 ${hm.roles.cheek}`);
check(hm.fit.cheek.bounded === true && hm.fit.cheek.source === 'alias', 'Haru 风格 cheek 应使用有界别名并标记 source=alias');
check(hm.fit.eyeLOpen.source === 'group' && hm.roles.eyeLOpen === 'ParamEyeLOpen', 'EyeBlink Group 应优先决定眼睛参数');
check(hm.fit.angleX.range[0] === -30 && hm.fit.angleX.range[1] === 30 && hm.fit.angleX.bounded === true, 'Haru 风格角度应读取真实范围 ±30');
check(fitRoleValue('angleX', 99, hm.fit.angleX) === 30 && fitRoleValue('angleX', -99, hm.fit.angleX) === -30, '角度值应被适配/限制在参数范围内');
check(fitRoleValue('eyeLOpen', 1, hm.fit.eyeLOpen) === 1 && fitRoleValue('eyeLOpen', 0, hm.fit.eyeLOpen) === 0, '睁眼 1 应映射到默认睁眼值，闭眼 0 映射到 0');
check(fitRoleValue('mouthForm', 1, hm.fit.mouthForm) === 1 && fitRoleValue('mouthForm', -1, hm.fit.mouthForm) === -1 && fitRoleValue('mouthForm', 0, hm.fit.mouthForm) === 0, '嘴形应围绕参数 0 点双向适配');
check(fitRoleValue('mouthOpen', 0.5, hm.fit.mouthOpen) === 0.5 && fitRoleValue('mouthOpen', 5, hm.fit.mouthOpen) === 1, '嘴张开应适配到 [0,max] 并限幅');

// Shizuku 风格：PARAM_BODY_X(-1..1) 与 PARAM_BODY_ANGLE_X(无范围) 并存；PARAM_CHEEK 为无范围空参数，真实脸红是 PARAM_TERE；眼笑无范围
const shizLike = mk([
  ['PARAM_ANGLE_X', -60, 60, 0], ['PARAM_ANGLE_Y', -30, 30, 0], ['PARAM_ANGLE_Z', -30, 30, 0],
  ['PARAM_EYE_L_OPEN', -1, 2, 1], ['PARAM_EYE_R_OPEN', -1, 2, 1], ['PARAM_EYE_L_SMILE', -1000000, 1000000, 0], ['PARAM_EYE_R_SMILE', -1000000, 1000000, 0],
  ['PARAM_EYE_BALL_X', -1, 1, 0], ['PARAM_EYE_BALL_Y', -1, 1, 0],
  ['PARAM_BROW_L_Y', -1, 1, 0], ['PARAM_BROW_R_Y', -1, 1, 0], ['PARAM_BROW_L_FORM', -1, 1, 0], ['PARAM_BROW_R_FORM', -1, 1, 0],
  ['PARAM_MOUTH_OPEN_Y', 0, 2, 0], ['PARAM_MOUTH_FORM', -1, 1, 0], ['PARAM_TERE', 0, 1, 0.6], ['PARAM_CHEEK', -1000000, 1000000, 0],
  ['PARAM_BODY_X', -1, 1, 0], ['PARAM_BODY_Y', -1, 1, 0], ['PARAM_BODY_Z', -1, 1, 0],
  ['PARAM_BODY_ANGLE_X', -1000000, 1000000, 0], ['PARAM_BODY_ANGLE_Y', -1000000, 1000000, 0], ['PARAM_BODY_ANGLE_Z', -1000000, 1000000, 0],
  ['PARAM_BREATH', 0, 1, 0],
]);
const sm = buildParamMapping({ catalog: shizLike });
check(Object.keys(sm.roles).length === 20 && sm.skipped.length === 0, 'Shizuku 风格合成表应映射全部 20 个角色');
check(sm.roles.bodyAngleX === 'PARAM_BODY_X' && sm.fit.bodyAngleX.bounded && sm.fit.bodyAngleX.normalized, 'Shizuku 风格身体应选有界 PARAM_BODY_X 并按归一化范围适配');
check(sm.roles.cheek === 'PARAM_TERE' && sm.roles.cheek !== 'PARAM_CHEEK', 'Shizuku 风格 cheek 应避开无范围 PARAM_CHEEK，选 PARAM_TERE');
check(sm.fit.eyeLSmile.id === 'PARAM_EYE_L_SMILE' && sm.fit.eyeLSmile.bounded === false && sm.fit.eyeLSmile.range[0] === 0 && sm.fit.eyeLSmile.range[1] === 1, '无范围眼笑应回退到 [0,1] 名义范围');
check(fitRoleValue('bodyAngleX', -10, sm.fit.bodyAngleX) === -1 && fitRoleValue('bodyAngleX', 5, sm.fit.bodyAngleX) === 0.5, '归一化身体参数应按名义 ±10 度线性适配');
check(fitRoleValue('eyeLSmile', 2, sm.fit.eyeLSmile) === 1 && fitRoleValue('cheek', -1, sm.fit.cheek) === 0, '单向角色应限幅到 [0,1]');
check(fitRoleValue('mouthOpen', 0.5, sm.fit.mouthOpen) === 1, 'Shizuku 风格嘴张开应适配到 [0,2] 范围');

// moc2 变体风格：PARAM_MOUTH_FORM 无范围（未使用），实际嘴形是 PARAM_MOUTH_FORM_01(-1..1)
const mikLike = mk([
  ['PARAM_ANGLE_X', -30, 30, 0], ['PARAM_EYE_L_OPEN', 0, 1.5, 1], ['PARAM_EYE_R_OPEN', 0, 1.5, 1],
  ['PARAM_MOUTH_FORM', -1000000, 1000000, 0], ['PARAM_MOUTH_FORM_01', -1, 1, 1], ['PARAM_MOUTH_FORM_02', 0, 1, 0],
  ['PARAM_MOUTH_OPEN_Y', 0, 1, 0], ['PARAM_CHEEK', 0, 1, 0],
]);
const mm = buildParamMapping({ catalog: mikLike });
check(mm.roles.mouthForm === 'PARAM_MOUTH_FORM_01', `无范围 PARAM_MOUTH_FORM 应让位给有界 PARAM_MOUTH_FORM_01，实际 ${mm.roles.mouthForm}`);
check(mm.roles.cheek === 'PARAM_CHEEK', 'moc2 变体应使用有界 PARAM_CHEEK');
check(mm.skipped.some((s) => s.role === 'angleY') && !mm.roles.angleY, '缺失参数的角色应被记录到 skipped 且不写入');

// cdi3 名称兜底：自定义 ID 通过可读名称识别语义
const custom = mk([
  ['Param30', -30, 30, 0], ['Param31', 0, 1, 1], ['Param32', -1, 1, 0], ['Param33', -1, 1, 0], ['Param34', 0, 1, 0],
]);
const cdi3 = {
  ids: custom.map((p) => p.id),
  names: new Map([
    ['Param30', { name: '角度 X' }], ['Param31', { name: '左目　開閉' }],
    ['Param32', { name: '口　変形' }], ['Param33', { name: '照れ' }], ['Param34', { name: '呼吸' }],
  ]),
  groups: { LipSync: ['Param32'] },
};
const cm = buildParamMapping({ catalog: custom, cdi3 });
check(cm.roles.angleX === 'Param30' && cm.roles.eyeLOpen === 'Param31', 'cdi3 名称应能映射自定义角度/眼睛参数');
check(cm.roles.cheek === 'Param33' && cm.roles.breath === 'Param34', 'cdi3 名称应能映射自定义脸红/呼吸参数');
check(cm.roles.mouthOpen === 'Param32' && cm.fit.mouthOpen.source === 'group', 'LipSync Group 应覆盖嘴张开参数并标记 source=group');
check(cm.roles.mouthForm === 'Param32' && cm.fit.mouthForm.source === 'name', 'cdi3 名称应把「口 変形」映射到嘴形');

// 自定义命名 / 单眼通用 / 模糊别名：PARAM_EYE_OPEN_L、PARAM_MOUTH_OPEN、PARAM_BROW_UP_L、PARAM_EYE_SMILE_L 等
const aliasLike = mk([
  ['PARAM_EYE_OPEN_L', 0, 1, 1], ['PARAM_EYE_OPEN_R', 0, 1, 1],
  ['PARAM_EYE_SMILE_L', 0, 1, 0], ['PARAM_EYE_SMILE_R', 0, 1, 0],
  ['PARAM_MOUTH_OPEN', 0, 1, 0], ['PARAM_MOUTH_SHAPE', -1, 1, 0],
  ['PARAM_BROW_UP_L', -1, 1, 0], ['PARAM_BROW_UP_R', -1, 1, 0],
  ['PARAM_BROW_FORM_L', -1, 1, 0], ['PARAM_BROW_FORM_R', -1, 1, 0],
  ['PARAM_CHEEK_BLUSH', 0, 1, 0], ['PARAM_GAZE_X', -1, 1, 0], ['PARAM_GAZE_Y', -1, 1, 0],
]);
const am = buildParamMapping({ catalog: aliasLike });
check(am.roles.eyeLOpen === 'PARAM_EYE_OPEN_L' && am.roles.eyeROpen === 'PARAM_EYE_OPEN_R', `自定义 EYE_OPEN_L/R 应命中：${JSON.stringify(am.roles)}`);
check(am.roles.mouthOpen === 'PARAM_MOUTH_OPEN', `PARAM_MOUTH_OPEN 应命中嘴张开，实际 ${am.roles.mouthOpen}`);
check(am.roles.mouthForm === 'PARAM_MOUTH_SHAPE', `PARAM_MOUTH_SHAPE 应命中嘴形，实际 ${am.roles.mouthForm}`);
check(am.roles.browLY === 'PARAM_BROW_UP_L' && am.roles.browRY === 'PARAM_BROW_UP_R', `BROW_UP_L/R 应命中眉毛上下：${am.roles.browLY}/${am.roles.browRY}`);
check(am.roles.browLForm === 'PARAM_BROW_FORM_L' && am.roles.browRForm === 'PARAM_BROW_FORM_R', 'BROW_FORM_L/R 应命中眉形');
check(am.roles.eyeLSmile === 'PARAM_EYE_SMILE_L' && am.roles.eyeRSmile === 'PARAM_EYE_SMILE_R', 'EYE_SMILE_L/R 应命中眼笑');
check(am.roles.eyeBallX === 'PARAM_GAZE_X' && am.roles.eyeBallY === 'PARAM_GAZE_Y', 'GAZE_X/Y 应命中眼球');
check(am.roles.cheek === 'PARAM_CHEEK_BLUSH', 'CHEEK_BLUSH 应命中脸红');

// 单眼 / 通用参数兜底：只有一个 ParamEyeOpen / ParamEyeSmile / ParamBrowY 时，左右都映射到它
const genericLike = mk([
  ['ParamEyeOpen', 0, 1, 1], ['ParamEyeSmile', 0, 1, 0], ['ParamMouthOpen', 0, 1, 0],
  ['ParamBrowY', -1, 1, 0], ['ParamBrowForm', -1, 1, 0], ['ParamNotBlinkSmile', 0, 1, 0],
]);
const gm = buildParamMapping({ catalog: genericLike });
check(gm.roles.eyeLOpen === 'ParamEyeOpen' && gm.roles.eyeROpen === 'ParamEyeOpen', `通用 ParamEyeOpen 应同时映射左右眼：${gm.roles.eyeLOpen}/${gm.roles.eyeROpen}`);
check(gm.roles.eyeLSmile === 'ParamEyeSmile' && gm.roles.eyeRSmile === 'ParamEyeSmile', '通用 ParamEyeSmile 应同时映射左右眼笑');
check(gm.roles.mouthOpen === 'ParamMouthOpen', `通用 ParamMouthOpen 应命中嘴张开，实际 ${gm.roles.mouthOpen}`);
check(gm.roles.browLY === 'ParamBrowY' && gm.roles.browRY === 'ParamBrowY', '通用 ParamBrowY 应同时映射左右眉');

// blink 参数（0=睁眼，1=闭眼）：反向映射
const blinkLike = mk([
  ['PARAM_EYE_BLINK_L', 0, 1, 0], ['PARAM_EYE_BLINK_R', 0, 1, 0], ['PARAM_MOUTH_OPEN_Y', 0, 1, 0],
]);
const bm = buildParamMapping({ catalog: blinkLike });
check(bm.roles.eyeLOpen === 'PARAM_EYE_BLINK_L' && bm.roles.eyeROpen === 'PARAM_EYE_BLINK_R', 'blink 参数应能映射到眼开合');
check(bm.fit.eyeLOpen.inverted === true && bm.fit.eyeROpen.inverted === true, 'blink 参数应标记 inverted');
check(fitRoleValue('eyeLOpen', 1, bm.fit.eyeLOpen) === 0 && fitRoleValue('eyeLOpen', 0, bm.fit.eyeLOpen) === 1, 'blink 参数：睁眼 1 写 0、闭眼 0 写 1');

// 无范围的眼睛 / 嘴部参数（moc 未定义，只是动作 / 表情引用的运行时参数）：标记 weak，供状态栏提示
const weakLike = mk([
  ['PARAM_ANGLE_X', -30, 30, 0],
  ['PARAM_EYE_L_OPEN', -1000000, 1000000, 0], ['PARAM_EYE_R_OPEN', -1000000, 1000000, 0], ['PARAM_MOUTH_OPEN_Y', -1000000, 1000000, 0],
]);
const wm = buildParamMapping({ catalog: weakLike });
check(wm.roles.eyeLOpen === 'PARAM_EYE_L_OPEN' && wm.fit.eyeLOpen.bounded === false, '无范围眼参数应仍被映射但标记无范围');
check(Array.isArray(wm.weakEyeMouth) && wm.weakEyeMouth.length === 3, `无范围眼/嘴参数应进入 weakEyeMouth，实际 ${JSON.stringify(wm.weakEyeMouth)}`);
check(hm.weakEyeMouth.length === 0 && sm.weakEyeMouth.length === 0, 'Haru / Shizuku 的有界眼睛嘴部参数不应产生 weak 提示');

// cdi3 自定义英文名：eye_OC / mouth_OC / eye_LR / eye_TB / eyebrow_tb / eyebrow_rotation / bust_LR / bust_TB
const ocLike = [
  { id: 'Param7', min: 0, max: 1, default: 1, name: 'eye_OC' },
  { id: 'Param8', min: -1, max: 1, default: 0, name: 'eye_LR' },
  { id: 'Param9', min: -1, max: 1, default: 0, name: 'eye_TB' },
  { id: 'Param11', min: -1, max: 1, default: 0, name: 'eyebrow_tb' },
  { id: 'Param12', min: -1, max: 1, default: 0, name: 'eyebrow_rotation' },
  { id: 'Param17', min: 0, max: 1, default: 0, name: 'mouth_OC' },
  { id: 'Param4', min: -1, max: 1, default: 0, name: 'bust_TB' },
  { id: 'Param5', min: -1, max: 1, default: 0, name: 'bust_LR' },
  { id: 'Param25', min: 0, max: 1, default: 0, name: 'fx_breath' },
  { id: 'Param3', min: -1, max: 1, default: 0, name: 'top_body_shake' },
];
const om = buildParamMapping({ catalog: ocLike });
check(om.roles.eyeLOpen === 'Param7' && om.roles.eyeROpen === 'Param7', `eye_OC 应同时映射左右眼：${om.roles.eyeLOpen}/${om.roles.eyeROpen}`);
check(om.roles.mouthOpen === 'Param17', `mouth_OC 应映射嘴张开，实际 ${om.roles.mouthOpen}`);
check(om.roles.eyeBallX === 'Param8' && om.roles.eyeBallY === 'Param9', `eye_LR / eye_TB 应映射眼球：${om.roles.eyeBallX}/${om.roles.eyeBallY}`);
check(om.roles.browLY === 'Param11' && om.roles.browRY === 'Param11', `eyebrow_tb 应映射眉毛上下：${om.roles.browLY}/${om.roles.browRY}`);
check(om.roles.browLForm === 'Param12' && om.roles.browRForm === 'Param12', `eyebrow_rotation 应映射眉形：${om.roles.browLForm}/${om.roles.browRForm}`);
check(om.roles.bodyAngleX === 'Param5' && om.roles.bodyAngleY === 'Param4', `bust_LR / bust_TB 应映射身体：${om.roles.bodyAngleX}/${om.roles.bodyAngleY}`);
check(om.roles.breath === 'Param25', `fx_breath 应映射呼吸，实际 ${om.roles.breath}`);
check(om.weakEyeMouth.length === 0, 'OC 模型眼睛 / 嘴部为有界参数，不应标 weak');
check(fitRoleValue('eyeLOpen', 1, om.fit.eyeLOpen) === 1 && fitRoleValue('eyeLOpen', 0, om.fit.eyeLOpen) === 0, 'eye_OC 的睁 / 闭应映射到默认值 / 0');

/* --------------------------- 2) 浏览器端实测 --------------------------- */
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${FACE}`],
  defaultViewport: { width: 1600, height: 1000 },
});
const page = await browser.newPage();
const errors = [];
const benign = (t) => t.startsWith('INFO:') || t.includes('WebGL') || t.includes('OpenGL') || t.includes('ERR_FILE_NOT_FOUND') || t.includes('XNNPACK');
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !benign(m.text())) errors.push(m.text()); });

async function loadModel(url, kind, namePart) {
  await page.goto(BASE + '/?autostart=1&bridge=0&mode=face&page=1&model=' + encodeURIComponent(url), { waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.__ready === true', { timeout: 90000 });
  await page.waitForFunction('window.__demo.live2d.loaded === true', { timeout: 90000 });
  await page.waitForFunction((k) => window.__demo.live2d.instance?.kind === k, { timeout: 90000 }, kind);
  // 识别 Worker 首次加载模型（含 SwiftShader 回退）可能较慢，给足冷启动时间
  await page.waitForFunction('window.__demo.faces.length > 0', { timeout: 90000 });
  await sleep(1800);
}

// 采样：等两帧后读回 core 值，与 mappingDebug.values（钩子实际写入值）比较；跳过人脸短暂丢失的帧
async function sampleMapping() {
  return page.evaluate(async () => {
    const v = window.__demo.live2d.instance;
    const d = v.mappingDebug;
    const core = v.model.internalModel.coreModel;
    const get = (id) => { try { return v.kind === 4 ? core.getParameterValueById(id) : core.getParamFloat(id); } catch { return null; } };
    const read = {};
    for (const role of Object.keys(d.roles)) {
      const id = d.roles[role];
      if (!id) continue;
      read[role] = get(id);
    }
    return {
      kind: v.kind,
      name: v.modelName,
      status: document.getElementById('live2dStatus').textContent,
      autoFit: d.autoFit,
      available: d.available,
      parameterCount: d.parameterCount,
      cdi3: d.cdi3,
      fittedCount: d.fittedCount,
      roleCount: d.roleCount,
      skipped: d.skipped,
      groups: d.groups,
      roles: { ...d.roles },
      fit: JSON.parse(JSON.stringify(d.fit || {})),
      values: { ...(d.values || {}) },
      targets: { ...(d.targets || {}) },
      applying: d.applying,
      holding: d.holding,
      read,
      faces: window.__demo.faces.length,
    };
  });
}

function verifyMapping(label, s, expect) {
  check(s.autoFit === true, `${label}: 自动适配未启用`);
  check(s.fittedCount >= 18, `${label}: 自动适配角色过少（${s.fittedCount}）`);
  check(s.available >= expect.minAvailable, `${label}: 模型参数数量异常（available=${s.available}）`);
  for (const role of EXPECTED_ROLES) {
    check(!!s.roles[role], `${label}: 缺少语义角色 ${role}`);
    check(!!s.fit[role], `${label}: 缺少 ${role} 的适配信息`);
  }
  check(s.skipped.length === 0, `${label}: 有角色未映射（${JSON.stringify(s.skipped)}）`);
  let maxReadDiff = 0;
  let worstReadRole = '';
  for (const role of Object.keys(s.roles)) {
    const id = s.roles[role];
    const f = s.fit[role];
    const value = s.values[role];
    const read = s.read[role];
    check(!!f && f.id === id, `${label}: ${role} 的 fit.id 与 roles 不一致`);
    if (!f || value == null) continue;
    // 1) 写入值在模型真实范围（有界）或名义范围（无范围兜底）内
    check(value >= f.range[0] - 1e-6 && value <= f.range[1] + 1e-6, `${label}: ${role}=${value} 超出适配范围 [${f.range}]`);
    check(value >= f.min - 1e-6 && value <= f.max + 1e-6, `${label}: ${role}=${value} 超出参数范围 [${f.min},${f.max}]`);
    // 2) 读回值等于映射/适配后的目标
    const diff = Math.abs(read - value);
    if (diff > maxReadDiff) { maxReadDiff = diff; worstReadRole = role; }
    // 3) 有界参数确实使用了模型给出的范围，而不是固定常量
    if (f.bounded) {
      check(f.range[0] === f.min && f.range[1] === f.max, `${label}: ${role} 有界范围未采用模型 min/max`);
      check(f.range[0] < f.range[1], `${label}: ${role} 范围无效`);
    }
  }
  check(maxReadDiff <= 0.02, `${label}: 读回值与映射目标不一致（worst=${worstReadRole} diff=${maxReadDiff}）`);
  expect.extra(s);
  return { maxReadDiff, worstReadRole };
}

// --- Haru（moc3，无 cdi3）---
await loadModel('test/assets/live2d/haru/haru_greeter_t03.model3.json', 4, 'haru');
const haru = await sampleMapping();
const haruCheck = verifyMapping('haru', haru, {
  minAvailable: 40,
  extra: (s) => {
    check(s.kind === 4, 'haru: 应为 moc3');
    check(s.cdi3 === false, 'haru: 该模型没有 cdi3，应由 core 参数表驱动');
    check(s.roles.cheek === 'ParamTere', `haru: cheek 应映射到 ParamTere，实际 ${s.roles.cheek}`);
    check(s.fit.cheek.source === 'alias' && s.fit.cheek.bounded === true, 'haru: ParamTere 应为有界别名映射');
    check(s.fit.angleX.range[0] === -30 && s.fit.angleX.range[1] === 30, 'haru: 角度范围应为 ±30');
    check(s.fit.eyeLOpen.id === 'ParamEyeLOpen' && s.fit.eyeLOpen.source === 'group', 'haru: EyeBlink Group 应生效');
    check(s.fit.mouthOpen.id === 'ParamMouthOpenY' && s.fit.mouthOpen.source === 'group', 'haru: LipSync Group 应生效');
    check(s.groups.eyeBlink.length >= 2 && s.groups.lipSync.length >= 1, 'haru: 应记录 EyeBlink/LipSync 分组');
    check(/自动映射\s*20\s*个参数/.test(s.status), `haru: 状态栏应显示自动映射数量（${s.status}）`);
    check(s.values.mouthForm === 1 && s.values.angleX > -30 && s.values.angleX < 30, 'haru: 笑脸/头部目标值不合理');
  },
});
await page.screenshot({ path: 'test/shots/95-live2d-automap.png' });

// --- Shizuku（moc2，PARAM_* 命名，无 cdi3）---
await loadModel('test/assets/live2d/shizuku/shizuku.model.json', 2, 'shizuku');
const shiz = await sampleMapping();
const shizCheck = verifyMapping('shizuku', shiz, {
  minAvailable: 50,
  extra: (s) => {
    check(s.kind === 2, 'shizuku: 应为 moc2');
    check(s.roles.cheek === 'PARAM_TERE', `shizuku: cheek 应选有界 PARAM_TERE（避开空参数 PARAM_CHEEK），实际 ${s.roles.cheek}`);
    check(s.roles.bodyAngleX === 'PARAM_BODY_X' && s.fit.bodyAngleX.normalized === true, `shizuku: 身体应选有界 PARAM_BODY_X 并归一化适配，实际 ${s.roles.bodyAngleX}`);
    check(s.fit.bodyAngleX.range[0] === -1 && s.fit.bodyAngleX.range[1] === 1, 'shizuku: PARAM_BODY_X 范围应为 [-1,1]');
    check(s.fit.eyeLSmile.id === 'PARAM_EYE_L_SMILE' && s.fit.eyeLSmile.bounded === false, 'shizuku: 眼笑为无范围参数，应走兜底范围');
    check(s.fit.eyeLSmile.range[0] === 0 && s.fit.eyeLSmile.range[1] === 1, 'shizuku: 无范围眼笑应使用 [0,1] 兜底范围');
    check(s.fit.angleX.range[0] === -60 && s.fit.angleX.range[1] === 60, 'shizuku: PARAM_ANGLE_X 范围应为 ±60');
    check(s.fit.mouthOpen.range[1] === 2, 'shizuku: PARAM_MOUTH_OPEN_Y 范围应为 [0,2]');
    check(s.values.bodyAngleX >= -1 && s.values.bodyAngleX <= 1, 'shizuku: 归一化身体值应在 [-1,1] 内');
    check(Math.abs(s.values.mouthOpen - 0.232) < 0.01 || (s.values.mouthOpen >= 0 && s.values.mouthOpen <= 2), 'shizuku: 嘴张开应按 0..2 范围适配');
  },
});
await page.screenshot({ path: 'test/shots/95-live2d-automap-moc2.png' });

for (const e of errors) failures.push('page error: ' + e);
const ok = failures.length === 0;
console.log(JSON.stringify({
  ok,
  unit: { haruLike: Object.keys(hm.roles).length, shizukuLike: Object.keys(sm.roles).length, moc2Variant: Object.keys(mm.roles).length, custom: Object.keys(cm.roles).length },
  haru: { kind: haru.kind, available: haru.available, cdi3: haru.cdi3, fittedCount: haru.fittedCount, roles: haru.roles, cheek: haru.fit.cheek, maxReadDiff: haruCheck.maxReadDiff, worstReadRole: haruCheck.worstReadRole, values: haru.values, status: haru.status },
  shizuku: { kind: shiz.kind, available: shiz.available, cdi3: shiz.cdi3, fittedCount: shiz.fittedCount, roles: shiz.roles, body: shiz.fit.bodyAngleX, eyeSmile: shiz.fit.eyeLSmile, cheek: shiz.fit.cheek, maxReadDiff: shizCheck.maxReadDiff, worstReadRole: shizCheck.worstReadRole, values: shiz.values, status: shiz.status },
  failures,
  errors: errors.slice(0, 8),
}, null, 1));
await browser.close();
if (!ok) process.exit(1);
