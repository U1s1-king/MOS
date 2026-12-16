// Live2D 舞台：支持 Cubism 2 (.moc) 与 Cubism 3/4 (.moc3) 模型
// 模型文件夹只在本机浏览器读取：把 model JSON 中的相对路径替换成 Blob URL 后交给 pixi-live2d-display
// 只打包 Kalidokit（MIT），不再引入 three / three-vrm 等 VRM 依赖
import { Kalidokit } from '../vendor/kalidokit.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ASSET_RE = /\.(moc3?|png|jpe?g|webp|json|mp3|wav|ogg|motion3\.json|exp3\.json|physics3\.json|pose3\.json|cdi3\.json)$/i;

// 头部姿态：Kalidokit 的 head.x/y/z 分别是俯仰/左右/侧倾（角度值）。
// 摄像头预览默认镜像（CSS scaleX(-1)），因此原始画面里的左右/侧倾与用户看到的相反：
// 镜像时 yaw/roll 取正，关闭镜像（video.unmirrored）时翻转；pitch 不受镜像影响。
const HEAD_LIMIT = { yaw: 44, pitch: 34, roll: 34 };
const HOLD_MS = 900; // 人脸丢失后继续把映射值平滑回中并覆盖动作的时长

// One-Euro 自适应低通：静止时抑制抖动，快速运动时降低延迟
function filterAlpha(cutoff, dt) {
  const tau = 1 / (2 * Math.PI * Math.max(1e-6, cutoff));
  return 1 / (1 + tau / Math.max(1e-6, dt));
}

class OneEuro {
  constructor(minCutoff = 1.0, beta = 0.5, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;
    this.dx = 0;
    this.t = 0;
  }

  filter(value, t) {
    if (this.x === null) {
      this.x = value;
      this.dx = 0;
      this.t = t;
      return value;
    }
    const dt = Math.max(1e-3, t - this.t);
    this.t = t;
    const dx = (value - this.x) / dt;
    const aD = filterAlpha(this.dCutoff, dt);
    this.dx = aD * dx + (1 - aD) * this.dx;
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const a = filterAlpha(cutoff, dt);
    this.x = a * value + (1 - a) * this.x;
    return this.x;
  }
}

// ---------------------------------------------------------------------------
// 参数目录 / 语义角色自动映射 / 值域适配
//
// 思路：不针对某个模型硬编码，而是读取 Cubism core 的真实参数表（ID + min/max/default），
// 再用「归一化 ID → 别名 → cdi3 名称」匹配语义角色，最后把语义值适配到该参数的真实范围。
// 这样 moc2 的 PARAM_ANGLE_X、moc3 的 ParamAngleX、以及 cdi3 里自定义命名的参数都能命中；
// 模型没有给出范围（如 moc2 里 ±1000000 的哨兵值）时退回该角色的名义范围。
// ---------------------------------------------------------------------------

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// ParamAngleX / PARAM_ANGLE_X / param_angle_x 都归一为 paramanglex
export function normalizeParamId(id) {
  return String(id || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Cubism 2 对未定义范围的参数返回 [-1000000, 1000000]，视为「无有效范围」
function rangeIsBounded(min, max) {
  return isNum(min) && isNum(max) && max > min && (max - min) <= 1000 && Math.abs(min) < 1e5 && Math.abs(max) < 1e5;
}

function defaultForRole(role) {
  return role === 'eyeLOpen' || role === 'eyeROpen' ? 1 : 0;
}

// 语义角色：tokens 为归一化 ID（靠前者优先），names 仅用于 cdi3 中自定义 ID 的兜底匹配。
// mode: degrees=角度(度) / eyeOpen=0闭~1睁开 / positive=0~1 单向 / signed=-1~1 双向
// nominal 是该角色语义输入的名义范围，fallback 是模型没有有效范围时的兜底范围。
const ROLE_SPECS = {
  angleX: {
    tokens: ['paramanglex', 'anglex'],
    names: [/角度\s*[_xX]/, /angle\s*[_xX]/i, /yaw/i],
    mode: 'degrees', nominal: [-30, 30], fallback: [-30, 30],
    filter: { minCutoff: 2.4, beta: 0.75 },
  },
  angleY: {
    tokens: ['paramangley', 'angley'],
    names: [/角度\s*[_yY]/, /angle\s*[_yY]/i, /pitch/i],
    mode: 'degrees', nominal: [-30, 30], fallback: [-30, 30],
    filter: { minCutoff: 2.4, beta: 0.75 },
  },
  angleZ: {
    tokens: ['paramanglez', 'anglez'],
    names: [/角度\s*[_zZ]/, /angle\s*[_zZ]/i, /roll/i],
    mode: 'degrees', nominal: [-30, 30], fallback: [-30, 30],
    filter: { minCutoff: 2.4, beta: 0.75 },
  },
  eyeLOpen: {
    tokens: ['parameyelopen', 'eyelopen', 'eyeleftopen'],
    names: [/(左目|左眼|left\s*eye).*(開閉|开闭|open)/i, /eye\s*_?l.*open/i],
    mode: 'eyeOpen', fallback: [0, 1],
    filter: { minCutoff: 2.8, beta: 0.6 },
  },
  eyeROpen: {
    tokens: ['parameyeropen', 'eyeropen', 'eyerightopen'],
    names: [/(右目|右眼|right\s*eye).*(開閉|开闭|open)/i, /eye\s*_?r.*open/i],
    mode: 'eyeOpen', fallback: [0, 1],
    filter: { minCutoff: 2.8, beta: 0.6 },
  },
  mouthOpen: {
    tokens: ['parammouthopeny', 'parammouthopen', 'mouthopeny', 'mouthopen'],
    names: [/(口|嘴|mouth).*(開閉|开闭|open)/i],
    mode: 'positive', fallback: [0, 1],
    filter: { minCutoff: 3.2, beta: 0.9 },
  },
  // 有些 moc2 同时存在 PARAM_MOUTH_FORM（无范围）与 PARAM_MOUTH_FORM_01（-1..1，实际被动作/表情使用），
  // 通过「有界优先」会自动选到真正生效的那个。
  mouthForm: {
    tokens: ['parammouthform', 'parammouthform01', 'parammouthform1', 'parammouthform02', 'parammouthform2', 'mouthform'],
    names: [/(口|嘴|mouth).*(変形|变形|形状|form)/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.2, beta: 0.5 },
  },
  browLY: {
    tokens: ['parambrowly', 'browly'],
    names: [/(左眉|left\s*brow).*(上下|y\b)/i, /brow\s*_?l.*y/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.0, beta: 0.45 },
  },
  browRY: {
    tokens: ['parambrowry', 'browry'],
    names: [/(右眉|right\s*brow).*(上下|y\b)/i, /brow\s*_?r.*y/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.0, beta: 0.45 },
  },
  browLForm: {
    tokens: ['parambrowlform', 'browlform'],
    names: [/(左眉|left\s*brow).*(変形|变形|form)/i, /brow\s*_?l.*form/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.0, beta: 0.45 },
  },
  browRForm: {
    tokens: ['parambrowrform', 'browrform'],
    names: [/(右眉|right\s*brow).*(変形|变形|form)/i, /brow\s*_?r.*form/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.0, beta: 0.45 },
  },
  eyeLSmile: {
    tokens: ['parameyelsmile', 'eyelsmile'],
    names: [/(左目|左眼|left\s*eye).*(笑|smile)/i, /eye\s*_?l.*smile/i],
    mode: 'positive', fallback: [0, 1],
    filter: { minCutoff: 2.0, beta: 0.45 },
  },
  eyeRSmile: {
    tokens: ['parameyersmile', 'eyersmile'],
    names: [/(右目|右眼|right\s*eye).*(笑|smile)/i, /eye\s*_?r.*smile/i],
    mode: 'positive', fallback: [0, 1],
    filter: { minCutoff: 2.0, beta: 0.45 },
  },
  eyeBallX: {
    tokens: ['parameyeballx', 'eyeballx'],
    names: [/(目玉|瞳孔|眼球|eye\s*ball|gaze).*(x|左右)/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.4, beta: 0.6 },
  },
  eyeBallY: {
    tokens: ['parameyebally', 'eyebally'],
    names: [/(目玉|瞳孔|眼球|eye\s*ball|gaze).*(y|上下)/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.4, beta: 0.6 },
  },
  // 优先标准 ParamBodyAngleX / PARAM_BODY_ANGLE_X；有的 moc2（如 Shizuku）把身体摆动放在
  // 有界的 PARAM_BODY_X/Y/Z 上，而 PARAM_BODY_ANGLE_* 是无范围的老参数，靠有界优先自动选前者。
  bodyAngleX: {
    tokens: ['parambodyanglex', 'bodyanglex', 'parambodyx', 'bodyx'],
    names: [/(体|身体|body).*(回転|旋转|角度).*x/i, /body\s*_?angle.*x/i],
    mode: 'degrees', nominal: [-10, 10], fallback: [-10, 10],
    filter: { minCutoff: 1.5, beta: 0.4 },
  },
  bodyAngleY: {
    tokens: ['parambodyangley', 'bodyangley', 'parambodyy', 'bodyy'],
    names: [/(体|身体|body).*(回転|旋转|角度).*y/i, /body\s*_?angle.*y/i],
    mode: 'degrees', nominal: [-10, 10], fallback: [-10, 10],
    filter: { minCutoff: 1.5, beta: 0.4 },
  },
  bodyAngleZ: {
    tokens: ['parambodyanglez', 'bodyanglez', 'parambodyz', 'bodyz'],
    names: [/(体|身体|body).*(回転|旋转|角度).*z/i, /body\s*_?angle.*z/i],
    mode: 'degrees', nominal: [-10, 10], fallback: [-10, 10],
    filter: { minCutoff: 1.5, beta: 0.4 },
  },
  breath: {
    tokens: ['parambreath', 'breath'],
    names: [/呼吸|breath/i],
    mode: 'positive', fallback: [0, 1],
    filter: { minCutoff: 0.8, beta: 0.1 },
  },
  // 脸红：Haru 用 ParamTere，Shizuku 用 PARAM_TERE（PARAM_CHEEK 是无范围空参数），
  // 其他模型用 ParamCheek / PARAM_CHEEK / ParamCheek2。
  cheek: {
    tokens: ['paramcheek', 'paramtere', 'paramcheek2', 'paramtere2', 'cheek', 'tere'],
    names: [/照れ|脸红|腮红|红晕|cheek|blush/i],
    mode: 'positive', fallback: [0, 1],
    filter: { minCutoff: 1.6, beta: 0.4 },
  },
};

// Cubism 2 的 _$pb 只列出 moc 自带的参数；动作/表情额外引用的参数要到用到时才登记。
// 这里用标准 Cubism 2 命名探测一次，保证加载完成时自动映射就能拿到眼笑、嘴形等参数。
// 未在 moc 中定义的 ID 也能被 core 接受（写入无视觉效果），映射时由「有界优先」避开空参数。
const CUBISM2_PROBE_IDS = [
  'PARAM_ANGLE_X', 'PARAM_ANGLE_Y', 'PARAM_ANGLE_Z',
  'PARAM_EYE_L_OPEN', 'PARAM_EYE_R_OPEN', 'PARAM_EYE_L_SMILE', 'PARAM_EYE_R_SMILE',
  'PARAM_EYE_BALL_X', 'PARAM_EYE_BALL_Y',
  'PARAM_MOUTH_OPEN_Y', 'PARAM_MOUTH_FORM', 'PARAM_MOUTH_FORM_01', 'PARAM_MOUTH_FORM_02',
  'PARAM_BROW_L_Y', 'PARAM_BROW_R_Y', 'PARAM_BROW_L_FORM', 'PARAM_BROW_R_FORM',
  'PARAM_BODY_X', 'PARAM_BODY_Y', 'PARAM_BODY_Z',
  'PARAM_BODY_ANGLE_X', 'PARAM_BODY_ANGLE_Y', 'PARAM_BODY_ANGLE_Z',
  'PARAM_BREATH', 'PARAM_CHEEK', 'PARAM_CHEEK2', 'PARAM_TERE',
];

function makeFit(role, p, source) {
  const spec = ROLE_SPECS[role] || {};
  const bounded = rangeIsBounded(p.min, p.max);
  const range = bounded ? [p.min, p.max] : (spec.fallback ? spec.fallback.slice() : [-1, 1]);
  const normalized = spec.mode === 'degrees' && bounded
    && Math.max(Math.abs(p.min), Math.abs(p.max)) <= 2.5
    && (p.max - p.min) <= 5;
  let def = isNum(p.default) ? p.default : defaultForRole(role);
  if (!isNum(def)) def = clamp(0, range[0], range[1]);
  def = clamp(def, range[0], range[1]);
  return {
    id: p.id,
    min: isNum(p.min) ? p.min : range[0],
    max: isNum(p.max) ? p.max : range[1],
    range,
    bounded,
    normalized,
    default: def,
    nominal: spec.nominal ? spec.nominal.slice() : null,
    mode: spec.mode || 'signed',
    source: source || 'id',
    name: p.name || '',
    probed: !!p.probed,
  };
}

// 读取 Cubism core 的真实参数表（ID + 范围 + 默认值）
export function readParamCatalog(kind, core) {
  const out = [];
  if (!core) return out;
  if (kind === 4) {
    let ids = Array.isArray(core._parameterIds) ? core._parameterIds : null;
    if (!ids) { try { ids = core.getModel?.()?.parameters?.ids; } catch {} }
    if (!ids) { try { ids = core._model?.parameters?.ids; } catch {} }
    let count = 0;
    try { count = typeof core.getParameterCount === 'function' ? core.getParameterCount() : (ids ? ids.length : 0); } catch {}
    for (let i = 0; i < count; i++) {
      const id = ids && ids[i];
      if (!id) continue;
      let min = NaN, max = NaN, def = NaN;
      try { min = core.getParameterMinimumValue(i); } catch {}
      try { max = core.getParameterMaximumValue(i); } catch {}
      try { def = core.getParameterDefaultValue(i); } catch {}
      out.push({ id: String(id), min, max, default: def });
    }
    return out;
  }
  // Cubism 2：参数表在 ModelContext 的 _$pb 数组（每项只有 id），范围与当前值用 ctx 方法读取。
  // 模型刚加载、还没被主循环 update 过时读取，当前值即 moc 的默认值。
  let ctx = null;
  try { ctx = typeof core.getModelContext === 'function' ? core.getModelContext() : null; } catch {}
  const defs = ctx && Array.isArray(ctx._$pb) ? ctx._$pb : null;
  if (defs) {
    const seen = new Set();
    const pushEntry = (i, id, probed) => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      let min = NaN, max = NaN, val = NaN;
      try { min = ctx.getParamMin(i); } catch {}
      try { max = ctx.getParamMax(i); } catch {}
      try { val = ctx.getParamFloat(i); } catch { try { val = core.getParamFloat(id); } catch {} }
      out.push({ id: String(id), min, max, default: val, probed: !!probed });
    };
    for (let i = 0; i < defs.length; i++) {
      const d = defs[i];
      const id = typeof d === 'string' ? d : (d && d.id);
      if (id) pushEntry(i, id, false);
    }
    if (typeof ctx.getParamIndex === 'function') {
      for (const id of CUBISM2_PROBE_IDS) {
        if (seen.has(id)) continue;
        let idx = -1;
        try { idx = ctx.getParamIndex(id); } catch { idx = -1; }
        if (idx >= 0) pushEntry(idx, id, true);
      }
    }
    return out;
  }
  return out;
}

// 解析 cdi3.json：参数 ID → 可读名称，以及 ParameterGroups
export function parseCdi3(info) {
  if (!info || typeof info !== 'object') return null;
  const names = new Map();
  const ids = [];
  for (const p of Array.isArray(info.Parameters) ? info.Parameters : []) {
    if (!p || !p.Id) continue;
    ids.push(p.Id);
    names.set(p.Id, { name: p.Name || '', group: p.GroupId || '' });
  }
  const groups = {};
  for (const g of Array.isArray(info.ParameterGroups) ? info.ParameterGroups : []) {
    if (!g || !Array.isArray(g.Ids)) continue;
    const key = g.Name || g.Id || '';
    if (key) groups[key] = g.Ids.slice();
  }
  return { ids, names, groups };
}

// 自动建立语义角色 → 模型参数的映射。
// 返回 { roles, fit, skipped, available, groups }，其中 fit[role] 带真实范围/默认值/适配方式。
export function buildParamMapping({ catalog, groups, cdi3, availableParams } = {}) {
  const entries = [];
  const byId = new Map();
  const nameByKey = new Map();
  if (cdi3 && cdi3.names) {
    for (const [id, meta] of cdi3.names) nameByKey.set(normalizeParamId(id), meta);
  }
  const add = (p) => {
    if (!p || !p.id || byId.has(p.id)) return;
    const meta = (cdi3 && cdi3.names && cdi3.names.get(p.id)) || nameByKey.get(normalizeParamId(p.id)) || null;
    const entry = {
      id: String(p.id),
      min: isNum(p.min) ? p.min : NaN,
      max: isNum(p.max) ? p.max : NaN,
      default: isNum(p.default) ? p.default : NaN,
      name: (meta && meta.name) || p.name || '',
      groupId: (meta && meta.group) || p.groupId || '',
    };
    byId.set(entry.id, entry);
    entries.push(entry);
  };
  for (const p of Array.isArray(catalog) ? catalog : []) add(p);
  if (!entries.length) {
    const ids = (cdi3 && cdi3.ids && cdi3.ids.length)
      ? cdi3.ids
      : (Array.isArray(availableParams) ? availableParams : []);
    for (const id of ids) add({ id, min: NaN, max: NaN, default: NaN });
  }

  const roles = {};
  const fit = {};
  const skipped = [];
  const setRole = (role, id, source) => {
    if (!id || !byId.has(id)) return false;
    roles[role] = id;
    fit[role] = makeFit(role, byId.get(id), source);
    const idx = skipped.findIndex((s) => s.role === role);
    if (idx >= 0) skipped.splice(idx, 1);
    return true;
  };

  // 1) 按 ID / cdi3 名称选最优参数；有界范围优先（避免选到无范围的空参数）
  for (const role of Object.keys(ROLE_SPECS)) {
    const spec = ROLE_SPECS[role];
    let best = null;
    for (const p of entries) {
      const key = normalizeParamId(p.id);
      const tokenIdx = spec.tokens.indexOf(key);
      let base = 0;
      let source = '';
      if (tokenIdx >= 0) {
        base = 100 - tokenIdx * 3;
        source = tokenIdx === 0 ? 'id' : 'alias';
      } else if (p.name && spec.names && spec.names.some((re) => re.test(p.name))) {
        base = 70;
        source = 'name';
      } else {
        continue;
      }
      const bounded = rangeIsBounded(p.min, p.max);
      // 有界 +12；同分时 moc 自带参数优先（探测补出来的参数次之）、标准 ID 优先、再按候选顺序
      const score = base + (bounded ? 12 : 0) + (source === 'id' ? 0.6 : source === 'alias' ? 0.3 : 0.1)
        - tokenIdx * 0.01 - (p.probed ? 0.4 : 0);
      if (!best || score > best.score) best = { p, score, source };
    }
    if (best) setRole(role, best.p.id, best.source);
    else skipped.push({ role, reason: 'no matching parameter' });
  }

  // 2) 模型 Groups（EyeBlink / LipSync）优先级最高，兼容自定义参数名
  const findGroup = (re) => {
    if (Array.isArray(groups)) {
      const g = groups.find((x) => x && Array.isArray(x.Ids) && re.test(String(x.Name || '')));
      if (g) return g.Ids;
    }
    if (cdi3 && cdi3.groups) {
      for (const [name, ids] of Object.entries(cdi3.groups)) {
        if (re.test(name) && Array.isArray(ids)) return ids;
      }
    }
    return null;
  };
  const eyeIds = findGroup(/eye.*blink/i);
  let eyeGroupIds = [];
  if (eyeIds) {
    const valid = eyeIds.filter((id) => byId.has(id));
    if (valid.length) {
      eyeGroupIds = valid;
      let left = valid.find((id) => normalizeParamId(id).includes('eyel')) || valid[0];
      let right = valid.find((id) => normalizeParamId(id).includes('eyer') && id !== left) || valid.find((id) => id !== left) || left;
      setRole('eyeLOpen', left, 'group');
      setRole('eyeROpen', right, 'group');
    }
  }
  const lipIds = findGroup(/lip.*sync/i);
  let lipGroupIds = [];
  if (lipIds) {
    const valid = lipIds.filter((id) => byId.has(id));
    if (valid.length) {
      lipGroupIds = valid;
      setRole('mouthOpen', valid[0], 'group');
    }
  }

  return {
    roles,
    fit,
    skipped,
    available: entries.length,
    groups: { eyeBlink: eyeGroupIds, lipSync: lipGroupIds },
  };
}

// 把语义值适配到具体参数范围：
// - degrees：角度/身体角度；若模型用 ±1 这类归一化范围则按名义范围线性映射，否则直接按度 clamp
// - eyeOpen：0=闭眼，1=模型默认睁眼值
// - positive：0~1 单向（嘴张开、眼笑、脸红、呼吸）
// - signed：-1~1 双向（嘴形、眉毛、视线），0 锚定参数范围的 0 点
export function fitRoleValue(role, raw, meta) {
  if (!meta || !Array.isArray(meta.range)) return isNum(raw) ? raw : 0;
  const [min, max] = meta.range;
  const v = isNum(raw) ? raw : 0;
  if (meta.mode === 'degrees') {
    if (meta.normalized && meta.nominal) {
      const [a, b] = meta.nominal;
      const u = clamp((v - a) / (b - a), 0, 1);
      return clamp(min + u * (max - min), min, max);
    }
    return clamp(v, min, max);
  }
  if (meta.mode === 'eyeOpen') {
    const closed = clamp(0, min, max);
    let open = clamp(meta.default, min, max);
    if (!(open > closed)) open = max;
    return clamp(closed + (open - closed) * clamp(v, 0, 1), min, max);
  }
  if (meta.mode === 'positive') {
    const base = clamp(0, min, max);
    return clamp(base + (max - base) * clamp(v, 0, 1), min, max);
  }
  if (meta.mode === 'signed') {
    const base = clamp(0, min, max);
    const u = clamp(v, -1, 1);
    const target = u >= 0 ? base + (max - base) * u : base - (base - min) * (-u);
    return clamp(target, min, max);
  }
  return clamp(v, min, max);
}

// 克隆 478 点关键点，避免 Kalidokit 在 mediapipe 模式下把像素缩放写回共享数组
function cloneLandmarks(lm) {
  if (!lm || !lm.length) return null;
  const out = new Array(lm.length);
  for (let i = 0; i < lm.length; i++) {
    const p = lm[i];
    if (!p || !isNum(p.x) || !isNum(p.y)) return null;
    out[i] = { x: p.x, y: p.y, z: isNum(p.z) ? p.z : 0 };
  }
  return out;
}

// 镜像预览时左右/侧倾取正；关闭镜像时翻转（俯仰不受影响）
function headSigns(video) {
  const unmirrored = !!(video && video.classList && video.classList.contains('unmirrored'));
  return unmirrored ? { yaw: -1, pitch: 1, roll: -1 } : { yaw: 1, pitch: 1, roll: 1 };
}

// Kalidokit 失败（关键点缺失/异常）时的几何兜底：返回与 Kalidokit 相同符号约定的角度（度）
function estimateHeadFallback(lm) {
  const p = (i) => (lm && lm[i]) || null;
  const nose = p(1), cheekL = p(234), cheekR = p(454), chin = p(152), eyeL = p(33), eyeR = p(263);
  if (!nose || !cheekL || !cheekR || !chin || !eyeL || !eyeR) return { x: 0, y: 0, z: 0 };
  const faceW = Math.hypot(cheekR.x - cheekL.x, cheekR.y - cheekL.y) || 0.1;
  const midX = (cheekL.x + cheekR.x) / 2;
  // 原始画面中脸朝画面左（x<0）时 Kalidokit 的 head.y 为正
  const yaw = -((nose.x - midX) / faceW) * 90;
  const eyeY = (eyeL.y + eyeR.y) / 2;
  const faceH = Math.max(0.05, chin.y - eyeY);
  // 低头时鼻子相对眼线更靠近下巴（ratio 变大），Kalidokit 的 head.x 为负
  const pitch = -(((nose.y - eyeY) / faceH) - 0.42) * 90;
  // 画面里头顶朝右（顺时针）时 Kalidokit 的 head.z 为负
  const roll = -Math.atan2(eyeR.y - eyeL.y, eyeR.x - eyeL.x) * 180 / Math.PI;
  return {
    x: clamp(pitch, -HEAD_LIMIT.pitch, HEAD_LIMIT.pitch),
    y: clamp(yaw, -HEAD_LIMIT.yaw, HEAD_LIMIT.yaw),
    z: clamp(roll, -HEAD_LIMIT.roll, HEAD_LIMIT.roll),
  };
}

function loadScript(src, id) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.id = id;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`无法加载 Live2D 运行库：${src}`));
    document.head.appendChild(s);
  });
}

function dirname(p) {
  const i = p.lastIndexOf('/');
  return i >= 0 ? p.slice(0, i) : '';
}

function normalizePath(p) {
  const parts = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function mimeOf(name) {
  const n = name.toLowerCase();
  if (n.endsWith('.json')) return 'application/json';
  if (n.endsWith('.png')) return 'image/png';
  if (n.endsWith('.jpg') || n.endsWith('.jpeg')) return 'image/jpeg';
  if (n.endsWith('.webp')) return 'image/webp';
  if (n.endsWith('.mp3')) return 'audio/mpeg';
  if (n.endsWith('.wav')) return 'audio/wav';
  if (n.endsWith('.ogg')) return 'audio/ogg';
  return 'application/octet-stream';
}

function filePath(f) {
  return normalizePath(f.relPath || f.webkitRelativePath || f.name);
}

async function patchJson(obj, baseDir, fileMap, urls) {
  async function walk(v) {
    if (typeof v === 'string') {
      if (!ASSET_RE.test(v) || /^(https?:|data:|blob:)/i.test(v)) return v;
      const rel = normalizePath(baseDir ? `${baseDir}/${v}` : v);
      const file = fileMap.get(rel);
      if (!file) return v;
      if (!urls.has(rel)) {
        urls.set(rel, URL.createObjectURL(new Blob([file], { type: mimeOf(rel) })));
      }
      return urls.get(rel);
    }
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) v[i] = await walk(v[i]);
      return v;
    }
    if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) v[k] = await walk(v[k]);
      return v;
    }
    return v;
  }
  return walk(obj);
}

export class Live2DView {
  constructor(canvas, container) {
    this.canvas = canvas;
    this.container = container;
    this.app = null;
    this.model = null;
    this.runtime = null;
    this.kind = 0;
    this.exprNames = [];
    this.motionGroups = [];
    this.modelName = '';
    this.urls = [];
    this.idleTimer = 0;
    this.natural = { w: 1, h: 1 };
    this.onStatus = () => {};
    this.paramMap = {};
    this.availableParams = null;
    this._catalog = [];
    this.filters = new Map();
    this._lastUpdate = 0;
    this.mappingDebug = {
      roles: {}, available: null, values: {}, targets: {}, fit: {},
      skipped: [], fittedCount: 0, roleCount: 0, autoFit: true,
      parameterCount: 0, applying: 'none', holding: false,
      cdi3: false, groups: { eyeBlink: [], lipSync: [] },
    };
    this.active = false;
    this._lastModelT = 0;
    this._lastFace = null;
    this._lastFaceAt = 0;
    // 头部姿态（度，已按镜像方向修正）与 Kalidokit 兜底值
    this._headPose = { yaw: 0, pitch: 0, roll: 0 };
    this._eyeOpen = { l: 1, r: 1 };
    this._rigFallback = { jaw: 0, mouthForm: 0, browUp: 0, gazeX: 0, gazeY: 0 };
    // 映射覆盖：人脸在场（或刚丢失的 HOLD_MS 内）时在 afterMotionUpdate 写回参数，
    // 压过动作/自动眨眼/呼吸/焦点；表情仍在之后叠加，不受影响。
    this._faceHoldUntil = 0;
    this._faceHoldActive = false;
    this._holdSaved = null;
    this._applyMode = 'none';
    this._pendingValues = null;
    this._pendingTargets = null;
    this._hookedModel = null;
    this._hook = null;
  }

  // 释放当前模型占用的 Blob URL（文件夹加载的模型会为每个资源建一个 URL）
  _clearUrls() {
    for (const u of this.urls) {
      try { URL.revokeObjectURL(u); } catch {}
    }
    this.urls = [];
  }

  // 页面切换时暂停 / 恢复渲染与待机动作，离开 Live2D 页后不再空转 WebGL
  setActive(active) {
    this.active = !!active;
    if (!this.app) return;
    if (this.active) {
      try { this.app.ticker.start(); } catch {}
      if (this.model) this._startIdle();
    } else {
      try { this.app.ticker.stop(); } catch {}
      clearInterval(this.idleTimer);
      this.idleTimer = 0;
    }
  }

  _disposeApp() {
    clearInterval(this.idleTimer);
    this.idleTimer = 0;
    this._setFaceHold(false);
    this._detachHook();
    if (this.model) {
      try { this.app.stage.removeChild(this.model); } catch {}
      try { this.model.destroy({ texture: true, baseTexture: true }); } catch { try { this.model.destroy(); } catch {} }
      this.model = null;
    }
    this._applyMode = 'none';
    this._pendingValues = null;
    this._pendingTargets = null;
    this._clearUrls();
    if (this.app) {
      try { this.app.destroy(true, { children: true, texture: true, baseTexture: true }); } catch {}
      this.app = null;
    }
  }

  async _ensureRuntime(kind) {
    if (this.runtime && this.kind === kind && this.app) return this.runtime;
    if (this.kind && this.kind !== kind) {
      this._disposeApp();
      this.runtime = null;
    }
    const coreId = kind === 4 ? 'l2d-core-cubism4' : 'l2d-core-cubism2';
    let mod;
    try {
      if (!document.getElementById(coreId)) {
        await loadScript(kind === 4 ? './vendor/live2d/live2dcubismcore.min.js' : './vendor/live2d/live2d.min.js', coreId);
      }
      mod = await import(kind === 4 ? '../vendor/live2d4.js' : '../vendor/live2d2.js');
    } catch (err) {
      throw new Error('Live2D 运行时未就绪：请按 docs/LIVE2D_SETUP.md 在本机放置 vendor/live2d/ 与 vendor/live2d4.js / vendor/live2d2.js（这些 Live2D 资产不随仓库分发）');
    }
    const { PIXI } = mod;
    // 每次重建应用都用一块新 canvas，避免旧 WebGL 上下文冲突；旧 canvas 已被销毁移除时直接挂到容器里
    {
      const fresh = document.createElement('canvas');
      fresh.id = 'live2dCanvas';
      fresh.style.width = '100%';
      fresh.style.height = '100%';
      fresh.style.display = 'block';
      if (this.canvas && this.canvas.parentElement) this.canvas.replaceWith(fresh);
      else this.container.appendChild(fresh);
      this.canvas = fresh;
    }
    const rect = this.container.getBoundingClientRect();
    const app = new PIXI.Application({
      view: this.canvas,
      width: Math.max(1, Math.floor(rect.width || 800)),
      height: Math.max(1, Math.floor(rect.height || 600)),
      backgroundAlpha: 0,
      antialias: true,
      autoStart: true,
    });
    this.app = app;
    this.runtime = mod;
    this.kind = kind;
    return mod;
  }

  fit() {
    if (!this.app || !this.model) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width || 800));
    const h = Math.max(1, Math.floor(rect.height || 600));
    this.app.renderer.resize(w, h);
    const { w: nw, h: nh } = this.natural;
    const scale = Math.min(w / nw, h / nh) * 0.98;
    this.model.scale.set(scale);
    this.model.anchor.set(0.5, 0.5);
    this.model.x = w * 0.5;
    this.model.y = h * 0.52;
    this.stageSize = { w, h };
  }

  resize() {
    if (!this.app) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width || 800));
    const h = Math.max(1, Math.floor(rect.height || 600));
    this.app.renderer.resize(w, h);
    this.fit();
  }

  async loadModel({ url, files, kind, name, expressions, motions, revoke, displayInfoUrl, groups, availableParams, cdi3 }) {
    this.onStatus(kind === 4 ? '正在加载 Cubism 3/4 运行时…' : '正在加载 Cubism 2 运行时…');
    const mod = await this._ensureRuntime(kind);
    this.onStatus('正在解析模型…');
    let model;
    try {
      // autoUpdate: false —— 模型由主循环按帧驱动，后台不注册共享 Ticker
      // 文件夹来源直接使用库自带的 File 加载器：它会按相对路径建立并回收 Blob URL，
      // 避免把 Blob URL 写进 model JSON 后又被库的 URL 解析器改坏。
      const source = files && files.length ? files : url;
      model = await mod.Live2DModel.from(source, { autoInteract: false, autoUpdate: false });
    } catch (err) {
      if (revoke) for (const u of revoke) { try { URL.revokeObjectURL(u); } catch {} }
      throw err;
    }
    // 关键：在模型加入舞台（第一次 update）之前同步读取参数目录。
    // moc3 的默认值来自 core.getParameterDefaultValue；moc2 的默认值即当前值（尚未被动作改写）。
    const catalog = readParamCatalog(kind, model.internalModel && model.internalModel.coreModel);
    this._setFaceHold(false);
    this._detachHook();
    if (this.model) {
      try { this.app.stage.removeChild(this.model); } catch {}
      try { this.model.destroy({ texture: true, baseTexture: true }); } catch { try { this.model.destroy(); } catch {} }
    }
    this._clearUrls();
    this.model = model;
    this.modelName = name || 'Live2D';
    this.exprNames = expressions || [];
    this.motionGroups = motions || [];
    model.anchor.set(0.5, 0.5);
    model.x = 0;
    model.y = 0;
    this.app.stage.addChild(model);
    this.natural = { w: Math.max(1, model.width), h: Math.max(1, model.height) };
    this.fit();
    this.urls = revoke ? [...revoke] : [];

    // 自动映射：core 参数目录（ID + 范围 + 默认值）+ cdi3 名称 + Groups
    let cdi3Info = cdi3 || null;
    if (!cdi3Info && displayInfoUrl) {
      try {
        const infoRes = await fetch(displayInfoUrl);
        const info = await infoRes.json();
        cdi3Info = parseCdi3(info);
      } catch {}
    }
    if (!cdi3Info && availableParams && availableParams.length) {
      // 只有 cdi3 参数 ID 列表时也保留下来，供 core 目录缺失时兜底
      cdi3Info = { ids: availableParams.slice(), names: new Map(), groups: {} };
    }
    this._catalog = catalog;
    const mapping = buildParamMapping({ catalog, groups, cdi3: cdi3Info, availableParams });
    this.paramMap = mapping.roles;
    this.availableParams = catalog.length ? catalog.map((p) => p.id) : (cdi3Info ? cdi3Info.ids.slice() : null);
    this.filters = new Map();
    this._lastUpdate = 0;
    this._lastModelT = 0;
    this._lastFace = null;
    this._lastFaceAt = 0;
    this._headPose = { yaw: 0, pitch: 0, roll: 0 };
    this._eyeOpen = { l: 1, r: 1 };
    this._rigFallback = { jaw: 0, mouthForm: 0, browUp: 0, gazeX: 0, gazeY: 0 };
    this._faceHoldUntil = 0;
    this._applyMode = 'none';
    this._pendingValues = null;
    this._pendingTargets = null;
    this.mappingDebug = {
      roles: { ...mapping.roles },
      available: mapping.available,
      parameterCount: catalog.length,
      cdi3: !!cdi3Info,
      groups: mapping.groups,
      autoFit: true,
      fittedCount: Object.keys(mapping.fit).length,
      roleCount: Object.keys(ROLE_SPECS).length,
      probedCount: catalog.filter((p) => p && p.probed).length,
      fit: mapping.fit,
      skipped: mapping.skipped,
      values: {},
      targets: {},
      applying: 'none',
      holding: false,
    };
    this._attachHook(model);
    this.setActive(!!this.active);
    return { expressions: this.exprNames, motions: this.motionGroups, mapping: this.mappingDebug };
  }

  _startIdle() {
    clearInterval(this.idleTimer);
    const play = () => {
      if (!this.model || !this.active) return;
      // 面部追踪期间不额外触发待机动作（动作曲线即使仍在播，也会被 afterMotionUpdate 里的映射值覆盖）
      if (performance.now() - this._lastFaceAt < 1200) return;
      const group = this.motionGroups.find((g) => /idle/i.test(g)) || this.motionGroups[0];
      if (!group) return;
      try { this.model.motion(group); } catch {}
    };
    setTimeout(play, 250);
    this.idleTimer = setInterval(play, 7000);
  }

  async playMotion(group) {
    if (!this.model || !group) return;
    try { await this.model.motion(group); } catch {}
  }

  async setExpression(name, index) {
    if (!this.model) return;
    try {
      let ok = await this.model.expression(name);
      if (!ok && typeof index === 'number') ok = await this.model.expression(index);
      if (!ok) this.onStatus(`模型没有名为 ${name} 的表情`);
    } catch (err) {
      this.onStatus(`表情切换失败：${(err && err.message) || err}`);
    }
  }

  _detachHook() {
    const model = this._hookedModel;
    if (model && this._hook && model.internalModel && typeof model.internalModel.off === 'function') {
      try { model.internalModel.off('afterMotionUpdate', this._hook); } catch {}
    }
    this._hookedModel = null;
    this._hook = null;
  }

  _attachHook(model) {
    this._detachHook();
    const im = model && model.internalModel;
    if (!im || typeof im.on !== 'function') return;
    this._hook = () => {
      try { this._applyMapped(); } catch (err) { console.warn('[live2d] 映射参数写入失败', err); }
    };
    im.on('afterMotionUpdate', this._hook);
    this._hookedModel = model;
  }

  // 人脸追踪期间接管自动眨眼 / 呼吸摆动 / 指针焦点，避免它们叠加到映射目标上。
  // 动作曲线不在这里关，而是在 afterMotionUpdate 由映射值覆盖；表情仍可在其上叠加。
  _setFaceHold(active) {
    if (active === this._faceHoldActive) return;
    const im = this.model && this.model.internalModel;
    if (active) {
      if (!im) return;
      const saved = { eyeBlink: im.eyeBlink, origNatural: im.updateNaturalMovements, origFocus: im.updateFocus };
      if ('eyeBlink' in im) im.eyeBlink = null;
      if (im.breath && typeof im.breath.getParameters === 'function' && typeof im.breath.setParameters === 'function') {
        try {
          const params = im.breath.getParameters();
          if (Array.isArray(params) && params.length) { saved.breath = params.slice(); im.breath.setParameters([]); }
        } catch {}
      }
      if (typeof im.updateNaturalMovements === 'function') im.updateNaturalMovements = () => {};
      if (typeof im.updateFocus === 'function') im.updateFocus = () => {};
      this._holdSaved = saved;
      this._faceHoldActive = true;
    } else {
      const saved = this._holdSaved || {};
      if (im) {
        if ('eyeBlink' in saved && saved.eyeBlink !== undefined) { try { im.eyeBlink = saved.eyeBlink; } catch {} }
        if (saved.breath && im.breath && typeof im.breath.setParameters === 'function') { try { im.breath.setParameters(saved.breath); } catch {} }
        if (saved.origNatural) im.updateNaturalMovements = saved.origNatural;
        if (saved.origFocus) im.updateFocus = saved.origFocus;
      }
      this._holdSaved = null;
      this._faceHoldActive = false;
    }
  }

  _writeParam(core, id, value) {
    if (!core) return;
    if (this.kind === 4 && typeof core.setParameterValueById === 'function') core.setParameterValueById(id, value);
    else if (typeof core.setParamFloat === 'function') core.setParamFloat(id, value);
  }

  // 在内部模型 afterMotionUpdate 时写入映射值：动作曲线已应用、参数尚未 saveParameters，
  // 写入后会随 saveParameters 保存并参与本帧渲染；表情在之后继续叠加，下一帧 loadParameters 恢复基线。
  // 因此读回值（getParameterValueById / getParamFloat）等于映射值，而动作/自动眨眼/呼吸不再覆盖它。
  _applyMapped() {
    const mode = this._applyMode;
    const pending = this._pendingValues;
    if (mode === 'none' || !pending || !this.model) return;
    const core = this.model.internalModel && this.model.internalModel.coreModel;
    if (!core) return;
    const map = this.paramMap || {};
    const targets = this._pendingTargets || {};
    const applied = {};
    const appliedTargets = {};
    for (const role of Object.keys(pending)) {
      if (mode === 'mic' && role !== 'mouthOpen') continue;
      const id = map[role];
      if (!id) continue;
      const v = pending[role];
      if (!isNum(v)) continue;
      try {
        this._writeParam(core, id, v);
        applied[role] = v;
        if (isNum(targets[role])) appliedTargets[role] = targets[role];
      } catch {}
    }
    this.mappingDebug.values = applied;
    this.mappingDebug.targets = appliedTargets;
    this.mappingDebug.applying = mode;
    this.mappingDebug.holding = this._faceHoldActive;
    this.mappingDebug.hold = Object.keys(applied);
    this.mappingDebug.appliedAt = performance.now();
  }

  // 计算头部姿态 + 表情基准：先走 Kalidokit（传关键点副本，避免它把像素坐标写回共享数组），
  // 失败时用关键点几何兜底；最后按镜像状态统一方向并限幅。
  _computeRig(face, video) {
    const lm = face && face.landmarks;
    const result = {
      head: { yaw: 0, pitch: 0, roll: 0 },
      eye: { l: 1, r: 1 },
      fallback: { jaw: 0, mouthForm: 0, browUp: 0, gazeX: 0, gazeY: 0 },
    };
    const copy = cloneLandmarks(lm);
    let rig = null;
    if (copy && copy.length >= 468) {
      try {
        const opts = { runtime: 'mediapipe', smoothBlink: true, blinkSettings: [0.25, 0.75] };
        if (video && video.videoWidth > 0 && video.videoHeight > 0) opts.video = video;
        rig = Kalidokit.Face.solve(copy, opts);
      } catch { rig = null; }
    }
    let deg = null;
    if (rig && rig.head) {
      const h = rig.head;
      if (h.degrees && isNum(h.degrees.x) && isNum(h.degrees.y) && isNum(h.degrees.z)) deg = h.degrees;
      else if (isNum(h.x) && isNum(h.y) && isNum(h.z)) deg = { x: h.x * 180 / Math.PI, y: h.y * 180 / Math.PI, z: h.z * 180 / Math.PI };
    }
    if (!deg) deg = estimateHeadFallback(lm);
    const signs = headSigns(video);
    result.head = {
      yaw: clamp((deg.y || 0) * signs.yaw, -HEAD_LIMIT.yaw, HEAD_LIMIT.yaw),
      pitch: clamp((deg.x || 0) * signs.pitch, -HEAD_LIMIT.pitch, HEAD_LIMIT.pitch),
      roll: clamp((deg.z || 0) * signs.roll, -HEAD_LIMIT.roll, HEAD_LIMIT.roll),
    };
    if (rig) {
      result.eye = { l: clamp(rig.eye?.l ?? 1, 0, 1), r: clamp(rig.eye?.r ?? 1, 0, 1) };
      const m = rig.mouth || {};
      result.fallback = {
        jaw: clamp(Number(m.y) || 0, 0, 1),
        mouthForm: clamp((Number(m.x) || 0) * 0.75, -1, 1),
        browUp: clamp((Number(rig.brow) || 0.5) * 2 - 1, -1, 1),
        gazeX: clamp(-(Number(rig.pupil?.x) || 0) * 0.45, -1, 1),
        gazeY: clamp((Number(rig.pupil?.y) || 0) * 0.45, -1, 1),
      };
    }
    return result;
  }

  // ARKit 52 表情系数 -> 语义目标（角度为度；眼睛/嘴/眉/视线/脸红为归一化语义值）。
  // 每个 blendshape 独立读取并限幅，缺失项单独走兜底，不会因某一个异常值把整组表情带偏。
  _semanticTargets(face, headPose, eyeOpen, rig, t, micLevel) {
    const b = (face && face.blends) || {};
    const has = (k) => Object.prototype.hasOwnProperty.call(b, k) && Number.isFinite(Number(b[k]));
    const num = (k) => { const v = Number(b[k]); return Number.isFinite(v) ? clamp(v, 0, 1) : 0; };
    const avg = (...keys) => {
      let sum = 0, n = 0;
      for (const k of keys) if (has(k)) { sum += num(k); n++; }
      return n ? sum / n : null;
    };
    const blinkL = has('eyeBlinkLeft') ? num('eyeBlinkLeft') : clamp(1 - eyeOpen.l, 0, 1);
    const blinkR = has('eyeBlinkRight') ? num('eyeBlinkRight') : clamp(1 - eyeOpen.r, 0, 1);
    const smileRaw = avg('mouthSmileLeft', 'mouthSmileRight');
    const frownRaw = avg('mouthFrownLeft', 'mouthFrownRight');
    const pucker = has('mouthPucker') ? num('mouthPucker') : 0;
    const funnel = has('mouthFunnel') ? num('mouthFunnel') : 0;
    const smile = smileRaw == null ? 0 : clamp((smileRaw - 0.12) / 0.88, 0, 1);
    const frown = frownRaw == null ? 0 : clamp((frownRaw - 0.12) / 0.88, 0, 1);
    const mouthForm = (smileRaw != null || frownRaw != null)
      ? clamp((smile - frown) * 1.15 + (pucker - funnel) * 0.2, -1, 1)
      : clamp(rig.mouthForm || 0, -1, 1);
    const jaw = has('jawOpen') ? num('jawOpen') : clamp(rig.jaw || 0, 0, 1);
    const mouthOpen = clamp(Math.max(jaw, micLevel), 0, 1);
    const squint = avg('cheekSquintLeft', 'cheekSquintRight');
    const eyeSquint = avg('eyeSquintLeft', 'eyeSquintRight');
    const cheekPuff = has('cheekPuff') ? num('cheekPuff') : 0;
    const hasSquint = squint != null || eyeSquint != null;
    const eyeSmile = hasSquint
      ? clamp(((squint ?? 0) * 0.8 + (eyeSquint ?? 0) * 0.6) * 1.3, 0, 1)
      : 0;
    const cheek = (hasSquint || has('cheekPuff'))
      ? clamp((squint ?? 0) + cheekPuff * 0.5, 0, 1)
      : 0;
    const browInner = has('browInnerUp') ? num('browInnerUp') : null;
    const browOuter = avg('browOuterUpLeft', 'browOuterUpRight');
    const browDown = avg('browDownLeft', 'browDownRight');
    const noseSneer = avg('noseSneerLeft', 'noseSneerRight');
    const hasBrow = browInner != null || browOuter != null || browDown != null || noseSneer != null;
    const browUp = hasBrow
      ? clamp((browInner ?? 0) + (browOuter ?? 0) * 0.8 - (browDown ?? 0) * 0.7, -1, 1)
      : clamp(rig.browUp || 0, -1, 1);
    const browForm = hasBrow
      ? clamp(-(browDown ?? 0) - (noseSneer ?? 0) * 0.3, -1, 1)
      : 0;
    const lookOutL = has('eyeLookOutLeft') ? num('eyeLookOutLeft') : null;
    const lookInL = has('eyeLookInLeft') ? num('eyeLookInLeft') : null;
    const lookInR = has('eyeLookInRight') ? num('eyeLookInRight') : null;
    const lookOutR = has('eyeLookOutRight') ? num('eyeLookOutRight') : null;
    const lookUp = avg('eyeLookUpLeft', 'eyeLookUpRight');
    const lookDown = avg('eyeLookDownLeft', 'eyeLookDownRight');
    const hasGaze = lookOutL != null || lookInL != null || lookInR != null || lookOutR != null || lookUp != null || lookDown != null;
    const gazeX = hasGaze
      ? clamp(((lookOutL ?? 0) - (lookInL ?? 0) + (lookInR ?? 0) - (lookOutR ?? 0)) * 0.9, -1, 1)
      : clamp(rig.gazeX || 0, -1, 1);
    const gazeY = hasGaze
      ? clamp(((lookUp ?? 0) - (lookDown ?? 0)) * 0.9, -1, 1)
      : clamp(rig.gazeY || 0, -1, 1);
    const yaw = headPose.yaw || 0;
    const pitch = headPose.pitch || 0;
    const roll = headPose.roll || 0;
    return {
      angleX: yaw,
      angleY: pitch,
      angleZ: roll,
      eyeLOpen: clamp(1 - blinkL, 0, 1),
      eyeROpen: clamp(1 - blinkR, 0, 1),
      mouthOpen,
      mouthForm,
      browLY: browUp,
      browRY: browUp,
      browLForm: browForm,
      browRForm: browForm,
      eyeLSmile: eyeSmile,
      eyeRSmile: eyeSmile,
      eyeBallX: gazeX,
      eyeBallY: gazeY,
      bodyAngleX: yaw * 0.35,
      bodyAngleY: pitch * 0.3,
      bodyAngleZ: roll * 0.3,
      breath: 0.5 + 0.5 * Math.sin(t * 1.4),
      cheek,
    };
  }

  // ARKit 52 表情 + Kalidokit 头部姿态 -> Live2D 参数（按模型真实参数与范围自动适配）
  update(face, video, now, micLevel = 0) {
    if (!this.model) return;
    const nowMs = now || performance.now();
    const t = nowMs / 1000;
    const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - (this._lastModelT || nowMs)) / 1000));
    this._lastModelT = nowMs;
    const hasFace = !!(face && face.landmarks && face.landmarks.length);
    if (hasFace) {
      this._lastFaceAt = nowMs;
      // 只在检测结果更新时重算 Kalidokit，渲染帧率高于检测帧率时复用
      if (face !== this._lastFace) {
        const rig = this._computeRig(face, video);
        this._headPose = rig.head;
        this._eyeOpen = rig.eye;
        this._rigFallback = rig.fallback;
        this._lastFace = face;
      }
    } else {
      // 人脸丢失：姿态/眼睛回中、表情归零，口型仍可由麦克风驱动；滤镜会把值平滑带回
      this._lastFace = null;
      this._headPose = { yaw: 0, pitch: 0, roll: 0 };
      this._eyeOpen = { l: 1, r: 1 };
      this._rigFallback = { jaw: 0, mouthForm: 0, browUp: 0, gazeX: 0, gazeY: 0 };
    }
    const raw = this._semanticTargets(hasFace ? face : null, this._headPose, this._eyeOpen, this._rigFallback, t, micLevel);
    const fit = this.mappingDebug.fit || {};
    const targets = {};
    const values = {};
    for (const role of Object.keys(fit)) {
      if (raw[role] === undefined) continue;
      const meta = fit[role];
      const target = fitRoleValue(role, raw[role], meta);
      targets[role] = Math.round(target * 10000) / 10000;
      let filter = this.filters.get(role);
      if (!filter) {
        const cfg = (ROLE_SPECS[role] && ROLE_SPECS[role].filter) || {};
        filter = new OneEuro(cfg.minCutoff ?? 1.2, cfg.beta ?? 0.4, cfg.dCutoff ?? 1.0);
        this.filters.set(role, filter);
      }
      const v = clamp(filter.filter(target, t), meta.range[0], meta.range[1]);
      values[role] = Math.round(v * 10000) / 10000;
    }
    this._pendingTargets = targets;
    this._pendingValues = values;
    // 人脸在场或刚丢失的 HOLD_MS 内：全部角色覆盖动作/自动呼吸；否则只在麦克风驱动时接管嘴型
    if (hasFace) this._faceHoldUntil = nowMs + HOLD_MS;
    const faceHold = hasFace || nowMs < (this._faceHoldUntil || 0);
    if (faceHold) {
      this._setFaceHold(true);
      this._applyMode = 'face';
    } else {
      this._setFaceHold(false);
      if (micLevel > 0.005 && values.mouthOpen != null) {
        this._applyMode = 'mic';
        this._pendingValues = { mouthOpen: values.mouthOpen };
      } else {
        this._applyMode = 'none';
      }
    }
    this.mappingDebug.applying = this._applyMode;
    this.mappingDebug.holding = faceHold;
    // 手动推进模型（物理 / 动作 / 呼吸），PIXI Ticker 只负责渲染；
    // 映射值在内部模型的 afterMotionUpdate 钩子里写入，保证覆盖本帧动作曲线。
    try { this.model.update(dtSec * 1000); } catch {}
  }

  async destroy() {
    clearInterval(this.idleTimer);
    this.idleTimer = 0;
    this._disposeApp();
  }
}

// 从文件夹选择的 FileList 或拖拽文件列表构造模型
// 返回给 Live2D 库的 files 数组（每个文件带 webkitRelativePath），由库自己的 FileLoader 加载与回收
export async function buildModelFromFiles(files) {
  const list = Array.from(files || []);
  if (!list.length) throw new Error('没有选择文件');
  const map = new Map();
  for (const f of list) {
    const p = filePath(f);
    // 拖拽进来的 File 没有 webkitRelativePath；库的 FileLoader 依赖这个属性
    if (!f.webkitRelativePath) {
      try { Object.defineProperty(f, 'webkitRelativePath', { value: p, configurable: true }); } catch {}
    }
    map.set(p, f);
  }
  const keys = Array.from(map.keys());
  let modelPath = keys.find((k) => /\.model3\.json$/i.test(k));
  if (!modelPath) modelPath = keys.find((k) => /\.model\.json$/i.test(k));
  if (!modelPath) throw new Error('文件夹里没有找到 .model3.json 或 .model.json');
  const kind = /\.model3\.json$/i.test(modelPath) ? 4 : 2;
  const baseDir = dirname(modelPath);
  const modelFile = map.get(modelPath);
  let parsed;
  try {
    parsed = JSON.parse(await modelFile.text());
  } catch {
    throw new Error('模型 JSON 解析失败');
  }
  const refs = parsed.FileReferences || parsed;
  const expressions = (refs.Expressions || refs.expressions || []).map((e) => e.Name || e.name).filter(Boolean);
  const motions = Object.keys(refs.Motions || refs.motions || {});
  const groups = Array.isArray(parsed.Groups) ? parsed.Groups : null;

  // 某些模型会把可选字段写成 null（例如 "Pose": null）。pixi-live2d-display 的
  // FileLoader 在文件夹模式下会校验所有 defined files，null 会被当成对象 URL 而抛错。
  // 这里生成一份剔除空字段的模型 JSON 交给库，原文件保持不变。
  let sanitized = false;
  const stripNulls = (obj) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    for (const key of Object.keys(obj)) {
      if (obj[key] == null) {
        delete obj[key];
        sanitized = true;
      }
    }
  };
  if (Array.isArray(parsed.Groups)) {
    // keep
  }
  if (refs !== parsed) stripNulls(refs);
  stripNulls(parsed);
  if (Array.isArray(refs.Textures)) {
    const filtered = refs.Textures.filter((v) => typeof v === 'string');
    if (filtered.length !== refs.Textures.length) { refs.Textures = filtered; sanitized = true; }
  }
  const exprList = refs.Expressions || refs.expressions;
  if (Array.isArray(exprList)) {
    const key = refs.Expressions ? 'Expressions' : 'expressions';
    const filtered = exprList.filter((e) => e && typeof (e.File || e.file) === 'string');
    if (filtered.length !== exprList.length) { refs[key] = filtered; sanitized = true; }
  }
  const motionMap = refs.Motions || refs.motions;
  if (motionMap && typeof motionMap === 'object') {
    const key = refs.Motions ? 'Motions' : 'motions';
    for (const group of Object.keys(motionMap)) {
      const list = Array.isArray(motionMap[group]) ? motionMap[group] : [];
      const cleaned = [];
      for (const m of list) {
        if (!m || typeof (m.File || m.file) !== 'string') { sanitized = true; continue; }
        if ('Sound' in m && m.Sound == null) { delete m.Sound; sanitized = true; }
        if ('sound' in m && m.sound == null) { delete m.sound; sanitized = true; }
        cleaned.push(m);
      }
      if (cleaned.length !== list.length) { motionMap[group] = cleaned; sanitized = true; }
    }
  }
  let loaderFile = modelFile;
  if (sanitized) {
    loaderFile = new File([JSON.stringify(parsed)], modelFile.name, { type: 'application/json' });
    try {
      Object.defineProperty(loaderFile, 'webkitRelativePath', {
        value: modelFile.webkitRelativePath || modelPath,
        configurable: true,
      });
    } catch {}
  }

  // 直接从同目录的 cdi3.json 读取参数表（不建 Blob URL，避免库解析器改写地址）
  let availableParams = null;
  let cdi3 = null;
  const displayInfoRef = refs.DisplayInfo || refs.displayInfo || null;
  if (displayInfoRef && !/^(https?:|data:|blob:)/i.test(displayInfoRef)) {
    const rel = normalizePath(baseDir ? `${baseDir}/${displayInfoRef}` : displayInfoRef);
    const infoFile = map.get(rel);
    if (infoFile) {
      try {
        const info = JSON.parse(await infoFile.text());
        cdi3 = parseCdi3(info);
        if (cdi3 && cdi3.ids.length) availableParams = cdi3.ids;
      } catch {}
    }
  }

  // 把选中的模型 JSON 放到最前，确保库的 createSettings 选中的是同一个模型
  const ordered = [loaderFile, ...list.filter((f) => f !== modelFile)];
  return {
    files: ordered,
    kind,
    name: modelPath.split('/').pop().replace(/\.model3?\.json$/i, ''),
    expressions,
    motions,
    groups,
    availableParams,
    cdi3,
    revoke: null,
  };
}

// 从 URL 直接加载（用于内置示例 / 自己托管模型）
export async function buildModelFromUrl(url) {
  const kind = /\.model3\.json(\?.*)?$/i.test(url) ? 4 : 2;
  let absUrl = url;
  try { absUrl = new URL(url, location.href).href; } catch {}
  let expressions = [];
  let motions = [];
  let name = 'Live2D';
  let displayInfoUrl = null;
  let groups = null;
  try {
    const text = await (await fetch(url)).text();
    const parsed = JSON.parse(text);
    const refs = parsed.FileReferences || parsed;
    expressions = (refs.Expressions || refs.expressions || []).map((e) => e.Name || e.name).filter(Boolean);
    motions = Object.keys(refs.Motions || refs.motions || {});
    name = url.split('/').pop().replace(/\.model3?\.json(\?.*)?$/i, '');
    groups = Array.isArray(parsed.Groups) ? parsed.Groups : null;
    if (refs.DisplayInfo) {
      try { displayInfoUrl = new URL(refs.DisplayInfo, absUrl).href; } catch {}
    }
  } catch {}
  return { url, kind, name, expressions, motions, displayInfoUrl, groups, revoke: null };
}
