// Live2D 舞台：支持 Cubism 2 (.moc) 与 Cubism 3/4 (.moc3) 模型
// 模型文件夹只在本机浏览器读取：把 model JSON 中的相对路径替换成 Blob URL 后交给 pixi-live2d-display
// 只打包 Kalidokit（MIT），不再引入 three / three-vrm 等 VRM 依赖
import { Kalidokit } from '../vendor/kalidokit.js';
import {
  collectModelFilePaths,
  isModelJsonCandidatePath,
  isModelJsonPath,
  looksLikeModelJson,
  modelDisplayNameFromJson,
  modelKindFromJson,
  modelKindFromPath,
  resolveModelRef,
} from './live2d-library.js';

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
    tokens: ['parameyelopen', 'eyelopen', 'eyeleftopen', 'lefteyeopen', 'eyeopenleft', 'parameyeopenl', 'parameyeopenleft', 'eyeopenl',
      'parameyeblinkleft', 'parameyeblinkl', 'eyeblinkleft', 'eyeblinkl', 'parameyeblink', 'eyeblink', 'parameyeopen', 'eyeopen'],
    names: [/(左目|左眼|left\s*eye).*(開閉|开闭|open|blink)/i, /eye\s*_?l.*(open|blink)/i, /(目|眼|eye).*(開閉|开闭|open|blink)/i,
      /(目|眼|eye).*(?:^|[_\s-])oc(?:$|[_\s-])/i, /(目|眼|eye).*open.?close/i],
    mode: 'eyeOpen', fallback: [0, 1],
    filter: { minCutoff: 2.8, beta: 0.6 },
  },
  eyeROpen: {
    tokens: ['parameyeropen', 'eyeropen', 'eyerightopen', 'righteyeopen', 'eyeopenright', 'parameyeopenr', 'parameyeopenright', 'eyeopenr',
      'parameyeblinkright', 'parameyeblinkr', 'eyeblinkright', 'eyeblinkr', 'parameyeblink', 'eyeblink', 'parameyeopen', 'eyeopen'],
    names: [/(右目|右眼|right\s*eye).*(開閉|开闭|open|blink)/i, /eye\s*_?r.*(open|blink)/i, /(目|眼|eye).*(開閉|开闭|open|blink)/i,
      /(目|眼|eye).*(?:^|[_\s-])oc(?:$|[_\s-])/i, /(目|眼|eye).*open.?close/i],
    mode: 'eyeOpen', fallback: [0, 1],
    filter: { minCutoff: 2.8, beta: 0.6 },
  },
  mouthOpen: {
    tokens: ['parammouthopeny', 'parammouthopen', 'mouthopeny', 'mouthopen',
      'parammouthopen01', 'parammouthopen1', 'parammouthopen02', 'parammouthopen2', 'mouthopen01', 'mouthopen1', 'mouthopen02', 'mouthopen2'],
    names: [/(口|嘴|mouth).*(開閉|开闭|open)/i, /(口|嘴|mouth).*(?:^|[_\s-])oc(?:$|[_\s-])/i, /(口|嘴|mouth).*open.?close/i],
    mode: 'positive', fallback: [0, 1],
    filter: { minCutoff: 3.2, beta: 0.9 },
  },
  // 有些 moc2 同时存在 PARAM_MOUTH_FORM（无范围）与 PARAM_MOUTH_FORM_01（-1..1，实际被动作/表情使用），
  // 通过「有界优先」会自动选到真正生效的那个。
  mouthForm: {
    tokens: ['parammouthform', 'parammouthform01', 'parammouthform1', 'parammouthform02', 'parammouthform2', 'mouthform',
      'parammouthshape', 'mouthshape'],
    names: [/(口|嘴|mouth).*(変形|变形|形状|form)/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.2, beta: 0.5 },
  },
  browLY: {
    tokens: ['parambrowly', 'browly', 'parambrowupleft', 'parambrowupl', 'browupleft', 'browupl', 'parambrowlefty', 'browlefty', 'parambrowy', 'browy', 'parambrowup', 'browup'],
    names: [/(左眉|left\s*brow).*(上下|y\b|up)/i, /brow\s*_?l.*(y|up)/i, /(眉|brow).*(上下|y\b|up)/i,
      /(眉|brow).*(?:^|[_\s-])tb(?:$|[_\s-])/i, /(眉|brow).*up.?down/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.0, beta: 0.45 },
  },
  browRY: {
    tokens: ['parambrowry', 'browry', 'parambrowupright', 'parambrowupr', 'browupright', 'browupr', 'parambrowrighty', 'browrighty', 'parambrowy', 'browy', 'parambrowup', 'browup'],
    names: [/(右眉|right\s*brow).*(上下|y\b|up)/i, /brow\s*_?r.*(y|up)/i, /(眉|brow).*(上下|y\b|up)/i,
      /(眉|brow).*(?:^|[_\s-])tb(?:$|[_\s-])/i, /(眉|brow).*up.?down/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.0, beta: 0.45 },
  },
  browLForm: {
    tokens: ['parambrowlform', 'browlform', 'parambrowleftform', 'browleftform', 'parambrowform', 'browform'],
    names: [/(左眉|left\s*brow).*(変形|变形|form)/i, /brow\s*_?l.*form/i, /(眉|brow).*(変形|变形|form|shape)/i,
      /(眉|brow).*(回転|旋转|角度|rotation|angle|tilt)/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.0, beta: 0.45 },
  },
  browRForm: {
    tokens: ['parambrowrform', 'browrform', 'parambrowrightform', 'browrightform', 'parambrowform', 'browform'],
    names: [/(右眉|right\s*brow).*(変形|变形|form)/i, /brow\s*_?r.*form/i, /(眉|brow).*(変形|变形|form|shape)/i,
      /(眉|brow).*(回転|旋转|角度|rotation|angle|tilt)/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.0, beta: 0.45 },
  },
  eyeLSmile: {
    tokens: ['parameyelsmile', 'eyelsmile', 'parameyesmileleft', 'parameyesmilel', 'eyesmileleft', 'eyesmilel', 'parameyesmile', 'eyesmile'],
    names: [/(左目|左眼|left\s*eye).*(笑|smile)/i, /eye\s*_?l.*smile/i, /(目|眼|eye).*(笑|smile)/i],
    mode: 'positive', fallback: [0, 1],
    filter: { minCutoff: 2.0, beta: 0.45 },
  },
  eyeRSmile: {
    tokens: ['parameyersmile', 'eyersmile', 'parameyesmileright', 'parameyesmiler', 'eyesmileright', 'eyesmiler', 'parameyesmile', 'eyesmile'],
    names: [/(右目|右眼|right\s*eye).*(笑|smile)/i, /eye\s*_?r.*smile/i, /(目|眼|eye).*(笑|smile)/i],
    mode: 'positive', fallback: [0, 1],
    filter: { minCutoff: 2.0, beta: 0.45 },
  },
  eyeBallX: {
    tokens: ['parameyeballx', 'eyeballx', 'parameyegazex', 'eyegazex', 'gazex', 'parameyepupilx', 'eyepupilx'],
    names: [/(目玉|瞳孔|眼球|eye\s*ball|gaze).*(x|左右)/i, /(eye|目|眼|gaze|視線|视线).*(?:^|[_\s-])lr(?:$|[_\s-])/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.4, beta: 0.6 },
  },
  eyeBallY: {
    tokens: ['parameyebally', 'eyebally', 'parameyegazey', 'eyegazey', 'gazey', 'parameyepupily', 'eyepupily'],
    names: [/(目玉|瞳孔|眼球|eye\s*ball|gaze).*(y|上下)/i, /(eye|目|眼|gaze|視線|视线).*(?:^|[_\s-])tb(?:$|[_\s-])/i],
    mode: 'signed', fallback: [-1, 1],
    filter: { minCutoff: 2.4, beta: 0.6 },
  },
  // 优先标准 ParamBodyAngleX / PARAM_BODY_ANGLE_X；有的 moc2（如 Shizuku）把身体摆动放在
  // 有界的 PARAM_BODY_X/Y/Z 上，而 PARAM_BODY_ANGLE_* 是无范围的老参数，靠有界优先自动选前者。
  bodyAngleX: {
    tokens: ['parambodyanglex', 'bodyanglex', 'parambodyx', 'bodyx'],
    names: [/(体|身体|body).*(回転|旋转|角度).*x/i, /body\s*_?angle.*x/i, /(体|身体|body|bust).*(?:^|[_\s-])lr(?:$|[_\s-])/i],
    mode: 'degrees', nominal: [-10, 10], fallback: [-10, 10],
    filter: { minCutoff: 1.5, beta: 0.4 },
  },
  bodyAngleY: {
    tokens: ['parambodyangley', 'bodyangley', 'parambodyy', 'bodyy'],
    names: [/(体|身体|body).*(回転|旋转|角度).*y/i, /body\s*_?angle.*y/i, /(体|身体|body|bust).*(?:^|[_\s-])tb(?:$|[_\s-])/i],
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
    tokens: ['paramcheek', 'paramtere', 'paramcheek2', 'paramtere2', 'cheek', 'tere', 'paramcheek1', 'cheek1', 'paramblush', 'blush'],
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

// 精确别名没命中时，按归一化 ID 的语义词根兜底（覆盖 PARAM_EYE_OPEN_L / ParamsEyeSmile / ParamMouthOpen 等自定义命名）。
// 只在没有精确 token / cdi3 名称命中时参与打分；仍然遵循「有界参数优先」。
function fuzzyRoleMatch(role, key) {
  if (!key || typeof key !== 'string') return -1;
  const has = (...parts) => parts.every((x) => key.includes(x));
  const none = (...parts) => parts.every((x) => !key.includes(x));
  const eyeBase = has('eye') && none('eyebrow');
  const browKey = key.replace(/eyebrow/g, 'brow');
  const leftSide = key.includes('left') || key.includes('eyel') || key.includes('browl') || key.endsWith('l');
  const rightSide = key.includes('right') || key.includes('eyer') || key.includes('browr') || key.endsWith('r');
  const eyeOpenish = has('open') || has('blink') || has('oc') || has('openclose');
  // 维度只认结尾 / 开头（避免 eye、body 里的字母 y 被当成 Y 轴）
  const xDim = key.endsWith('x') || key.endsWith('lr') || key.endsWith('leftright') || key.startsWith('x') || key.startsWith('lr');
  const yDim = key.endsWith('y') || key.endsWith('tb') || key.endsWith('updown') || key.startsWith('y') || key.startsWith('tb');
  const zDim = key.endsWith('z') || key.startsWith('z');
  switch (role) {
    case 'eyeLOpen': {
      if (!eyeBase || !eyeOpenish) return -1;
      if (has('smile') || has('ball') || has('form') || has('double') || has('highlight') || has('scale')) return -1;
      if (rightSide && !leftSide) return -1;
      return leftSide ? 0 : 1;
    }
    case 'eyeROpen': {
      if (!eyeBase || !eyeOpenish) return -1;
      if (has('smile') || has('ball') || has('form') || has('double') || has('highlight') || has('scale')) return -1;
      if (leftSide && !rightSide) return -1;
      return rightSide ? 0 : 1;
    }
    case 'eyeLSmile': {
      if (!eyeBase || !has('smile')) return -1;
      if (has('ball') || has('form')) return -1;
      if (rightSide && !leftSide) return -1;
      return leftSide ? 0 : 1;
    }
    case 'eyeRSmile': {
      if (!eyeBase || !has('smile')) return -1;
      if (has('ball') || has('form')) return -1;
      if (leftSide && !rightSide) return -1;
      return rightSide ? 0 : 1;
    }
    case 'mouthOpen': {
      if (!has('mouth') || !(has('open') || has('oc') || has('openclose'))) return -1;
      if (has('form') || has('shape') || has('smile') || has('scale') || has('lip') || has('frown') || has('pucker') || has('funnel') || has('corner') || has('side')) return -1;
      return 0;
    }
    case 'mouthForm': {
      if (!has('mouth') || !(has('form') || has('shape') || has('width'))) return -1;
      if (has('open') || has('smile') || has('lip')) return -1;
      return 0;
    }
    case 'browLY': {
      if (!has('brow')) return -1;
      if (has('form') || has('shape') || has('angle') || has('x')) return -1;
      if (!(browKey.endsWith('y') || has('up') || has('height') || has('tb') || has('updown'))) return -1;
      if (rightSide && !leftSide) return -1;
      return leftSide ? 0 : 1;
    }
    case 'browRY': {
      if (!has('brow')) return -1;
      if (has('form') || has('shape') || has('angle') || has('x')) return -1;
      if (!(browKey.endsWith('y') || has('up') || has('height') || has('tb') || has('updown'))) return -1;
      if (leftSide && !rightSide) return -1;
      return rightSide ? 0 : 1;
    }
    case 'browLForm': {
      if (!has('brow') || !(has('form') || has('shape') || has('rotation') || has('tilt') || has('angle'))) return -1;
      if (has('open')) return -1;
      if (rightSide && !leftSide) return -1;
      return leftSide ? 0 : 1;
    }
    case 'browRForm': {
      if (!has('brow') || !(has('form') || has('shape') || has('rotation') || has('tilt') || has('angle'))) return -1;
      if (has('open')) return -1;
      if (leftSide && !rightSide) return -1;
      return rightSide ? 0 : 1;
    }
    case 'eyeBallX': {
      if (has('brow')) return -1;
      if (!(has('eyeball') || has('gaze') || has('pupil') || has('iris') || has('eye'))) return -1;
      return xDim && !yDim ? 0 : -1;
    }
    case 'eyeBallY': {
      if (has('brow')) return -1;
      if (!(has('eyeball') || has('gaze') || has('pupil') || has('iris') || has('eye'))) return -1;
      return yDim && !xDim ? 0 : -1;
    }
    case 'cheek': return (has('cheek') || has('tere') || has('blush')) ? 0 : -1;
    case 'breath': return has('breath') ? 0 : -1;
    case 'bodyAngleX': return (has('body') || has('bust')) && xDim && !has('angle') ? 0 : -1;
    case 'bodyAngleY': return (has('body') || has('bust')) && yDim && !has('angle') ? 0 : -1;
    case 'bodyAngleZ': return (has('body') || has('bust')) && zDim && !has('angle') ? 0 : -1;
    default: return -1;
  }
}

function makeFit(role, p, source) {
  const spec = ROLE_SPECS[role] || {};
  const bounded = rangeIsBounded(p.min, p.max);
  const range = bounded ? [p.min, p.max] : (spec.fallback ? spec.fallback.slice() : [-1, 1]);
  const normalized = spec.mode === 'degrees' && bounded
    && Math.max(Math.abs(p.min), Math.abs(p.max)) <= 2.5
    && (p.max - p.min) <= 5;
  // 部分模型用 blink 参数（0=睁开，1=闭合）代替 eye open；映射时把语义「睁眼量」反向写入。
  const label = normalizeParamId(`${p.id || ''} ${p.name || ''}`);
  const inverted = (role === 'eyeLOpen' || role === 'eyeROpen') && label.includes('blink') && !label.includes('open');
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
    inverted,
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

  // 1) 按 ID / cdi3 名称 / 模糊词根选最优参数；有界范围优先（避免选到无范围的空参数）
  for (const role of Object.keys(ROLE_SPECS)) {
    const spec = ROLE_SPECS[role];
    let best = null;
    for (const p of entries) {
      const key = normalizeParamId(p.id);
      const nameKey = p.name ? normalizeParamId(p.name) : '';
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
        // 精确别名 / cdi3 名称都没命中时，尝试按语义词根兜底
        let rank = fuzzyRoleMatch(role, key);
        if (nameKey) {
          const nameRank = fuzzyRoleMatch(role, nameKey);
          if (nameRank >= 0 && (rank < 0 || nameRank < rank)) rank = nameRank;
        }
        if (rank < 0) continue;
        base = 62 - rank * 5;
        source = 'fuzzy';
      }
      const bounded = rangeIsBounded(p.min, p.max);
      // 有界 +18；无范围 -22（优先选真正生效的参数，避开 moc 未定义的空参数）；
      // 同分时 moc 自带参数优先（探测补出来的参数次之）、标准 ID 优先、再按候选顺序
      const score = base + (bounded ? 18 : -22)
        + (source === 'id' ? 0.6 : source === 'alias' ? 0.3 : source === 'name' ? 0.1 : 0)
        - tokenIdx * 0.01 - (p.probed ? 4 : 0);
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

  // 没有范围（moc 里未定义 / 只是动作或表情引用出来的运行时参数）的眼睛、嘴部角色：
  // 常见于只有固定表情的 moc（例如 moc 只含头 / 身体，没有眼睛 / 嘴的参数）。仍保留映射（有些旧模型靠兜底范围也能动），
  // 但会在状态栏里提示，避免用户以为一定是软件没映射。
  const weakRoles = Object.keys(fit).filter((r) => fit[r] && fit[r].bounded === false);
  const weakEyeMouth = ['eyeLOpen', 'eyeROpen', 'mouthOpen'].filter((r) => !roles[r] || (fit[r] && fit[r].bounded === false));

  return {
    roles,
    fit,
    skipped,
    weakRoles,
    weakEyeMouth,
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
    if (meta.inverted) {
      // blink 参数：默认 / 最小值通常是睁开，最大值是闭合；把语义「睁眼量」反转写入
      const open = clamp(isNum(meta.default) ? meta.default : min, min, max);
      const closed = clamp(max, min, max);
      const closeAmt = 1 - clamp(v, 0, 1);
      return clamp(open + (closed - open) * closeAmt, min, max);
    }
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
/* ------------------------------------------------------------------ */
/* 互动 / 待机表演：表情语义、动作友好名、点击命中 → 反应映射              */
/* ------------------------------------------------------------------ */

function expressionParamValues(json) {
  const out = {};
  const list = json && (json.Parameters || json.params || json.parameters);
  if (!Array.isArray(list)) return out;
  for (const p of list) {
    if (!p) continue;
    const id = normalizeParamId(p.Id || p.id || p.Name || p.name || '');
    if (!id) continue;
    const raw = p.Value != null ? p.Value : (p.val != null ? p.val : p.value);
    const v = Number(raw);
    if (!Number.isFinite(v)) continue;
    out[id] = v;
    // 同时去掉 Param / PARAM_ 前缀（ParamMouthOpenY → mouthopeny，PARAM_MOUTH_FORM → mouthform），
    // 这样 moc3（ParamXxx）与 moc2（PARAM_XXX）可以用同一套语义判据。
    const short = id.replace(/^param/, '');
    if (short && short !== id) out[short] = v;
  }
  return out;
}

// 从表情参数里推断一个友好标签与情绪（不依赖固定文件名；Haru / Shizuku / 自定义模型通用）。
// 仅用于 UI 标签与“随机表情 / 摸头害羞”等辅助行为，不参与面部映射，因此不会影响映射数值。
export function classifyExpression(json) {
  const p = expressionParamValues(json);
  const get = (...keys) => {
    for (const k of keys) if (isNum(p[k])) return p[k];
    return 0;
  };
  const hasEyeOpen = isNum(p.eyelopen) || isNum(p.eyeropen);
  const eyeL = get('eyelopen');
  const eyeR = get('eyeropen');
  const eyeOpen = hasEyeOpen ? (eyeL + eyeR) / 2 : 1;
  const eyeSmile = Math.max(get('eyelsmile'), get('eyersmile'));
  const browY = Math.max(get('browly'), get('browry'));
  const browForm = Math.min(get('browlform'), get('browrform'));
  const mouthForm = get('mouthform');
  const mouthOpen = Math.max(get('mouthopeny'), get('mouthopen'), get('mouthsize'));
  const eyeForm = get('eyeform');
  const tere = Math.max(get('tere'), get('paramtere'), get('cheek'));
  const kira = get('eyeballkirakira');
  const tags = [];
  let emotion = 'neutral';
  let label = '平静';
  if (tere > 0.4) {
    emotion = 'shy';
    label = kira > 0.5 ? '闪亮' : '害羞';
    tags.push('shy', 'blush');
  } else if (eyeSmile > 0.45 || (mouthForm > 0.55 && eyeOpen >= 0.25 && eyeOpen <= 1.25 && browY >= -0.15)) {
    emotion = 'happy';
    label = '开心';
    tags.push('happy', 'smile');
  } else if (eyeOpen >= 1.5 || (browY > 0.55 && mouthOpen > 0.45) || (browY > 0.8 && eyeOpen >= 1.2)) {
    emotion = 'surprised';
    label = '惊讶';
    tags.push('surprised');
  } else if (mouthForm <= -1.1 && (eyeForm < -0.25 || (browForm <= -0.85 && browY <= -0.75 && mouthOpen >= 0.7))) {
    emotion = 'angry';
    label = '生气';
    tags.push('angry');
  } else if (mouthForm <= -0.8) {
    emotion = 'sad';
    label = '难过';
    tags.push('sad');
  } else if (mouthOpen > 0.45 && Math.abs(mouthForm) <= 0.8) {
    emotion = 'talk';
    label = '说话';
    tags.push('talk');
  } else if (browForm <= -0.85 && mouthForm <= 0 && mouthForm > -0.8) {
    emotion = 'serious';
    label = '认真';
    tags.push('serious', 'neutral');
  } else if (mouthOpen > 0.2 && Math.abs(mouthForm) < 0.55) {
    emotion = 'talk';
    label = '微张嘴';
    tags.push('talk', 'neutral');
  }
  if (hasEyeOpen && eyeL <= 0.05 && eyeR <= 0.05 && eyeSmile < 0.45) {
    emotion = 'blink';
    label = '闭眼';
    tags.push('blink');
  }
  return { emotion, label, tags };
}

export function buildExpressionHints(expressionHints, expressions) {
  const names = (expressions || []).map(String);
  const byName = new Map();
  for (const h of expressionHints || []) {
    if (h && h.name) byName.set(String(h.name), h);
  }
  return names.map((name, i) => {
    const hit = byName.get(name);
    if (hit) return { name, original: name, label: hit.label || '表情 ' + (i + 1), emotion: hit.emotion || 'neutral', tags: hit.tags || [] };
    return { name, original: name, label: '表情 ' + (i + 1), emotion: 'neutral', tags: [] };
  });
}

export function friendlyMotionLabel(group) {
  const g = String(group || '').toLowerCase();
  if (/idle|待机|stand/.test(g)) return '待机';
  if (/flick.*head|head.*flick|pat/.test(g)) return '摸头';
  if (/shake/.test(g)) return '摇头';
  if (/pinch.*in/.test(g)) return '捏脸';
  if (/pinch.*out/.test(g)) return '捏脸';
  if (/tap.*body|tapbody|body.*tap/.test(g)) return '戳一戳';
  if (/tap|touch|poke/.test(g)) return '互动';
  if (/happy|joy|smile/.test(g)) return '开心';
  if (/bye|wave|greet/.test(g)) return '挥手';
  if (/kime|pose/.test(g)) return '摆姿势';
  if (/awate|panic|fluster/.test(g)) return '慌张';
  if (/shame|shy/.test(g)) return '害羞';
  if (/serious/.test(g)) return '认真';
  if (/angry/.test(g)) return '生气';
  if (/cry/.test(g)) return '哭泣';
  if (/sad/.test(g)) return '难过';
  if (/surprise/.test(g)) return '惊讶';
  if (/talk/.test(g)) return '说话';
  if (/pui/.test(g)) return '鼓脸';
  return String(group || '动作');
}

// 快速互动按钮：每个非待机动作组给一个友好标签；有待机组则补“待机”。
export function buildQuickReactions(motionGroups) {
  const groups = (motionGroups || []).filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const group of groups) {
    if (/idle/i.test(group)) continue;
    const label = friendlyMotionLabel(group);
    if (seen.has(label)) continue;
    seen.add(label);
    out.push({ group, label });
    if (out.length >= 5) break;
  }
  const idle = groups.find((g) => /idle/i.test(g));
  if (idle) out.push({ group: idle, label: '待机' });
  return out;
}

// 点击命中区域 → 反应动作组。兼容 moc3（Head / Body / ...）与 moc2（head / mouth / body / ...）。
export function pickReaction(hitAreas, motionGroups) {
  const groups = (motionGroups || []).filter(Boolean);
  const reactions = groups.filter((g) => !/idle|待机/i.test(g));
  const pool = reactions.length ? reactions : groups;
  const lower = (hitAreas || []).map((a) => String(a).toLowerCase());
  const find = (regexes) => {
    for (const re of regexes) {
      const g = pool.find((name) => re.test(String(name)));
      if (g) return g;
    }
    return '';
  };
  const anyHit = (patterns) => lower.some((a) => patterns.some((re) => re.test(a)));
  if (anyHit([/mouth/, /口/, /嘴/, /kiss/])) {
    const group = find([/pinch/i, /tap/i, /shake/i, /flick/i]);
    if (group) return { group, label: '戳了戳脸', area: 'mouth', hitAreas: lower };
    const soft = find([/smile|happy|joy|shy|wink|kiss/i]);
    if (soft) return { group: soft, label: '戳了戳脸', area: 'mouth', hitAreas: lower };
  }
  if (anyHit([/head/, /头/, /顔/, /face/])) {
    const group = find([/flick.*head|head.*flick|pat/i, /tap/i, /shake/i, /pinch/i]);
    if (group) return { group, label: '摸了摸头', area: 'head', hitAreas: lower };
    const soft = find([/smile|happy|joy|shy|wink|surprise/i]);
    if (soft) return { group: soft, label: '摸了摸头', area: 'head', hitAreas: lower };
  }
  if (anyHit([/body/, /身体/, /体/, /chest/, /bust/])) {
    const group = find([/tap.*body|tapbody|body.*tap/i, /tap/i, /shake/i, /pinch/i, /flick/i]);
    if (group) return { group, label: '戳了戳', area: 'body', hitAreas: lower };
    const soft = find([/smile|happy|joy|wave|bye|greet/i, /surprise/i, /talk/i]);
    if (soft) return { group: soft, label: '戳了戳', area: 'body', hitAreas: lower };
  }
  const fallback = find([/tap/i, /flick/i, /poke/i, /touch/i, /shake/i, /pinch/i]);
  if (fallback) return { group: fallback, label: '互动了一下', area: 'model', hitAreas: lower };
  // 没有命中区域、也没有 tap 类动作的模型（很多 moc2 包）：用第一个非待机动作兜底，点击不至于完全没反应
  const any = reactions[0] || '';
  if (any) return { group: any, label: '互动了一下', area: 'model', hitAreas: lower };
  return { group: '', label: '点了点模型', area: 'none', hitAreas: lower };
}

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

// pixi-live2d-display 的文件夹 FileLoader 用 encodeURI(webkitRelativePath) 校验文件，
// 但 resolveURL 不做同样的编码：路径里出现中文 / 空格等字符时会误报 “File ... doesn't exist”。
// 交给库之前把这类路径段换成 ASCII 安全名，并同步改写模型 JSON 的相对引用；原始 File 仍用于
// 表情语义识别与 cdi3 读取。
function isSafePathSegment(seg) {
  return /^[A-Za-z0-9._-]+$/.test(String(seg || '')) && seg !== '.' && seg !== '..';
}

function hashPathSegment(s) {
  let h = 2166136261 >>> 0;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
}

function asciiSafePath(p) {
  const parts = normalizePath(p).split('/').filter(Boolean);
  return parts.map((seg, i) => {
    if (isSafePathSegment(seg)) return seg;
    const isFile = i === parts.length - 1;
    const extMatch = isFile ? seg.match(/(\.model3?\.json|\.[A-Za-z0-9]+)$/i) : null;
    return 'n' + hashPathSegment(seg) + (extMatch ? extMatch[1] : '');
  }).join('/');
}

function relativePathFrom(fromDir, target) {
  const a = fromDir ? fromDir.split('/').filter(Boolean) : [];
  const b = target.split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const up = a.slice(i).map(() => '..');
  const rest = b.slice(i);
  return up.concat(rest).join('/') || b[b.length - 1] || '';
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
    // 舞台缩放 / 画质：zoom 是相对「适应舞台」的倍率；画布按屏幕 DPR 渲染（最多 2.5 倍），避免高分屏发糊
    this.zoom = 1;
    this._zoomMin = 0.5;
    this._zoomMax = 6;
    this._baseScale = 1;
    this._viewReady = false;
    this.onZoom = null;
    this._touches = new Map();
    this._pinch = null;
    this.onStatus = () => {};
    this.paramMap = {};
    this.availableParams = null;
    this._catalog = [];
    this.filters = new Map();
    this._lastUpdate = 0;
  this.mappingDebug = {
    roles: {}, available: null, values: {}, targets: {}, fit: {},
    skipped: [], weakRoles: [], weakEyeMouth: [], fittedCount: 0, roleCount: 0, autoFit: true,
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
    // 互动 / 待机表演（借鉴 VTube Studio / live2d-widget 的待机动作、随机表情、看向指针、点击命中反馈）
    this.auto = {
      enabled: true,
      idleCount: 0, exprCount: 0, reactionCount: 0, patCount: 0,
      lastIdleAt: 0, lastExprAt: 0, lastReactionAt: 0,
      lastReaction: null, lastAutoExpr: '', currentAutoExpr: '', exprRevertAt: 0,
      manualExprAt: 0, manualMotionAt: 0,
    };
    this.idleTimer = 0;
    this.exprHints = [];
    this.currentExpr = '';
    this.hitAreas = [];
    this.quickReactions = [];
    this.look = { tx: 0, ty: 0, hasPointer: false, lastPointerAt: 0, nextWanderAt: 0 };
    this._stageHandlers = null;
    this._drag = null;
    this._lastTap = null;
    this.stageSize = { w: 0, h: 0 };
    this.onReaction = null;
    this.onExpression = null;
    this.onReset = null;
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
      clearTimeout(this.idleTimer);
      this.idleTimer = 0;
    }
  }

  _disposeApp() {
    clearTimeout(this.idleTimer);
    this.idleTimer = 0;
    this._unbindStage();
    this._clearFx();
    this._drag = null;
    this._lastTap = null;
    this.auto.currentAutoExpr = '';
    this.auto.exprRevertAt = 0;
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
    const resolution = this._renderResolution();
    const app = new PIXI.Application({
      view: this.canvas,
      width: Math.max(1, Math.floor(rect.width || 800)),
      height: Math.max(1, Math.floor(rect.height || 600)),
      backgroundAlpha: 0,
      antialias: true,
      autoStart: true,
      autoDensity: false,
      resolution,
      powerPreference: 'high-performance',
    });
    try {
      if (PIXI.settings) {
        if (PIXI.SCALE_MODES && PIXI.SCALE_MODES.LINEAR != null) PIXI.settings.SCALE_MODE = PIXI.SCALE_MODES.LINEAR;
        if ('ROUND_PIXELS' in PIXI.settings) PIXI.settings.ROUND_PIXELS = false;
      }
    } catch {}
    this.app = app;
    this.runtime = mod;
    this.kind = kind;
    return mod;
  }

  _renderResolution() {
    const dpr = typeof window !== 'undefined' ? (Number(window.devicePixelRatio) || 1) : 1;
    return Math.min(2.5, Math.max(1, dpr));
  }

  _syncResolution() {
    if (!this.app || !this.app.renderer) return;
    const target = this._renderResolution();
    try {
      if (Math.abs((this.app.renderer.resolution || 1) - target) > 0.01) this.app.renderer.resolution = target;
    } catch {}
  }

  _applyZoom() {
    if (!this.model) return;
    this.model.scale.set((this._baseScale || 1) * this.zoom);
  }

  _clampModel() {
    if (!this.model || !this.stageSize) return;
    const { w, h } = this.stageSize;
    this.model.x = clamp(this.model.x, -w * 0.25, w * 1.25);
    this.model.y = clamp(this.model.y, -h * 0.25, h * 1.25);
  }

  _notifyZoom() {
    try { this.onZoom?.(this.zoom); } catch {}
  }

  // 以 clientX/clientY 为锚点缩放（滚轮 / 按钮 / 滑条）；不传坐标时以舞台中心缩放
  setZoom(next, clientX = null, clientY = null) {
    if (!this.model || !this.stageSize) return this.zoom;
    const old = this.zoom || 1;
    const z = clamp(Number.isFinite(Number(next)) ? Number(next) : 1, this._zoomMin, this._zoomMax);
    if (Math.abs(z - old) < 0.0005) {
      this._notifyZoom();
      return this.zoom;
    }
    let px = this.stageSize.w * 0.5;
    let py = this.stageSize.h * 0.52;
    if (clientX != null && clientY != null && this.canvas) {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        px = clamp(clientX - rect.left, 0, rect.width) * (this.stageSize.w / rect.width);
        py = clamp(clientY - rect.top, 0, rect.height) * (this.stageSize.h / rect.height);
      }
    }
    // 让指针下的内容在缩放后仍留在指针下
    this.model.x = px - (px - this.model.x) * (z / old);
    this.model.y = py - (py - this.model.y) * (z / old);
    this.zoom = z;
    this._applyZoom();
    this._clampModel();
    this._notifyZoom();
    return this.zoom;
  }

  zoomBy(factor, clientX = null, clientY = null) {
    return this.setZoom((this.zoom || 1) * (Number(factor) || 1), clientX, clientY);
  }

  fit(reset = true) {
    if (!this.app || !this.model) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width || 800));
    const h = Math.max(1, Math.floor(rect.height || 600));
    this._syncResolution();
    this.app.renderer.resize(w, h);
    const { w: nw, h: nh } = this.natural;
    this._baseScale = Math.min(w / nw, h / nh) * 0.98;
    this.stageSize = { w, h };
    this.model.anchor.set(0.5, 0.5);
    if (reset || !this._viewReady) {
      this.zoom = 1;
      this.model.x = w * 0.5;
      this.model.y = h * 0.52;
      this._viewReady = true;
    } else {
      this._clampModel();
    }
    this._applyZoom();
    this._notifyZoom();
  }

  resize() {
    if (!this.app) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width || 800));
    const h = Math.max(1, Math.floor(rect.height || 600));
    this._syncResolution();
    this.app.renderer.resize(w, h);
    this.fit(false);
  }

  async loadModel({ url, files, kind, name, expressions, motions, expressionHints, revoke, displayInfoUrl, groups, availableParams, cdi3 }) {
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
    this._unbindStage();
    this._clearFx();
    if (this.model) {
      try { this.app.stage.removeChild(this.model); } catch {}
      try { this.model.destroy({ texture: true, baseTexture: true }); } catch { try { this.model.destroy(); } catch {} }
    }
    this._clearUrls();
    this.model = model;
    this.modelName = name || 'Live2D';
    this.exprNames = expressions || [];
    this.motionGroups = motions || [];
    this.exprHints = buildExpressionHints(expressionHints, this.exprNames);
    this.quickReactions = buildQuickReactions(this.motionGroups);
    this.hitAreas = Object.keys((model.internalModel && model.internalModel.hitAreas) || {});
    this.auto.idleCount = 0;
    this.auto.exprCount = 0;
    this.auto.reactionCount = 0;
    this.auto.patCount = 0;
    this.auto.lastIdleAt = 0;
    this.auto.lastExprAt = 0;
    this.auto.lastReactionAt = 0;
    this.auto.lastReaction = null;
    this.auto.lastAutoExpr = '';
    this.auto.currentAutoExpr = '';
    this.auto.exprRevertAt = 0;
    this.auto.manualExprAt = 0;
    this.auto.manualMotionAt = 0;
    this.currentExpr = '';
    this.look = { tx: this.stageSize?.w ? this.stageSize.w / 2 : 0, ty: this.stageSize?.h ? this.stageSize.h / 2 : 0, hasPointer: false, lastPointerAt: 0, nextWanderAt: 0 };
    this._drag = null;
    this._lastTap = null;
    model.anchor.set(0.5, 0.5);
    model.x = 0;
    model.y = 0;
    this.app.stage.addChild(model);
    this.natural = { w: Math.max(1, model.width), h: Math.max(1, model.height) };
    this._viewReady = false;
    this.fit(true);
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
      weakRoles: mapping.weakRoles || [],
      weakEyeMouth: mapping.weakEyeMouth || [],
      values: {},
      targets: {},
      applying: 'none',
      holding: false,
    };
    this._attachHook(model);
    this._bindStage();
    this.setActive(!!this.active);
    return {
      expressions: this.exprNames,
      motions: this.motionGroups,
      expressionHints: this.exprHints,
      motionHints: this.motionGroups.map((group) => ({ group, label: friendlyMotionLabel(group) })),
      quickReactions: this.quickReactions,
      hitAreas: this.hitAreas,
      mapping: this.mappingDebug,
    };
  }

  _startIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = 0;
    if (!this.model || !this.active) return;
    const tick = () => {
      this.idleTimer = 0;
      if (!this.model || !this.active) return;
      try { this._idleTick(performance.now()); } catch {}
      const delay = 3600 + Math.random() * 2600;
      this.idleTimer = setTimeout(tick, delay);
    };
    this.idleTimer = setTimeout(tick, 1000 + Math.random() * 900);
  }

  // 待机表演：自动待机动作（即使面部追踪中也播放，映射值仍覆盖头 / 脸 / 身体角度，手臂等非映射参数会动）
  // + 无人脸时的随机表情与回正。手动点动作 / 表情后短暂让位，避免抢用户操作。
  _idleTick(now) {
    if (!this.model || !this.active || !this.auto.enabled) return;
    this._autoExpressionTick(now);
    if (now - (this.auto.manualMotionAt || 0) > 2600) {
      const group = this.motionGroups.find((g) => /idle/i.test(g)) || this.motionGroups[0];
      if (group) {
        try {
          const p = this.model.motion(group);
          if (p && typeof p.catch === 'function') p.catch(() => {});
          this.auto.idleCount += 1;
          this.auto.lastIdleAt = now;
        } catch {}
      }
    }
  }

  _autoExpressionTick(now) {
    if (!this.model || !this.exprHints.length) return;
    const faceActive = this._faceHoldActive || now - (this._lastFaceAt || 0) < 1500;
    if (faceActive) {
      if (this.auto.currentAutoExpr) this._resetExpressionInternal();
      return;
    }
    if (this.auto.currentAutoExpr) {
      if (now < this.auto.exprRevertAt) return;
      this._resetExpressionInternal();
      // 回正后同一 tick 可继续挑选下一个随机表情（仍受下面最小间隔约束）
    }
    // 手动选中的表情会一直保持（再点一次同一表情可取消），不被自动随机表情覆盖
    if (this.currentExpr) return;
    if (now - (this.auto.manualExprAt || 0) < 6500) return;
    if (now - (this.auto.lastExprAt || 0) < 4500) return;
    const pool = this.exprHints.filter((h) => ['happy', 'shy', 'surprised', 'angry', 'sad'].includes(h.emotion));
    if (!pool.length) return;
    let others = pool.filter((h) => h.name !== this.auto.lastAutoExpr);
    if (!others.length) others = pool;
    const pick = others[Math.floor(Math.random() * others.length)];
    try {
      const p = this.model.expression(pick.name);
      if (p && typeof p.then === 'function') {
        p.then((ok) => {
          // 自动表情加载失败（或被用户手动切换打断）时不要把 currentExpr 留在错误状态
          if (!ok && this.auto.currentAutoExpr === pick.name) {
            this.auto.currentAutoExpr = '';
            this.auto.exprRevertAt = 0;
            if (this.currentExpr === pick.name) this.currentExpr = '';
          }
        }).catch(() => {});
      }
    } catch {}
    this.auto.currentAutoExpr = pick.name;
    this.currentExpr = pick.name;
    this.auto.lastAutoExpr = pick.name;
    this.auto.lastExprAt = now;
    this.auto.exprRevertAt = now + 2800 + Math.random() * 1800;
    this.auto.exprCount += 1;
  }

  _resetExpressionInternal() {
    const im = this.model && this.model.internalModel;
    const em = im && im.motionManager && im.motionManager.expressionManager;
    try { if (em && typeof em.resetExpression === 'function') em.resetExpression(); } catch {}
    this.auto.currentAutoExpr = '';
    this.auto.exprRevertAt = 0;
    this.currentExpr = '';
  }

  setAuto(on) {
    this.auto.enabled = !!on;
    if (this.auto.enabled) {
      this._startIdle();
    } else {
      clearTimeout(this.idleTimer);
      this.idleTimer = 0;
      this._resetExpressionInternal();
      this._lookCenter();
    }
    return this.auto.enabled;
  }

  _lookCenter() {
    const w = (this.stageSize && this.stageSize.w) || this.canvas?.clientWidth || 600;
    const h = (this.stageSize && this.stageSize.h) || this.canvas?.clientHeight || 600;
    this.look.tx = w / 2;
    this.look.ty = h / 2;
    this.look.hasPointer = false;
    this.look.lastPointerAt = 0;
    this.look.nextWanderAt = 0;
    if (this.model) { try { this.model.focus(w / 2, h / 2); } catch {} }
  }

  _updateLookTarget(now) {
    const w = (this.stageSize && this.stageSize.w) || this.canvas?.clientWidth || 600;
    const h = (this.stageSize && this.stageSize.h) || this.canvas?.clientHeight || 600;
    const pointerFresh = this.look.hasPointer && now - (this.look.lastPointerAt || 0) < 2600;
    if (pointerFresh) return;
    if (!this.look.nextWanderAt) this.look.nextWanderAt = now + 700;
    if (now >= this.look.nextWanderAt) {
      const nx = 0.5 + (Math.random() - 0.5) * 0.52;
      const ny = 0.5 + (Math.random() - 0.5) * 0.36;
      this.look.tx = clamp(nx * w, w * 0.22, w * 0.78);
      this.look.ty = clamp(ny * h, h * 0.22, h * 0.62);
      this.look.nextWanderAt = now + 2200 + Math.random() * 2400;
    }
  }

  async playMotion(group) {
    if (!this.model || !group) return false;
    this.auto.manualMotionAt = performance.now();
    try {
      const p = this.model.motion(group);
      if (p && typeof p.catch === 'function') p.catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  async setExpression(name, index, opts = {}) {
    if (!this.model) return false;
    if (opts.auto !== true) {
      if (this.auto.currentAutoExpr) this._resetExpressionInternal();
      this.auto.manualExprAt = performance.now();
      this.auto.currentAutoExpr = '';
      this.auto.exprRevertAt = 0;
    }
    try {
      const em = this.model.internalModel && this.model.internalModel.motionManager
        && this.model.internalModel.motionManager.expressionManager;
      const idx = typeof index === 'number' ? index
        : (em && typeof em.getExpressionIndex === 'function' ? em.getExpressionIndex(name) : -1);
      const isCurrent = () => {
        try { return !!(em && idx > -1 && Array.isArray(em.expressions) && em.currentExpression === em.expressions[idx]); } catch { return false; }
      };
      let ok = await this.model.expression(name);
      if (!ok && typeof index === 'number') ok = await this.model.expression(index);
      // 并发加载竞争：自动随机表情刚把同一个表情设为当前，但 reserve 被清掉导致本次返回 false
      if (!ok && isCurrent()) ok = true;
      if (!ok) {
        // 极端情况下 reserveExpressionIndex 被并发请求覆盖；重置后重试一次
        try { if (em && typeof em.resetExpression === 'function') em.resetExpression(); } catch {}
        ok = await this.model.expression(typeof index === 'number' ? index : name);
        if (!ok && isCurrent()) ok = true;
      }
      if (!ok) this.onStatus(`模型没有名为 ${name} 的表情`);
      if (ok) this.currentExpr = name;
      return !!ok;
    } catch (err) {
      this.onStatus(`表情切换失败：${(err && err.message) || err}`);
      return false;
    }
  }

  async resetExpression() {
    if (!this.model) return;
    this._resetExpressionInternal();
    // 取消手动固定后留约 2.5 秒余量，再恢复自动随机表情
    this.auto.manualExprAt = performance.now() - 4000;
    this.onExpression?.(null, true);
  }

  // 按情绪选表情：优先 emotion 标签，其次按名字兜底；用于“表情 chips / 摸头害羞 / 快捷按钮”
  async setEmotion(emotion) {
    if (!this.model) return null;
    let hint = this.exprHints.find((h) => h.emotion === emotion);
    if (!hint) {
      const alias = { happy: /smile|joy|happy|fun/i, shy: /tere|blush|shy|kira/i, surprised: /surprise|wow/i, angry: /angry|anger/i, sad: /sad|cry/i }[emotion];
      if (alias) hint = this.exprHints.find((h) => alias.test(h.name) || (h.tags || []).some((t) => alias.test(t)));
    }
    if (!hint) {
      if (emotion === 'neutral' || emotion === 'reset') { await this.resetExpression(); return null; }
      hint = this.exprHints[0] || null;
    }
    if (!hint) { await this.resetExpression(); return null; }
    await this.setExpression(hint.name, this.exprNames.indexOf(hint.name));
    this.onExpression?.(hint, true);
    return hint;
  }

  /* ---------------------------- 舞台指针 / 点击 / 拖拽 ---------------------------- */

  _bindStage() {
    if (!this.container || this._stageHandlers) return;
    const onPointerMove = (e) => {
      if (!this.active || !this.model) return;
      const rect = this.canvas.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0)) return;
      this.look.tx = clamp(e.clientX - rect.left, -rect.width * 0.25, rect.width * 1.25);
      this.look.ty = clamp(e.clientY - rect.top, -rect.height * 0.25, rect.height * 1.25);
      this.look.hasPointer = true;
      this.look.lastPointerAt = performance.now();
      this.look.nextWanderAt = 0;
    };
    const onLeave = () => {
      this.look.hasPointer = false;
      this.look.lastPointerAt = 0;
    };
    const onDown = (e) => {
      if (!this.active || !this.model) return;
      if (e.button != null && e.button !== 0) return;
      if (e.pointerType === 'touch') {
        this._touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this._touches.size === 2) {
          const pts = [...this._touches.values()];
          this._pinch = {
            dist: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
            zoom: this.zoom || 1,
          };
          this._drag = null;
          this.container.classList.remove('pressing');
          try { if (this.container.setPointerCapture && e.pointerId != null) this.container.setPointerCapture(e.pointerId); } catch {}
          return;
        }
      }
      const rect = this.canvas.getBoundingClientRect();
      this._drag = {
        id: e.pointerId, sx: e.clientX, sy: e.clientY,
        baseX: this.model.x, baseY: this.model.y,
        at: performance.now(), moved: 0,
        x: clamp(e.clientX - rect.left, 0, rect.width),
        y: clamp(e.clientY - rect.top, 0, rect.height),
      };
      this.container.classList.add('pressing');
      try { if (this.container.setPointerCapture && e.pointerId != null) this.container.setPointerCapture(e.pointerId); } catch {}
    };
    const onMove = (e) => {
      if (e.pointerType === 'touch' && this._touches.has(e.pointerId)) {
        this._touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (this._pinch && this._touches.size >= 2 && this.model) {
        const pts = [...this._touches.values()].slice(0, 2);
        const dist = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        this.setZoom(this._pinch.zoom * (dist / this._pinch.dist), midX, midY);
        return;
      }
      const d = this._drag;
      if (!d || (d.id != null && e.pointerId != null && d.id !== e.pointerId)) return;
      const dx = e.clientX - d.sx;
      const dy = e.clientY - d.sy;
      d.moved = Math.max(d.moved, Math.hypot(dx, dy));
      if (d.moved > 5 && this.model) {
        this._lastTap = null;
        const maxX = ((this.stageSize && this.stageSize.w) || 600) * 0.28;
        const maxY = ((this.stageSize && this.stageSize.h) || 600) * 0.18;
        this.model.x = d.baseX + clamp(dx, -maxX, maxX);
        this.model.y = d.baseY + clamp(dy, -maxY, maxY);
        this.container.classList.add('dragging');
      }
    };
    const onUp = (e) => {
      if (e.pointerType === 'touch' && this._touches.has(e.pointerId)) {
        this._touches.delete(e.pointerId);
        if (this._touches.size < 2) this._pinch = null;
        if (!this._drag) {
          this.container.classList.remove('pressing', 'dragging');
          try {
            if (this.container.hasPointerCapture && e.pointerId != null && this.container.hasPointerCapture(e.pointerId)) {
              this.container.releasePointerCapture(e.pointerId);
            }
          } catch {}
          return;
        }
      }
      const d = this._drag;
      if (!d || (d.id != null && e.pointerId != null && d.id !== e.pointerId)) return;
      this._drag = null;
      this.container.classList.remove('pressing', 'dragging');
      try {
        if (this.container.hasPointerCapture && e.pointerId != null && this.container.hasPointerCapture(e.pointerId)) {
          this.container.releasePointerCapture(e.pointerId);
        }
      } catch {}
      if (!this.active || !this.model) return;
      const now = performance.now();
      const duration = now - d.at;
      if (d.moved > 7) {
        this.onReset?.('dragged');
        return;
      }
      const last = this._lastTap;
      if (last && now - last.at < 320 && Math.hypot(d.x - last.x, d.y - last.y) < 24) {
        this._lastTap = null;
        this.resetStage();
        return;
      }
      this._lastTap = { at: now, x: d.x, y: d.y };
      if (duration >= 360) this.patAt(d.x, d.y, duration);
      else this.tapAt(d.x, d.y);
    };
    const onCancel = () => {
      this._drag = null;
      this._pinch = null;
      this._touches.clear();
      this.container.classList.remove('pressing', 'dragging');
    };
    const onWheel = (e) => {
      if (!this.active || !this.model) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? 400 : 1);
      const delta = clamp((Number(e.deltaY) || 0) * unit, -240, 240);
      this.zoomBy(Math.exp(-delta * 0.0017), e.clientX, e.clientY);
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    this.container.addEventListener('pointerleave', onLeave);
    this.container.addEventListener('pointerdown', onDown);
    this.container.addEventListener('pointermove', onMove);
    this.container.addEventListener('wheel', onWheel, { passive: false });
    this._stageHandlers = { onPointerMove, onLeave, onDown, onMove, onUp, onCancel, onWheel };
  }

  _unbindStage() {
    const h = this._stageHandlers;
    if (!h) return;
    window.removeEventListener('pointermove', h.onPointerMove);
    window.removeEventListener('pointerup', h.onUp);
    window.removeEventListener('pointercancel', h.onCancel);
    if (this.container) {
      this.container.removeEventListener('pointerleave', h.onLeave);
      this.container.removeEventListener('pointerdown', h.onDown);
      this.container.removeEventListener('pointermove', h.onMove);
      if (h.onWheel) this.container.removeEventListener('wheel', h.onWheel);
      this.container.classList.remove('pressing', 'dragging');
    }
    this._touches.clear();
    this._pinch = null;
    this._stageHandlers = null;
  }

  resetStage() {
    if (!this.model) return false;
    this.fit(true);
    this._lastTap = null;
    this._drag = null;
    if (this.container) this.container.classList.remove('pressing', 'dragging');
    this.onReset?.('reset');
    return true;
  }

  _fx(x, y, text, big) {
    if (!this.container || !this.canvas) return;
    try {
      const crect = this.container.getBoundingClientRect();
      const rect = this.canvas.getBoundingClientRect();
      const el = document.createElement('span');
      el.className = 'live2d-fx' + (big ? ' is-pat' : '');
      el.style.left = (x + rect.left - crect.left) + 'px';
      el.style.top = (y + rect.top - crect.top) + 'px';
      el.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 21s-7.2-4.35-9.4-8.6C.8 8.8 2.9 4.7 6.7 4.7c2 0 3.7 1.1 5.3 3.1 1.6-2 3.3-3.1 5.3-3.1 3.8 0 5.9 4.1 4.1 7.7C19.2 16.65 12 21 12 21Z"/></svg>';
      const b = document.createElement('b');
      b.textContent = text || '';
      el.appendChild(b);
      this.container.appendChild(el);
      setTimeout(() => { try { el.remove(); } catch {} }, 950);
    } catch {}
  }

  _clearFx() {
    if (!this.container) return;
    try { this.container.querySelectorAll('.live2d-fx').forEach((el) => el.remove()); } catch {}
  }

  // 命中测试 + 上半身区域兜底：有些模型（如 Haru）的 Head 命中网格只覆盖头顶一小块，
  // 点到脸 / 上半身时只返回 Body；这里把模型上 34% 的点击也视作摸头，符合直觉。
  _hitAt(x, y) {
    let hit = [];
    try { hit = (this.model && typeof this.model.hitTest === 'function' ? this.model.hitTest(x, y) : []) || []; } catch { hit = []; }
  try {
    const bd = this.model.getBounds();
    const rx = bd.width > 0 ? (x - bd.x) / bd.width : 0.5;
    const ry = bd.height > 0 ? (y - bd.y) / bd.height : 0.5;
    const inX = rx >= 0 && rx <= 1;
    const inY = ry >= 0 && ry <= 1;
    if (!hit.some((h) => /head|mouth/i.test(String(h))) && inX && ry < 0.34) hit = ['Head', ...hit];
    else if (!hit.length && inX && inY) hit = ['Body'];
  } catch {}
    return hit;
  }

  // 点击模型：命中区域（Head / Body / Mouth）→ 对应互动动作组；命中失败时退化为通用互动动作。
  tapAt(x, y) {
    if (!this.model || !this.active) return null;
    const hit = this._hitAt(x, y);
    const plan = pickReaction(hit, this.motionGroups);
    const now = performance.now();
    this.auto.manualMotionAt = now;
    if (plan.group) {
      try {
        const p = this.model.motion(plan.group);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {}
    }
    const info = { ...plan, kind: 'tap', at: now, x: Math.round(x), y: Math.round(y), duration: 0 };
    this.auto.reactionCount += 1;
    this.auto.lastReactionAt = now;
    this.auto.lastReaction = info;
    this._fx(x, y, plan.label, false);
    try { this.onReaction?.(info); } catch {}
    return info;
  }

  // 长按（≥ 0.36 秒）抚摸：头部反应 + 开心 / 害羞表情（仅无脸时，避免覆盖面部追踪）。
  patAt(x, y, duration = 400) {
    if (!this.model || !this.active) return null;
    const hit = this._hitAt(x, y);
    const base = pickReaction(hit, this.motionGroups);
    const now = performance.now();
    this.auto.manualMotionAt = now;
    if (base.group) {
      try {
        const p = this.model.motion(base.group);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {}
    }
    let expr = null;
    const faceBusy = this._faceHoldActive || now - (this._lastFaceAt || 0) < 1500;
    if (!faceBusy) {
      const pool = this.exprHints.filter((h) => h.emotion === 'shy' || h.emotion === 'happy');
      if (pool.length) {
        expr = pool[Math.floor(Math.random() * pool.length)];
        this._resetExpressionInternal();
        try {
          const p = this.model.expression(expr.name);
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {}
        this.auto.currentAutoExpr = expr.name;
        this.currentExpr = expr.name;
        this.auto.lastAutoExpr = expr.name;
        this.auto.manualExprAt = now;
        this.auto.exprRevertAt = now + 2500 + Math.random() * 900;
      }
    }
    const info = {
      ...base, kind: 'pat', label: '抚摸 · ' + base.label, at: now,
      x: Math.round(x), y: Math.round(y), duration: Math.round(duration),
      expr: expr ? expr.name : '',
    };
    this.auto.patCount += 1;
    this.auto.reactionCount += 1;
    this.auto.lastReactionAt = now;
    this.auto.lastReaction = info;
    this._fx(x, y, base.label, true);
    try { this.onReaction?.(info); } catch {}
    return info;
  }

  // 快捷互动按钮：直接播指定动作组（不依赖命中区域）
  reactGroup(group) {
    if (!this.model || !this.active || !group) return null;
    const now = performance.now();
    this.auto.manualMotionAt = now;
    const label = friendlyMotionLabel(group);
    try {
      const p = this.model.motion(group);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
    const w = (this.stageSize && this.stageSize.w) || this.canvas?.clientWidth || 600;
    const h = (this.stageSize && this.stageSize.h) || this.canvas?.clientHeight || 600;
    if (!/idle/i.test(group)) this._fx(w * 0.5, h * 0.4, label, false);
    const info = { group, label, area: 'quick', kind: 'quick', hitAreas: [], at: now };
    this.auto.reactionCount += 1;
    this.auto.lastReactionAt = now;
    this.auto.lastReaction = info;
    try { this.onReaction?.(info); } catch {}
    return info;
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
      // 人脸接管时立刻退出自动表情，避免表情参数盖过面部映射（也保证跟随测试读回一致）
      if (this.auto.currentAutoExpr) this._resetExpressionInternal();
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
    // 无脸时：鼠标看向指针 + 空闲自动环视（面部追踪期间由映射接管头部 / 视线，不叠加）
    if (!hasFace && this.auto.enabled) {
      this._updateLookTarget(nowMs);
      try { this.model.focus(this.look.tx, this.look.ty); } catch {}
    }
    // 手动推进模型（物理 / 动作 / 呼吸），PIXI Ticker 只负责渲染；
    // 映射值在内部模型的 afterMotionUpdate 钩子里写入，保证覆盖本帧动作曲线。
    try { this.model.update(dtSec * 1000); } catch {}
  }

  async destroy() {
    clearTimeout(this.idleTimer);
    this.idleTimer = 0;
    this._unbindStage();
    this._clearFx();
    this._disposeApp();
  }
}

// 从文件夹选择的 FileList 或拖拽文件列表构造模型
// 返回给 Live2D 库的 files 数组（每个文件带 webkitRelativePath），由库自己的 FileLoader 加载与回收
export async function buildModelFromFiles(files, opts = {}) {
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
  const wanted = opts && opts.modelPath ? normalizePath(String(opts.modelPath)) : '';
  let modelPath = '';
  if (wanted) {
    if (!map.has(wanted)) throw new Error(`没有找到所选模型：${wanted}`);
    modelPath = wanted;
  } else {
    // 优先 moc3；再找其它标准命名的模型 JSON（model.json / model3.json / *.model.json / *.model3.json）
    modelPath = keys.find((k) => modelKindFromPath(k) === 4);
    if (!modelPath) modelPath = keys.find((k) => isModelJsonPath(k));
    if (!modelPath) {
      // 任意命名的模型定义（如 rem.json）：按内容判断；标准命名优先级更高，其次优先 moc3
      const candidates = keys
        .filter((k) => isModelJsonCandidatePath(k) && !isModelJsonPath(k))
        .sort((a, b) => {
          const da = a.split('/').length;
          const db = b.split('/').length;
          return da !== db ? da - db : a.localeCompare(b);
        });
      let moc2Path = '';
      for (const k of candidates) {
        let parsedCandidate;
        try {
          parsedCandidate = JSON.parse(await map.get(k).text());
        } catch {
          continue;
        }
        if (!looksLikeModelJson(parsedCandidate)) continue;
        if (modelKindFromJson(k, parsedCandidate) === 4) { modelPath = k; break; }
        if (!moc2Path) moc2Path = k;
      }
      if (!modelPath) modelPath = moc2Path;
    }
    if (!modelPath) throw new Error('文件夹里没有找到模型 JSON（model3.json / model.json / *.model3.json / *.model.json，或内容为模型定义的自定义命名 JSON）');
  }
  const standardModelPath = isModelJsonPath(modelPath);
  const baseDir = dirname(modelPath);
  const modelFile = map.get(modelPath);
  let parsed;
  try {
    parsed = JSON.parse(await modelFile.text());
  } catch {
    throw new Error('模型 JSON 解析失败');
  }
  if (!standardModelPath && !looksLikeModelJson(parsed)) {
    throw new Error(wanted ? '所选 JSON 不是有效的模型定义' : '文件夹里没有找到模型 JSON');
  }
  const kind = modelKindFromJson(modelPath, parsed);
  // pixi-live2d-display 的文件夹 FileLoader 只把文件名以 model.json / model3.json 结尾的文件当作设置：
  // 任意命名的模型（如 rem.json）在交给运行时前使用同目录下的 *model*.json 别名，相对引用保持不变；
  // 对外的 modelPath 和原文件不变。
  const runtimeModelPath = (() => {
    const parts = modelPath.split('/');
    const name = parts.pop() || '';
    if (/model3?\.json$/.test(name)) return modelPath;
    const dir = parts.length ? parts.join('/') + '/' : '';
    const stem = name.replace(/\.json$/i, '') || 'model';
    const suffix = kind === 4 ? '.model3.json' : '.model.json';
    let alias = dir + stem + suffix;
    let n = 1;
    while (map.has(alias) || alias === modelPath) {
      alias = dir + stem + '.mos' + n + suffix;
      n++;
    }
    return alias;
  })();
  const refs = parsed.FileReferences || parsed;
  const expressions = (refs.Expressions || refs.expressions || []).map((e) => e.Name || e.name).filter(Boolean);
  const motions = Object.keys(refs.Motions || refs.motions || {});
  const groups = Array.isArray(parsed.Groups) ? parsed.Groups : null;
  // 读取表情文件里的参数，推断友好标签 / 情绪（点击表情按钮、自动随机表情、摸头害羞都用它）
  const expressionHints = [];
  const exprRefsRaw = refs.Expressions || refs.expressions || [];
  if (Array.isArray(exprRefsRaw)) {
    for (let i = 0; i < exprRefsRaw.length; i++) {
      const e = exprRefsRaw[i] || {};
      const name = e.Name || e.name || ('expr' + i);
      const fileRel = e.File || e.file;
      let cls = { emotion: 'neutral', label: '表情 ' + (i + 1), tags: [] };
      if (typeof fileRel === 'string') {
        const rel = normalizePath(baseDir ? `${baseDir}/${fileRel}` : fileRel);
        const file = map.get(rel);
        if (file) {
          try { cls = classifyExpression(JSON.parse(await file.text())); } catch {}
        }
      }
      expressionHints.push({ name, label: cls.label, emotion: cls.emotion, tags: cls.tags });
    }
  }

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
  if (sanitized || runtimeModelPath !== modelPath) {
    loaderFile = new File([sanitized ? JSON.stringify(parsed) : modelFile], runtimeModelPath.split('/').pop(), { type: modelFile.type || 'application/json' });
    try {
      Object.defineProperty(loaderFile, 'webkitRelativePath', {
        value: runtimeModelPath,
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

  // 把选中的模型 JSON 放到最前，确保库的 createSettings 选中的是同一个模型。
  // 路径里含中文 / 空格等非 ASCII 段时，按模型实际引用重建一套 ASCII 安全路径（见上方说明）。
  let ordered;
  const neededPaths = collectModelFilePaths(runtimeModelPath, parsed);
  const allNeeded = neededPaths.length ? neededPaths : [runtimeModelPath];
  const needsAsciiRemap = allNeeded.some((p) => p.split('/').some((seg) => !isSafePathSegment(seg)));
  if (needsAsciiRemap) {
    const safeMap = new Map();
    for (const p of allNeeded) safeMap.set(p, asciiSafePath(p));
    const newModelPath = safeMap.get(runtimeModelPath) || asciiSafePath(runtimeModelPath);
    const newBaseDir = dirname(newModelPath);
    const rewrite = (v) => {
      const oldRel = resolveModelRef(runtimeModelPath, v);
      const nu = oldRel ? safeMap.get(oldRel) : '';
      return nu ? relativePathFrom(newBaseDir, nu) : v;
    };
    const rewriteStr = (obj, key) => {
      if (obj && typeof obj[key] === 'string') obj[key] = rewrite(obj[key]);
    };
    for (const key of ['Moc', 'moc', 'model', 'Physics', 'physics', 'Pose', 'pose', 'DisplayInfo', 'displayInfo']) rewriteStr(refs, key);
    for (const key of ['Textures', 'textures']) {
      if (Array.isArray(refs[key])) refs[key] = refs[key].map((v) => (typeof v === 'string' ? rewrite(v) : v));
    }
    for (const key of ['Expressions', 'expressions']) {
      if (!Array.isArray(refs[key])) continue;
      for (const e of refs[key]) {
        if (!e || typeof e !== 'object') continue;
        rewriteStr(e, 'File');
        rewriteStr(e, 'file');
      }
    }
    for (const key of ['Motions', 'motions']) {
      if (!refs[key] || typeof refs[key] !== 'object') continue;
      for (const group of Object.values(refs[key])) {
        if (!Array.isArray(group)) continue;
        for (const m of group) {
          if (!m || typeof m !== 'object') continue;
          rewriteStr(m, 'File');
          rewriteStr(m, 'file');
          rewriteStr(m, 'Sound');
          rewriteStr(m, 'sound');
        }
      }
    }
    const safeLoader = new File([JSON.stringify(parsed)], newModelPath.split('/').pop(), { type: 'application/json' });
    try { Object.defineProperty(safeLoader, 'webkitRelativePath', { value: newModelPath, configurable: true }); } catch {}
    ordered = [safeLoader];
    for (const rel of allNeeded) {
      if (rel === runtimeModelPath) continue;
      const f = map.get(rel);
      if (!f) continue;
      const sp = safeMap.get(rel);
      if (!sp) continue;
      const nf = new File([f], sp.split('/').pop(), { type: f.type || 'application/octet-stream' });
      try { Object.defineProperty(nf, 'webkitRelativePath', { value: sp, configurable: true }); } catch {}
      ordered.push(nf);
    }
  } else {
    ordered = [loaderFile, ...list.filter((f) => f !== modelFile)];
  }
  return {
    files: ordered,
    kind,
    name: modelDisplayNameFromJson(modelPath, parsed),
    expressions,
    motions,
    expressionHints,
    groups,
    availableParams,
    cdi3,
    modelPath,
    revoke: null,
  };
}

// 从 URL 直接加载（用于内置示例 / 自己托管模型）
export async function buildModelFromUrl(url) {
  const cleanUrl = String(url || '').split(/[?#]/)[0];
  let kind = modelKindFromPath(cleanUrl);
  let absUrl = url;
  try { absUrl = new URL(url, location.href).href; } catch {}
  let urlPath = cleanUrl;
  try { urlPath = new URL(cleanUrl, location.href).pathname; } catch {}
  let expressions = [];
  let motions = [];
  let name = 'Live2D';
  let displayInfoUrl = null;
  let groups = null;
  let expressionHints = [];
  try {
    const text = await (await fetch(url)).text();
    const parsed = JSON.parse(text);
    // 任意命名的 moc3 / moc2 也可能通过 URL 加载：按内容修正类型与显示名
    kind = modelKindFromJson(urlPath, parsed);
    const refs = parsed.FileReferences || parsed;
    expressions = (refs.Expressions || refs.expressions || []).map((e) => e.Name || e.name).filter(Boolean);
    motions = Object.keys(refs.Motions || refs.motions || {});
    name = modelDisplayNameFromJson(urlPath, parsed);
    groups = Array.isArray(parsed.Groups) ? parsed.Groups : null;
    if (refs.DisplayInfo) {
      try { displayInfoUrl = new URL(refs.DisplayInfo, absUrl).href; } catch {}
    }
    const exprRefs = refs.Expressions || refs.expressions || [];
    if (Array.isArray(exprRefs)) {
      for (let i = 0; i < exprRefs.length; i++) {
        const e = exprRefs[i] || {};
        const name = e.Name || e.name || ('expr' + i);
        const fileRel = e.File || e.file;
        let cls = { emotion: 'neutral', label: '表情 ' + (i + 1), tags: [] };
        if (typeof fileRel === 'string') {
          try {
            const exprUrl = new URL(fileRel, absUrl).href;
            const exprJson = await (await fetch(exprUrl)).json();
            cls = classifyExpression(exprJson);
          } catch {}
        }
        expressionHints.push({ name, label: cls.label, emotion: cls.emotion, tags: cls.tags });
      }
    }
  } catch {}
  return { url, kind, name, expressions, motions, expressionHints, displayInfoUrl, groups, revoke: null };
}
