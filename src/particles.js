// MOS · 粒子实验室
// 自包含 WebGL 粒子模块：不依赖任何外部资源 / npm 包，按需动态 import，离开页面时 destroy。
// 导出：PARTICLE_EFFECTS、PARTICLE_PALETTES、PARTICLE_DENSITIES、mountParticleLibrary

const TAU = Math.PI * 2;

/* ------------------------------------------------------------------ */
/* 元数据                                                              */
/* ------------------------------------------------------------------ */

export const PARTICLE_EFFECTS = Object.freeze([
  Object.freeze({ id: 'sakura', name: '樱花', desc: '暖风里的花瓣雨，指针拂过会卷起一阵香雪。' }),
  Object.freeze({ id: 'galaxy', name: '星河', desc: '旋臂缓缓转动，指针牵引引力井，轻点让星环荡开涟漪。' }),
  Object.freeze({ id: 'aurora', name: '极光', desc: '极夜天幕上的光带，随指针与点击流动、呼吸。' }),
  Object.freeze({ id: 'fireworks', name: '烟花', desc: '夜空自动升起花火，点击任意位置即可绽放。' }),
  Object.freeze({ id: 'embers', name: '余烬', desc: '篝火余烬扶摇而上，轻点让火星四散飞舞。' }),
  Object.freeze({ id: 'bubbles', name: '深海', desc: '深海气泡缓缓上浮，水光与涟漪随指尖晃动。' }),
  Object.freeze({ id: 'snow', name: '雪境', desc: '极夜深雪缓缓飘落，指尖拂过卷起雪雾，轻点炸开一蓬雪尘。' }),
  Object.freeze({ id: 'fireflies', name: '萤火', desc: '夏夜萤火在林间明灭游走，指尖可聚拢，轻点让流萤四散。' }),
  Object.freeze({ id: 'confetti', name: '庆典', desc: '彩色纸带与亮片纷落，双击或捏合让全场炸开。' }),
]);

const EFFECT_META = {};
for (const e of PARTICLE_EFFECTS) EFFECT_META[e.id] = e;

const PALETTE_DEFS = [
  {
    id: 'rose', name: '樱粉', accent: '#ff9dbf',
    colors: ['#ffe3ef', '#ffb1cf', '#ff7fae', '#ffc48a'],
    bg: ['#1a0b14', '#2b1021', '#451a33'],
  },
  {
    id: 'galaxy', name: '星紫', accent: '#c9b6ff',
    colors: ['#fff4ff', '#c9b6ff', '#ff9ad5', '#8be6ff'],
    bg: ['#06061a', '#0e0c2e', '#1a1545'],
  },
  {
    id: 'aurora', name: '极光', accent: '#7dffc8',
    colors: ['#e4fff2', '#7dffc8', '#6fd9ff', '#c09cff'],
    bg: ['#031016', '#061c26', '#0a2a36'],
  },
  {
    id: 'ember', name: '余烬', accent: '#ffcc7a',
    colors: ['#fff3cf', '#ffcc7a', '#ff8a4c', '#ff5570'],
    bg: ['#150a07', '#24100b', '#3a1710'],
  },
  {
    id: 'ocean', name: '深海', accent: '#9beeff',
    colors: ['#effcff', '#9beeff', '#66c6ff', '#9a9bff'],
    bg: ['#03111d', '#062338', '#0b3852'],
  },
  {
    id: 'moon', name: '月白', accent: '#e9ecff',
    colors: ['#ffffff', '#e9ecff', '#c7d3ff', '#ffd9ea'],
    bg: ['#0b0d16', '#141829', '#202441'],
  },
  {
    id: 'frost', name: '霜蓝', accent: '#cfe9ff',
    colors: ['#ffffff', '#d7f0ff', '#9fd8ff', '#c7c4ff'],
    bg: ['#04101c', '#082036', '#0e3350'],
  },
  {
    id: 'firefly', name: '萤金', accent: '#ffe58a',
    colors: ['#fff8d6', '#ffe58a', '#b6ff8a', '#7dffd0'],
    bg: ['#06140f', '#0b231a', '#123526'],
  },
  {
    id: 'confetti', name: '庆典', accent: '#ffd166',
    colors: ['#fff3d6', '#ffd166', '#ff7a9c', '#7ce0ff'],
    bg: ['#100b1e', '#1b1236', '#2c1a4d'],
  },
];

export const PARTICLE_PALETTES = Object.freeze(
  PALETTE_DEFS.map((p) => Object.freeze({ id: p.id, name: p.name })),
);

export const PARTICLE_DENSITIES = Object.freeze([
  Object.freeze({ id: 'low', name: '低', count: 1200 }),
  Object.freeze({ id: 'medium', name: '中', count: 3000 }),
  Object.freeze({ id: 'high', name: '高', count: 6000 }),
]);

const DENSITIES = {
  low: { count: 1200, label: '低', density: 0 },
  medium: { count: 3000, label: '中', density: 0.5 },
  high: { count: 6000, label: '高', density: 1 },
};

// 面部互动参数：张嘴超过阈值触发冲击波，持续张嘴按间隔重复（约 220ms 一次）
const FACE_OPEN_THRESHOLD = 0.35;
const FACE_OPEN_RESET = 0.22;
const FACE_BURST_INTERVAL = 220;
const CAPTURE_MODE_LABEL = { hand: '手势', face: '面部', fusion: '手势+面部' };

const FX_UI = {
  sakura: {
    tag: 'SAKURA',
    sub: '落樱 · 风',
    hint: '指针 / 手势 / 面部拂动花瓣；点击、捏合或张嘴卷起花雨',
    icon: '<path d="M12 20.5c-2.6-2.7-5-5.8-5-9.3C7 7.6 9.3 5.5 12 5.5s5 2.1 5 5.7c0 3.5-2.4 6.6-5 9.3Z"/><path d="M12 5.5C11.3 3.9 10 3 8.2 2.6M12 20.5c.7-2.6.5-5-.2-7.4"/>',
  },
  galaxy: {
    tag: 'GALAXY',
    sub: '旋臂 · 引力',
    hint: '指针 / 手势 / 面部牵引星河；点击、捏合或张嘴荡开星环',
    icon: '<path d="M12 3.2l1.9 5.2 5.2 1.9-5.2 1.9L12 17.4l-1.9-5.2L4.9 10.3l5.2-1.9z"/><circle cx="18.6" cy="5.4" r="1.1"/><circle cx="5.6" cy="17.8" r="1.1"/>',
  },
  aurora: {
    tag: 'AURORA',
    sub: '光带 · 极夜',
    hint: '指针 / 手势 / 面部拨动极光；点击、捏合或张嘴点亮光幕',
    icon: '<path d="M3 14.6c2.6-6.2 5.6-6.2 8.2 0s5.8 6.2 8.4 0"/><path d="M3 18.8c2.6-3.8 5.6-3.8 8.2 0s5.8 3.8 8.4 0"/><path d="M5.4 8.2c2-3.6 4.6-3.6 6.6 0"/>',
  },
  fireworks: {
    tag: 'FIREWORKS',
    sub: '花火 · 绽放',
    hint: '点击 / 捏合 / 张嘴绽放花火；手势与面部同样可触发',
    icon: '<path d="M12 2.8v4.4M12 16.8v4.4M2.8 12h4.4M16.8 12h4.4M5.5 5.5l3.1 3.1M15.4 15.4l3.1 3.1M18.5 5.5l-3.1 3.1M8.6 15.4l-3.1 3.1"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  },
  embers: {
    tag: 'EMBERS',
    sub: '火星 · 上升',
    hint: '指针 / 手势 / 面部卷起火星；点击、捏合或张嘴让余烬四散',
    icon: '<path d="M12 2.8c1.2 3.4 5.2 5.1 5.2 9.7A5.2 5.2 0 0 1 6.8 12.6c0-2 .8-3.3 2-4.7.2 1.2.9 2 1.8 2.4-.1-3 .5-5.6 1.4-7.5Z"/><path d="M12 21a2.8 2.8 0 0 1-2.8-2.8c0-1.8 1.5-2.7 2.8-4.6 1.3 1.9 2.8 2.8 2.8 4.6A2.8 2.8 0 0 1 12 21Z"/>',
  },
  bubbles: {
    tag: 'DEEP SEA',
    sub: '气泡 · 水光',
    hint: '指针 / 手势 / 面部拨开气泡；点击、捏合或张嘴激起涟漪',
    icon: '<circle cx="9.2" cy="14.2" r="5.4"/><circle cx="17.4" cy="7.2" r="2.5"/><circle cx="17.8" cy="17.6" r="1.7"/><path d="M6.9 11.6c.6-1.2 1.6-1.9 2.8-2.1"/>',
  },
  snow: {
    tag: 'SNOW',
    sub: '雪境 · 极夜',
    hint: '指针 / 手势 / 面部卷起雪雾；点击、捏合或张嘴炸开雪尘',
    icon: '<path d="M12 2.8v18.4M3.2 7.4l17.6 9.2M20.8 7.4L3.2 16.6"/><path d="M9.4 4.6L12 7l2.6-2.4M9.4 19.4L12 17l2.6 2.4M4.8 10.4l3.3.7-.8-3.3M19.2 13.6l-3.3-.7.8 3.3"/>',
  },
  fireflies: {
    tag: 'FIREFLIES',
    sub: '萤火 · 夏夜',
    hint: '指针聚集萤火、手势 / 面部拨动；点击、捏合或张嘴让流萤四散',
    icon: '<circle cx="12" cy="12" r="2"/><path d="M12 4.2v2.6M12 17.2v2.6M4.2 12h2.6M17.2 12h2.6M6.5 6.5l1.8 1.8M15.7 15.7l1.8 1.8M17.5 6.5l-1.8 1.8M8.3 15.7l-1.8 1.8"/>',
  },
  confetti: {
    tag: 'CONFETTI',
    sub: '庆典 · 纸带',
    hint: '指针 / 手势 / 面部卷起纸带；点击、捏合或张嘴撒出漫天彩纸',
    icon: '<path d="M4.6 5.2l4.6 2.2-1.8 4.4-4.6-2.2zM14.8 3.8l2.4 4.2-4 2.4-2.4-4.2zM15.6 12.2l4.2 1.2-1 4.6-4.2-1.2zM7 14.2l3.2 3-2.6 3.6-3.2-3z"/><path d="M11.8 11.2l1.8-1.4M12.2 16.6l2.8-.6"/>',
  },
};

const ICON_WRAP_OPEN = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
const ICON_WRAP_CLOSE = '</svg>';

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseColor(hex) {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  if (!Number.isFinite(n)) return [1, 1, 1];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function formatSpeed(v) {
  let s = (Math.round(v * 100) / 100).toFixed(2);
  if (s.endsWith('0')) s = s.slice(0, -1);
  if (s.endsWith('0')) s = s.slice(0, -1);
  if (!s.includes('.')) s += '.0';
  return s + 'x';
}

function rgbText(c) {
  return 'rgb(' + Math.round(c[0] * 255) + ', ' + Math.round(c[1] * 255) + ', ' + Math.round(c[2] * 255) + ')';
}

function rgbaText(c, a) {
  return 'rgba(' + Math.round(c[0] * 255) + ', ' + Math.round(c[1] * 255) + ', ' + Math.round(c[2] * 255) + ', ' + a + ')';
}

const PALETTE_BUILT = {};
for (const p of PALETTE_DEFS) {
  PALETTE_BUILT[p.id] = {
    id: p.id,
    name: p.name,
    accent: parseColor(p.accent),
    colors: p.colors.map(parseColor),
    bg: p.bg.map(parseColor),
  };
}

/* ------------------------------------------------------------------ */
/* 样式表注入（多实例引用计数，最后一个实例销毁时移除）                   */
/* ------------------------------------------------------------------ */

const STYLE_HREF = new URL('./particles.css', import.meta.url).href;
let styleRefs = 0;
let styleLink = null;

function acquireStyles() {
  styleRefs += 1;
  if (styleLink && styleLink.isConnected) return;
  const existing = document.querySelector('link[href*="particles.css"]');
  if (existing) {
    styleLink = existing;
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = STYLE_HREF;
  link.dataset.mosParticles = '1';
  document.head.appendChild(link);
  styleLink = link;
}

function releaseStyles() {
  if (styleRefs <= 0) return;
  styleRefs -= 1;
  if (styleRefs === 0 && styleLink) {
    if (styleLink.dataset && styleLink.dataset.mosParticles === '1' && styleLink.parentNode) {
      styleLink.parentNode.removeChild(styleLink);
    }
    styleLink = null;
  }
}

/* ------------------------------------------------------------------ */
/* GLSL                                                                */
/* ------------------------------------------------------------------ */

const FRAG_HEAD = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

const GLSL_NOISE = `
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm3(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    s += a * vnoise(p);
    p = p * 2.07 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}
// 面部互动光效：克制柔光 + 张嘴能量环 + 微笑暖金闪点 + 眨眼微脉冲
// （DOM 面环负责近场暖光；这里只做环境光与粒子层面的能量环，避免盖住粒子）
vec3 faceGlow(vec3 col, vec2 w, vec2 fpos, float fpow, float fopen, float fsmile, float fblink, float t, vec3 c0, vec3 c1, vec3 c3) {
  if (fpow <= 0.001) return col;
  vec2 d = w - fpos;
  float dist = length(d);
  col += mix(c0, c1, 0.55) * exp(-dist * 3.6) * fpow * 0.07;
  float ringR = 0.1 + 0.24 * fopen;
  float rd = dist - ringR;
  float ring = exp(-rd * rd * 300.0);
  col += c0 * ring * fpow * fopen * 0.16;
  col += c1 * exp(-dist * 7.0) * fpow * fopen * 0.08;
  float spark = 0.55 + 0.45 * sin(t * 3.0 + dist * 14.0);
  col += mix(c3, c0, 0.4) * (exp(-dist * 6.5) * 0.12 + ring * 0.08) * fpow * fsmile * spark;
  col += c1 * exp(-dist * 8.0) * fpow * fblink * 0.05;
  return col;
}
`;

const BG_VS = `
attribute vec2 aQ;
varying vec2 vUv;
void main() {
  vUv = aQ * 0.5 + 0.5;
  gl_Position = vec4(aQ, 0.0, 1.0);
}
`;

const SPRITE_VS = `
attribute vec2 aPos;
attribute vec4 aLook;
attribute vec4 aExtra;
uniform float uAspect;
uniform float uSizePx;
uniform float uMaxPoint;
varying vec2 vWorld;
varying vec4 vLook;
varying vec4 vExtra;
void main() {
  vWorld = aPos;
  gl_Position = vec4(aPos.x / uAspect, aPos.y, 0.0, 1.0);
  gl_PointSize = clamp(aLook.x * uSizePx, 1.0, uMaxPoint);
  vLook = aLook;
  vExtra = aExtra;
}
`;

const FADE_FRAG = `${FRAG_HEAD}
uniform sampler2D uTex;
uniform float uFade;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uTex, vUv).rgb;
  gl_FragColor = vec4(c * uFade, 1.0);
}
`;

const COPY_FRAG = `${FRAG_HEAD}
uniform sampler2D uTex;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(texture2D(uTex, vUv).rgb, 1.0);
}
`;

/* ---------------------------- 樱花 ---------------------------- */

const SAKURA_BG = `${FRAG_HEAD}
varying vec2 vUv;
uniform float uTime, uAspect, uDensity, uPointerPower, uClickAge, uPulse, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink;
uniform vec2 uPointer, uClick, uFace;
uniform vec3 uCol0, uCol1, uCol2, uCol3, uBg0, uBg1, uBg2, uAccent;
${GLSL_NOISE}
void main() {
  vec2 uv = vUv;
  vec2 w = (uv * 2.0 - 1.0) * vec2(uAspect, 1.0);
  float t = uTime;
  vec3 col = mix(uBg0, uBg1, 1.0 - smoothstep(0.15, 0.9, uv.y));
  col = mix(col, uBg2, (1.0 - smoothstep(0.0, 0.42, uv.y)) * 0.85);
  // 低垂的暖阳
  vec2 sun = vec2(-0.55 * uAspect, -0.62);
  float sd = length(w - sun);
  col += uCol3 * exp(-sd * 2.0) * 0.30;
  col += uCol1 * exp(-sd * 4.4) * 0.28;
  col += uCol0 * exp(-sd * 9.0) * 0.20;
  // 虚化光斑
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 bp = w * (1.5 + fi * 0.85) + vec2(t * (0.02 + fi * 0.012), t * (0.03 - fi * 0.01));
    vec2 cell = floor(bp);
    vec2 f = fract(bp) - 0.5;
    float rnd = hash21(cell + fi * 7.3);
    vec2 off = (hash22(cell + 3.1) - 0.5) * 0.34;
    float r = 0.07 + rnd * 0.17;
    float d = length(f - off);
    float disk = 1.0 - smoothstep(r * 0.55, r, d);
    float ring = (1.0 - smoothstep(r * 0.82, r, d)) * smoothstep(r * 0.52, r * 0.78, d);
    float tw = 0.55 + 0.45 * sin(t * (0.5 + rnd) + rnd * 20.0);
    col += mix(uCol1, uCol3, rnd) * (disk * 0.055 + ring * 0.055) * (0.6 + 0.4 * tw) * (0.75 + 0.35 * uDensity);
  }
  // 指针微光
  col += uCol1 * exp(-length(w - uPointer) * 3.2) * uPointerPower * 0.07;
  // 点击涟漪
  float ringR = uClickAge * 2.3;
  float ringD = abs(length(w - uClick) - ringR);
  col += mix(uCol1, uCol0, 0.5) * exp(-ringD * ringD * 200.0) * exp(-uClickAge * 2.6) * 0.35;
  float vig = 1.0 - smoothstep(0.45, 1.25, length(uv - 0.5) * 1.75);
  col *= 0.58 + 0.42 * vig;
  col = faceGlow(col, w, uFace, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink, uTime, uCol0, uCol1, uCol3);
  gl_FragColor = vec4(col, 1.0);
}
`;

const SAKURA_SPRITE = `${FRAG_HEAD}
varying vec2 vWorld;
varying vec4 vLook;
varying vec4 vExtra;
uniform vec3 uCol0, uCol1, uCol2, uCol3;
uniform vec2 uPointer;
uniform float uPointerPower;
void main() {
  vec2 vUv = gl_PointCoord;
  vec2 p = vUv * 2.0 - 1.0;
  p.y = -p.y;
  float ca = cos(vLook.y);
  float sa = sin(vLook.y);
  vec2 q = vec2(p.x * ca - p.y * sa, p.x * sa + p.y * ca);
  // 三圆并集构成带缺口的花瓣
  float d1 = length(q - vec2(0.28, 0.18)) - 0.46;
  float d2 = length(q - vec2(-0.28, 0.18)) - 0.46;
  float d3 = length(q * vec2(1.25, 0.95) - vec2(0.0, -0.30)) - 0.45;
  float d = min(min(d1, d2), d3) - 0.015;
  float mask = 1.0 - smoothstep(-0.03, 0.05, d);
  if (mask < 0.004) discard;
  float inner = smoothstep(0.0, 0.18, -d);
  float lit = smoothstep(-0.75, 0.6, q.y);
  float tint = vLook.z;
  vec3 base = mix(uCol1, uCol2, tint * 0.8);
  vec3 col = mix(base, uCol0, 0.28 + lit * 0.62);
  col = mix(col, uCol2 * 0.78, (1.0 - smoothstep(-0.7, 0.1, q.y)) * 0.42);
  // 花脉与边缘透光
  float vein = 1.0 - smoothstep(0.0, 0.045, abs(q.x + 0.045 * sin(q.y * 5.5 + vExtra.x * 6.0)));
  vein *= smoothstep(-0.65, -0.2, q.y) * (1.0 - smoothstep(0.15, 0.5, q.y));
  col *= 1.0 - vein * 0.15;
  col = mix(col, uCol0, (1.0 - inner) * 0.42);
  float pg = exp(-length(vWorld - uPointer) * 4.0) * uPointerPower;
  col += uCol0 * pg * 0.5;
  float alpha = vLook.w * mask * (0.72 + 0.28 * inner);
  gl_FragColor = vec4(col, alpha);
}
`;

/* ---------------------------- 星河 ---------------------------- */

const GALAXY_BG = `${FRAG_HEAD}
varying vec2 vUv;
uniform float uTime, uAspect, uDensity, uPointerPower, uClickAge, uPulse, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink;
uniform vec2 uPointer, uClick, uFace;
uniform vec3 uCol0, uCol1, uCol2, uCol3, uBg0, uBg1, uBg2, uAccent;
${GLSL_NOISE}
void main() {
  vec2 uv = vUv;
  vec2 w = (uv * 2.0 - 1.0) * vec2(uAspect, 1.0);
  float t = uTime;
  vec3 col = mix(uBg0, uBg1, 1.0 - smoothstep(0.08, 0.96, uv.y));
  col += uBg2 * (1.0 - smoothstep(0.0, 0.52, uv.y)) * 0.55;
  vec2 center = vec2(0.0, 0.04);
  vec2 d = w - center;
  float dist = length(d);
  // 倾斜的星系盘光晕
  float disk = exp(-length(d * vec2(1.0, 1.9)) * 2.1);
  col += mix(uCol2, uCol1, 0.5) * disk * 0.30;
  // 核心
  float core = exp(-dist * 8.0);
  col += mix(uCol0, uCol3, 0.35) * core * 0.60;
  col += uCol1 * exp(-dist * 2.8) * 0.18;
  // 星云
  float n1 = fbm3(w * 1.5 + vec2(t * 0.012, 0.0) + 3.1);
  float n2 = vnoise(w * 3.4 - vec2(t * 0.02, 1.7));
  col += mix(uCol1, uCol2, n2) * smoothstep(0.38, 0.82, n1) * 0.20 * (0.7 + 0.5 * uDensity);
  col += uCol3 * smoothstep(0.55, 0.95, n2) * 0.10;
  // 远景星点
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    vec2 sp = w * (17.0 + fi * 13.0) + vec2(fi * 7.3, fi * 2.7);
    vec2 cell = floor(sp);
    vec2 f = fract(sp) - 0.5;
    vec2 off = (hash22(cell + fi * 3.7) - 0.5) * 0.8;
    float rnd = hash21(cell + 11.0 + fi * 5.0);
    float star = (1.0 - smoothstep(0.05 + rnd * 0.06, 0.11 + rnd * 0.06, length(f - off))) * step(0.58, rnd);
    float tw = 0.55 + 0.45 * sin(t * (0.8 + rnd * 2.4) + rnd * 30.0);
    col += mix(uCol0, uCol3, rnd) * star * tw * (0.55 - 0.16 * fi);
  }
  col += uCol3 * exp(-length(w - uPointer) * 3.6) * uPointerPower * 0.14;
  float cAge = uClickAge;
  float cR = cAge * 2.4;
  float cD = abs(length(w - uClick) - cR);
  col += mix(uCol1, uCol0, exp(-cAge * 1.6)) * exp(-cD * cD * 240.0) * exp(-cAge * 2.2) * 0.55;
  float vig = 1.0 - smoothstep(0.42, 1.2, length(uv - 0.5) * 1.7);
  col *= 0.55 + 0.45 * vig;
  col = faceGlow(col, w, uFace, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink, uTime, uCol0, uCol1, uCol3);
  gl_FragColor = vec4(col, 1.0);
}
`;

const GALAXY_SPRITE = `${FRAG_HEAD}
varying vec2 vWorld;
varying vec4 vLook;
varying vec4 vExtra;
uniform float uTime;
uniform vec3 uCol0, uCol1, uCol2, uCol3;
uniform vec2 uPointer;
uniform float uPointerPower;
void main() {
  vec2 vUv = gl_PointCoord;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float seed = vExtra.x;
  float tw = 0.66 + 0.34 * sin(uTime * (1.1 + seed * 3.0) + seed * 40.0);
  float core = exp(-r * r * 12.0);
  float glow = exp(-r * r * 2.8) * 0.40;
  float flare = 0.0;
  if (vExtra.y > 0.86) {
    flare = (exp(-abs(p.x) * 22.0) * exp(-abs(p.y) * 3.0) + exp(-abs(p.y) * 22.0) * exp(-abs(p.x) * 3.0)) * 0.5;
  }
  float tint = vLook.z;
  vec3 col = mix(uCol1, uCol2, smoothstep(0.0, 0.8, tint));
  col = mix(col, uCol3, smoothstep(0.55, 1.0, tint) * 0.55);
  col = mix(col, uCol0, core * 0.75 + flare * 0.35);
  float pg = exp(-length(vWorld - uPointer) * 4.2) * uPointerPower;
  col += uCol3 * pg * 0.7;
  float alpha = vLook.w * tw * (core * 0.82 + glow + flare * 0.8) + pg * core * 0.5;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`;

/* ---------------------------- 极光 ---------------------------- */

const AURORA_BG = `${FRAG_HEAD}
varying vec2 vUv;
uniform float uTime, uAspect, uDensity, uPointerPower, uClickAge, uPulse, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink;
uniform vec2 uPointer, uClick, uFace;
uniform vec3 uCol0, uCol1, uCol2, uCol3, uBg0, uBg1, uBg2, uAccent;
${GLSL_NOISE}
vec3 auroraBand(float x, float y, float base, float amp, float phase, float width, vec3 cA, vec3 cB, float t) {
  float wave = sin(x * 1.7 + t * 0.22 + phase) * 0.12 + sin(x * 3.1 - t * 0.31 + phase * 2.1) * 0.05;
  float b = base + wave;
  float d = y - b;
  float up = smoothstep(-0.03, 0.06, d) * exp(-max(d, 0.0) * width);
  float soft = smoothstep(-0.18, 0.22, d) * exp(-max(d, 0.0) * (width * 0.55));
  float rx = x * 9.5 + t * 0.55 + phase * 2.0;
  float rays = 0.5 + 0.5 * sin(rx * 2.2 + sin(rx * 0.9 + t * 0.4) * 2.0);
  rays = rays * rays;
  float env = 0.42 + 0.58 * pow(0.5 + 0.5 * sin(x * 0.85 + phase + t * 0.13), 1.4);
  float k = clamp(d / 0.6, 0.0, 1.0);
  vec3 c = mix(cA, cB, smoothstep(0.05, 0.8, k));
  return c * (up * (0.24 + 0.76 * rays) + soft * 0.24) * env * amp;
}
void main() {
  vec2 uv = vUv;
  vec2 w = (uv * 2.0 - 1.0) * vec2(uAspect, 1.0);
  float t = uTime;
  vec3 col = mix(uBg2, uBg1, smoothstep(0.0, 0.42, uv.y));
  col = mix(col, uBg0, smoothstep(0.42, 0.98, uv.y));
  // 星空
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    vec2 sp = w * (19.0 + fi * 13.0) + vec2(fi * 5.3, fi * 1.9);
    vec2 cell = floor(sp);
    vec2 f = fract(sp) - 0.5;
    vec2 off = (hash22(cell + fi * 4.1) - 0.5) * 0.8;
    float rnd = hash21(cell + 7.0 + fi * 3.0);
    float star = (1.0 - smoothstep(0.045 + rnd * 0.055, 0.10 + rnd * 0.055, length(f - off))) * step(0.55, rnd);
    float tw = 0.55 + 0.45 * sin(t * (0.7 + rnd * 2.2) + rnd * 30.0);
    col += mix(uCol0, uCol2, rnd) * star * tw * (0.6 - 0.18 * fi);
  }
  // 极光光带
  vec3 aur = vec3(0.0);
  aur += auroraBand(w.x, w.y, 0.14, 0.94, 0.0, 2.4, uCol1, uCol2, t);
  aur += auroraBand(w.x * 1.15 + 1.3, w.y, -0.05, 0.68, 2.1, 3.0, uCol2, uCol3, t);
  aur += auroraBand(w.x * 0.82 - 0.9, w.y, 0.32, 0.54, 4.2, 3.4, uCol1, uCol0, t);
  float pg = exp(-length(w - uPointer) * 1.7) * uPointerPower;
  float boost = 1.0 + 0.35 * uDensity + 0.5 * uPulse + 0.45 * pg;
  col += aur * boost * 0.82;
  col += mix(uCol1, uCol0, 0.55) * exp(-length(w - uPointer) * 2.6) * uPointerPower * 0.18;
  // 点击涟漪
  float cAge = uClickAge;
  float cR = cAge * 2.7;
  float cD = abs(length(w - uClick) - cR);
  col += mix(uCol2, uCol0, 0.45) * exp(-cD * cD * 130.0) * exp(-cAge * 2.0) * 0.55;
  // 远山剪影
  float ridge = -0.74 + 0.09 * sin(w.x * 2.1 + 0.6) + 0.05 * sin(w.x * 5.3 + 1.3) + 0.022 * sin(w.x * 11.0 + 0.2);
  float ridge2 = -0.86 + 0.05 * sin(w.x * 3.3 + 2.2) + 0.028 * sin(w.x * 8.1 + 0.4);
  float rim = smoothstep(ridge - 0.004, ridge + 0.012, w.y) * exp(-max(w.y - ridge, 0.0) * 20.0);
  col += uCol1 * rim * 0.22;
  vec3 mcol = mix(uBg0, uBg2, 0.22);
  col = mix(col, mcol, 1.0 - smoothstep(ridge - 0.012, ridge + 0.012, w.y));
  col = mix(col, mcol * 0.72, 1.0 - smoothstep(ridge2 - 0.01, ridge2 + 0.012, w.y));
  float vig = 1.0 - smoothstep(0.42, 1.22, length((uv - 0.5) * vec2(1.0, 0.92)) * 1.7);
  col *= 0.58 + 0.42 * vig;
  col = faceGlow(col, w, uFace, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink, uTime, uCol0, uCol1, uCol3);
  gl_FragColor = vec4(col, 1.0);
}
`;

const AURORA_SPRITE = `${FRAG_HEAD}
varying vec2 vWorld;
varying vec4 vLook;
varying vec4 vExtra;
uniform float uTime;
uniform vec3 uCol0, uCol1, uCol2, uCol3;
void main() {
  vec2 vUv = gl_PointCoord;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float seed = vExtra.x;
  float tw = 0.55 + 0.45 * sin(uTime * (1.3 + seed * 2.6) + seed * 35.0);
  float glow = exp(-r * r * 5.5);
  float core = exp(-r * r * 24.0);
  float cross = (exp(-abs(p.x) * 20.0) * exp(-abs(p.y) * 3.2) + exp(-abs(p.y) * 20.0) * exp(-abs(p.x) * 3.2)) * 0.35 * step(0.72, vExtra.y);
  vec3 col = mix(uCol1, uCol2, vLook.z);
  col = mix(col, uCol0, core * 0.65);
  float alpha = vLook.w * tw * (glow * 0.72 + core * 0.45 + cross);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`;

/* ---------------------------- 烟花 ---------------------------- */

const FIREWORKS_BG = `${FRAG_HEAD}
varying vec2 vUv;
uniform float uTime, uAspect, uDensity, uPointerPower, uClickAge, uPulse, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink;
uniform vec2 uPointer, uClick, uFace;
uniform vec3 uCol0, uCol1, uCol2, uCol3, uBg0, uBg1, uBg2, uAccent;
${GLSL_NOISE}
void main() {
  vec2 uv = vUv;
  vec2 w = (uv * 2.0 - 1.0) * vec2(uAspect, 1.0);
  float t = uTime;
  vec3 col = mix(uBg0, uBg1, 1.0 - smoothstep(0.15, 0.95, uv.y));
  col = mix(col, uBg2, (1.0 - smoothstep(0.0, 0.36, uv.y)) * 0.55);
  // 地平线暖雾
  col += mix(uCol2, uCol3, 0.35) * exp(-length(w - vec2(0.0, -1.15)) * 1.7) * 0.16;
  col += mix(uCol1, uCol2, 0.5) * exp(-length(w - uClick) * 2.2) * uPulse * 0.10;
  // 星空
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    vec2 sp = w * (16.0 + fi * 12.0) + vec2(fi * 6.1, fi * 2.3);
    vec2 cell = floor(sp);
    vec2 f = fract(sp) - 0.5;
    vec2 off = (hash22(cell + fi * 3.9) - 0.5) * 0.8;
    float rnd = hash21(cell + 9.0 + fi * 4.0);
    float star = (1.0 - smoothstep(0.045 + rnd * 0.055, 0.10 + rnd * 0.055, length(f - off))) * step(0.52, rnd);
    float tw = 0.5 + 0.5 * sin(t * (0.6 + rnd * 2.2) + rnd * 30.0);
    col += mix(uCol0, uCol1, rnd) * star * tw * (0.62 - 0.2 * fi) * (0.75 + 0.25 * uDensity);
  }
  // 低矮天际线剪影
  float ridge = -0.9 + 0.07 * sin(w.x * 2.3 + 0.5) + 0.035 * sin(w.x * 6.1 + 1.4) + 0.012 * sin(w.x * 15.0 + 0.3);
  float g = 1.0 - smoothstep(ridge - 0.012, ridge + 0.02, w.y);
  col = mix(col, uBg0 * 0.38, g * 0.94);
  // 剪影上的零星灯火
  float lcell = floor(w.x * 9.0);
  float lr = hash21(vec2(lcell, 3.0));
  float lx = fract(w.x * 9.0) - 0.5;
  float light = (1.0 - smoothstep(0.03, 0.09, abs(lx))) * step(0.7, lr) * exp(-abs(w.y - (ridge + 0.015)) * 90.0) * (0.6 + 0.4 * sin(t * 1.3 + lr * 20.0));
  col += mix(uCol1, uCol3, lr) * light * 0.55;
  float vig = 1.0 - smoothstep(0.45, 1.25, length(uv - 0.5) * 1.7);
  col *= 0.58 + 0.42 * vig;
  col = faceGlow(col, w, uFace, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink, uTime, uCol0, uCol1, uCol3);
  gl_FragColor = vec4(col, 1.0);
}
`;

const FIREWORKS_SPRITE = `${FRAG_HEAD}
varying vec2 vWorld;
varying vec4 vLook;
varying vec4 vExtra;
uniform float uTime;
uniform vec3 uCol0, uCol1, uCol2, uCol3;
void main() {
  vec2 vUv = gl_PointCoord;
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  float seed = vExtra.x;
  float tw = 0.66 + 0.34 * sin(uTime * (5.0 + seed * 9.0) + seed * 40.0);
  float core = exp(-r2 * 18.0);
  float glow = exp(-r2 * 3.6) * 0.55;
  float tint = vLook.z;
  vec3 col = mix(uCol1, uCol2, smoothstep(0.0, 0.75, tint));
  col = mix(col, uCol3, smoothstep(0.6, 1.0, tint) * 0.4);
  col = mix(col, uCol0, core * 0.9 + 0.12);
  float alpha = vLook.w * (core * 0.85 + glow) * (0.62 + 0.38 * tw);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`;

/* ---------------------------- 余烬 ---------------------------- */

const EMBERS_BG = `${FRAG_HEAD}
varying vec2 vUv;
uniform float uTime, uAspect, uDensity, uPointerPower, uClickAge, uPulse, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink;
uniform vec2 uPointer, uClick, uFace;
uniform vec3 uCol0, uCol1, uCol2, uCol3, uBg0, uBg1, uBg2, uAccent;
${GLSL_NOISE}
void main() {
  vec2 uv = vUv;
  vec2 w = (uv * 2.0 - 1.0) * vec2(uAspect, 1.0);
  float t = uTime;
  vec3 col = mix(uBg0, uBg1, 1.0 - smoothstep(0.2, 0.98, uv.y));
  col = mix(col, uBg2, (1.0 - smoothstep(0.0, 0.46, uv.y)) * 0.9);
  // 底部火床
  vec2 fire = vec2(0.10 * sin(t * 0.4), -1.12);
  float fd = length(w - fire);
  col += mix(uCol2, uCol1, 0.5) * exp(-fd * 1.9) * 0.40;
  col += uCol3 * exp(-fd * 3.4) * 0.20;
  col += uCol0 * exp(-fd * 7.0) * 0.16;
  // 上升的烟
  float smoke = fbm3(w * vec2(1.3, 2.0) + vec2(t * 0.035, -t * 0.11));
  col += mix(uCol2, uBg1, 0.55) * smoothstep(0.36, 0.86, smoke) * 0.16 * (0.6 + 0.5 * uv.y);
  col += uCol2 * exp(-length(w - uPointer) * 3.6) * uPointerPower * 0.13;
  // 点击闪光与环
  float cAge = uClickAge;
  float cR = cAge * 1.9;
  float cD = abs(length(w - uClick) - cR);
  col += mix(uCol1, uCol0, 0.35) * exp(-cD * cD * 150.0) * exp(-cAge * 2.4) * 0.5;
  col += uCol2 * exp(-length(w - uClick) * 4.0) * exp(-cAge * 5.0) * 0.45;
  float vig = 1.0 - smoothstep(0.4, 1.22, length(uv - 0.5) * 1.75);
  col *= 0.54 + 0.46 * vig;
  col = faceGlow(col, w, uFace, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink, uTime, uCol0, uCol1, uCol3);
  gl_FragColor = vec4(col, 1.0);
}
`;

const EMBERS_SPRITE = `${FRAG_HEAD}
varying vec2 vWorld;
varying vec4 vLook;
varying vec4 vExtra;
uniform float uTime;
uniform vec3 uCol0, uCol1, uCol2, uCol3;
uniform vec2 uPointer;
uniform float uPointerPower;
void main() {
  vec2 vUv = gl_PointCoord;
  vec2 p = vUv * 2.0 - 1.0;
  p.y = -p.y;
  float r = length(p);
  if (r > 1.0) discard;
  float seed = vExtra.x;
  float flick = 0.68 + 0.32 * sin(uTime * (6.0 + seed * 7.0) + seed * 40.0);
  float core = exp(-r * r * 26.0);
  float glow = exp(-r * r * 4.4) * 0.55;
  float flare = 0.0;
  if (vExtra.y > 0.87) {
    flare = (exp(-abs(p.x) * 24.0) * exp(-abs(p.y) * 3.4) + exp(-abs(p.y) * 24.0) * exp(-abs(p.x) * 3.4)) * 0.36;
  }
  float tint = vLook.z;
  vec3 col = mix(uCol2, uCol1, smoothstep(0.0, 0.62, tint));
  col = mix(col, uCol0, core * 0.88 + flare * 0.4);
  col = mix(col, uCol3, glow * 0.42 * (1.0 - core));
  float pg = exp(-length(vWorld - uPointer) * 4.0) * uPointerPower;
  col += uCol1 * pg * 0.55;
  float alpha = vLook.w * (core * 0.85 + glow + flare) * (0.68 + 0.32 * flick) + pg * core * 0.35;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`;

/* ---------------------------- 深海 ---------------------------- */

const BUBBLES_BG = `${FRAG_HEAD}
varying vec2 vUv;
uniform float uTime, uAspect, uDensity, uPointerPower, uClickAge, uPulse, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink;
uniform vec2 uPointer, uClick, uFace;
uniform vec3 uCol0, uCol1, uCol2, uCol3, uBg0, uBg1, uBg2, uAccent;
${GLSL_NOISE}
void main() {
  vec2 uv = vUv;
  vec2 w = (uv * 2.0 - 1.0) * vec2(uAspect, 1.0);
  float t = uTime;
  vec3 col = mix(uBg0, uBg1, smoothstep(0.0, 0.62, uv.y));
  col = mix(col, uBg2, smoothstep(0.52, 1.0, uv.y) * 0.85);
  // 自水面斜射的光柱
  float rays = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float cx = (-0.52 + fi * 0.52) * uAspect + 0.16 * sin(t * 0.16 + fi * 1.9);
    float beam = exp(-abs(w.x - cx - w.y * 0.24) * (2.4 + fi * 0.8));
    rays += beam * (0.55 + 0.45 * sin(fi * 2.1 + t * 0.22));
  }
  rays *= smoothstep(-0.25, 0.95, uv.y);
  col += mix(uCol2, uCol1, 0.5) * rays * 0.15 * (0.75 + 0.35 * uDensity);
  // 水面焦散
  float c1 = sin(w.x * 5.6 + t * 0.62 + sin(w.y * 3.8 - t * 0.55) * 1.8);
  float c2 = sin(w.y * 6.8 - t * 0.48 + sin(w.x * 3.2 + t * 0.72) * 1.6);
  float c3 = sin((w.x + w.y) * 4.6 + t * 0.84);
  float caustic = pow(max(0.0, (c1 + c2 + c3) / 3.0 * 0.5 + 0.5), 5.0);
  float causticMask = smoothstep(-0.25, 0.85, uv.y) * (0.55 + 0.45 * uDensity);
  col += mix(uCol1, uCol0, 0.4) * caustic * causticMask * 0.38;
  // 浮游微粒
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    vec2 sp = w * (13.0 + fi * 9.0) + vec2(t * (0.04 + fi * 0.02), -t * 0.05);
    vec2 cell = floor(sp);
    vec2 f = fract(sp) - 0.5;
    vec2 off = (hash22(cell + fi * 3.3) - 0.5) * 0.8;
    float rnd = hash21(cell + 5.0 + fi * 2.0);
    float dotv = (1.0 - smoothstep(0.035 + rnd * 0.04, 0.08 + rnd * 0.04, length(f - off))) * step(0.62, rnd);
    float tw = 0.55 + 0.45 * sin(t * (0.7 + rnd * 1.8) + rnd * 25.0);
    col += mix(uCol0, uCol1, rnd) * dotv * tw * 0.38;
  }
  col += uCol1 * exp(-length(w - uPointer) * 3.2) * uPointerPower * 0.13;
  // 点击涟漪（双环）
  float cAge = uClickAge;
  float r1 = cAge * 1.9;
  float d1 = abs(length(w - uClick) - r1);
  float ring1 = exp(-d1 * d1 * 150.0) * exp(-cAge * 2.2);
  float r2 = max(cAge - 0.14, 0.0) * 1.9;
  float d2 = abs(length(w - uClick) - r2);
  float ring2 = exp(-d2 * d2 * 150.0) * exp(-cAge * 2.2) * step(0.14, cAge);
  col += mix(uCol1, uCol0, 0.45) * (ring1 * 0.42 + ring2 * 0.28);
  float vig = 1.0 - smoothstep(0.42, 1.22, length(uv - 0.5) * 1.7);
  col *= 0.55 + 0.45 * vig;
  col = faceGlow(col, w, uFace, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink, uTime, uCol0, uCol1, uCol3);
  gl_FragColor = vec4(col, 1.0);
}
`;

const BUBBLES_SPRITE = `${FRAG_HEAD}
varying vec2 vWorld;
varying vec4 vLook;
varying vec4 vExtra;
uniform float uTime;
uniform vec3 uCol0, uCol1, uCol2, uCol3;
void main() {
  vec2 vUv = gl_PointCoord;
  vec2 p = vUv * 2.0 - 1.0;
  p.y = -p.y;
  float r = length(p);
  if (r > 1.0) discard;
  float seed = vExtra.x;
  float ang = atan(p.y, p.x + 0.0001);
  float wob = 0.028 * sin(ang * 3.0 + uTime * 1.3 + seed * 12.0);
  float rr = r + wob * smoothstep(0.15, 0.9, r);
  float rim = (1.0 - smoothstep(0.895, 0.985, rr)) * smoothstep(0.74, 0.9, rr);
  float body = (1.0 - smoothstep(0.62, 0.96, rr)) * 0.075;
  float halo = exp(-rr * rr * 2.2) * 0.05;
  vec2 hl = p - vec2(-0.34, 0.42);
  float spec = exp(-dot(hl, hl) * 26.0);
  vec2 hl2 = p - vec2(0.33, -0.4);
  float spec2 = exp(-dot(hl2, hl2) * 46.0) * 0.45;
  float tint = vLook.z;
  vec3 col = mix(uCol2, uCol0, smoothstep(0.55, 1.0, rr) * 0.75);
  col = mix(col, uCol1, 0.35);
  col = mix(col, uCol3, smoothstep(0.35, 1.0, tint) * 0.4);
  col += uCol0 * (spec * 0.9 + spec2 * 0.6);
  float alpha = (rim * 0.72 + body + halo + spec * 0.85 + spec2 * 0.55) * vLook.w;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`;

/* ------------------------------------------------------------------ */
/* 雪境 / 萤火 / 庆典 着色器                                            */
/* ------------------------------------------------------------------ */

/* ---------------------------- 雪境 ---------------------------- */

const SNOW_BG = `${FRAG_HEAD}
varying vec2 vUv;
uniform float uTime, uAspect, uDensity, uPointerPower, uClickAge, uPulse, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink;
uniform vec2 uPointer, uClick, uFace;
uniform vec3 uCol0, uCol1, uCol2, uCol3, uBg0, uBg1, uBg2, uAccent;
${GLSL_NOISE}
void main() {
  vec2 uv = vUv;
  vec2 w = (uv * 2.0 - 1.0) * vec2(uAspect, 1.0);
  float t = uTime;
  vec3 col = mix(uBg0, uBg1, smoothstep(0.0, 1.0, uv.y));
  col = mix(col, uBg2, (1.0 - smoothstep(0.0, 0.55, uv.y)) * 0.65);
  vec2 moon = vec2(0.62 * uAspect, 0.58);
  float md = length(w - moon);
  col += uCol3 * exp(-md * 2.6) * 0.34;
  col += uCol0 * exp(-md * 7.5) * 0.42;
  col += uCol1 * exp(-md * 1.5) * 0.12;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 bp = w * (6.0 + fi * 2.6) + vec2(fi * 4.1, fi * 2.7);
    vec2 cell = floor(bp);
    vec2 f = fract(bp) - 0.5;
    float rnd = hash21(cell + fi * 11.3);
    vec2 off = (hash22(cell + 5.7) - 0.5) * 0.42;
    float d = length(f - off);
    float tw = 0.55 + 0.45 * sin(t * (0.7 + rnd * 1.6) + rnd * 30.0);
    col += uCol0 * smoothstep(0.11, 0.0, d) * step(0.78, rnd) * tw * 0.7;
  }
  float mist = fbm3(vec2(w.x * 0.8 + t * 0.012, w.y * 0.9 - t * 0.01) + 3.7);
  col += mix(uCol1, uCol2, mist) * smoothstep(0.35, 0.95, mist) * 0.12;
  float ridge = -0.62 + 0.10 * sin(w.x * 1.7 + 0.8) + 0.05 * sin(w.x * 3.1 - 1.4);
  col = mix(col, mix(uBg0, uBg2, 0.55), smoothstep(0.02, -0.06, w.y - ridge));
  col += uCol1 * exp(-length(w - uPointer) * 3.0) * uPointerPower * 0.10;
  float ringR = uClickAge * 2.7;
  float rd = abs(length(w - uClick) - ringR);
  col += mix(uCol0, uCol2, 0.5) * exp(-rd * rd * 170.0) * exp(-uClickAge * 2.4) * 0.4;
  float vig = 1.0 - smoothstep(0.45, 1.25, length(uv - 0.5) * 1.75);
  col *= 0.6 + 0.4 * vig;
  col = faceGlow(col, w, uFace, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink, uTime, uCol0, uCol1, uCol3);
  gl_FragColor = vec4(col, 1.0);
}
`;

const SNOW_SPRITE = `${FRAG_HEAD}
varying vec2 vWorld;
varying vec4 vLook;
varying vec4 vExtra;
uniform vec3 uCol0, uCol1, uCol2, uCol3;
uniform vec2 uPointer;
uniform float uPointerPower;
void main() {
  vec2 vUv = gl_PointCoord;
  vec2 p = vUv * 2.0 - 1.0;
  p.y = -p.y;
  float ca = cos(vLook.y);
  float sa = sin(vLook.y);
  vec2 q = vec2(p.x * ca - p.y * sa, p.x * sa + p.y * ca);
  float r = length(q);
  if (r > 1.08) discard;
  float ang = atan(q.y, q.x);
  float arms = pow(abs(cos(ang * 3.0 + vExtra.x * 0.8)), 5.0);
  float feather = 0.22 + 0.78 * arms;
  float body = smoothstep(0.14, 0.02, r - 0.76 * feather * (1.0 - 0.36 * r));
  float core = exp(-r * r * 22.0);
  float mask = clamp(body * 0.9 + core * 0.8, 0.0, 1.0);
  vec3 col = mix(uCol1, uCol2, vLook.z * 0.7);
  col = mix(col, uCol0, core * 0.75 + 0.2);
  col += uCol0 * exp(-length(vWorld - uPointer) * 4.0) * uPointerPower * 0.35;
  float alpha = vLook.w * mask * (0.6 + 0.4 * core);
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

/* ---------------------------- 萤火 ---------------------------- */

const FIREFLY_BG = `${FRAG_HEAD}
varying vec2 vUv;
uniform float uTime, uAspect, uDensity, uPointerPower, uClickAge, uPulse, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink;
uniform vec2 uPointer, uClick, uFace;
uniform vec3 uCol0, uCol1, uCol2, uCol3, uBg0, uBg1, uBg2, uAccent;
${GLSL_NOISE}
void main() {
  vec2 uv = vUv;
  vec2 w = (uv * 2.0 - 1.0) * vec2(uAspect, 1.0);
  float t = uTime;
  vec3 col = mix(uBg0, uBg1, smoothstep(0.0, 1.0, uv.y));
  col = mix(col, uBg2, (1.0 - smoothstep(0.0, 0.62, uv.y)) * 0.55);
  float mist = fbm3(vec2(w.x * 0.65 + t * 0.015, w.y * 0.85 - t * 0.008) + 1.3);
  col += mix(uCol2, uCol3, mist) * smoothstep(0.36, 0.92, mist) * 0.11;
  float trees = smoothstep(0.6, 0.92, fbm3(vec2(w.x * 2.1 + 4.0, t * 0.015) + 7.0)) * smoothstep(0.2, -0.85, w.y);
  col *= 1.0 - trees * 0.35;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 bp = w * (2.2 + fi * 1.3) + vec2(t * (0.03 + fi * 0.01), t * (0.02 - fi * 0.008));
    vec2 cell = floor(bp);
    vec2 f = fract(bp) - 0.5;
    float rnd = hash21(cell + fi * 5.3);
    vec2 off = (hash22(cell + 1.7) - 0.5) * 0.36;
    float r = 0.06 + rnd * 0.15;
    float d = length(f - off);
    float disc = 1.0 - smoothstep(r * 0.45, r, d);
    float tw = 0.45 + 0.55 * sin(t * (0.5 + rnd * 1.2) + rnd * 26.0);
    col += mix(uCol1, uCol2, rnd) * disc * (0.35 + 0.4 * tw) * 0.12;
  }
  col += uCol1 * exp(-length(w - uPointer) * 3.0) * uPointerPower * 0.10;
  float ringR = uClickAge * 2.6;
  float rd = abs(length(w - uClick) - ringR);
  col += mix(uCol1, uCol3, 0.5) * exp(-rd * rd * 180.0) * exp(-uClickAge * 2.4) * 0.38;
  float vig = 1.0 - smoothstep(0.45, 1.25, length(uv - 0.5) * 1.75);
  col *= 0.58 + 0.42 * vig;
  col = faceGlow(col, w, uFace, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink, uTime, uCol0, uCol1, uCol3);
  gl_FragColor = vec4(col, 1.0);
}
`;

const FIREFLY_SPRITE = `${FRAG_HEAD}
varying vec2 vWorld;
varying vec4 vLook;
varying vec4 vExtra;
uniform vec3 uCol0, uCol1, uCol2, uCol3;
uniform vec2 uPointer;
uniform float uPointerPower;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  p.y = -p.y;
  float r = length(p);
  if (r > 1.0) discard;
  float core = exp(-r * r * 28.0);
  float glow = exp(-r * r * 5.6);
  float halo = exp(-r * r * 2.1);
  vec3 col = mix(uCol1, uCol2, vLook.z);
  col = mix(col, uCol0, core * 0.85);
  col += mix(uCol0, uCol3, 0.4) * halo * 0.32;
  col += uCol0 * exp(-length(vWorld - uPointer) * 5.0) * uPointerPower * 0.35;
  float alpha = (core * 0.9 + glow * 0.55 + halo * 0.16) * vLook.w;
  if (alpha < 0.008) discard;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`;

/* ---------------------------- 庆典 ---------------------------- */

const CONFETTI_BG = `${FRAG_HEAD}
varying vec2 vUv;
uniform float uTime, uAspect, uDensity, uPointerPower, uClickAge, uPulse, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink;
uniform vec2 uPointer, uClick, uFace;
uniform vec3 uCol0, uCol1, uCol2, uCol3, uBg0, uBg1, uBg2, uAccent;
${GLSL_NOISE}
void main() {
  vec2 uv = vUv;
  vec2 w = (uv * 2.0 - 1.0) * vec2(uAspect, 1.0);
  float t = uTime;
  vec3 col = mix(uBg0, uBg1, smoothstep(0.0, 1.0, uv.y));
  col = mix(col, uBg2, (1.0 - smoothstep(0.0, 0.46, uv.y)) * 0.55);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 lp = vec2((-0.78 + fi * 0.78) * uAspect, 1.02);
    float ld = length(w - lp);
    float sway = 0.5 + 0.5 * sin(t * 0.8 + fi * 2.1);
    col += mix(uCol1, uCol2, fi * 0.5) * exp(-ld * ld * (1.6 - 0.4 * sway)) * 0.24 * (0.7 + 0.3 * sway);
  }
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 bp = w * (2.8 + fi * 1.1) + vec2(t * (0.04 - fi * 0.015), t * (0.025 + fi * 0.01));
    vec2 cell = floor(bp);
    vec2 f = fract(bp) - 0.5;
    float rnd = hash21(cell + fi * 8.1);
    vec2 off = (hash22(cell + 4.4) - 0.5) * 0.38;
    float r = 0.05 + rnd * 0.13;
    float d = length(f - off);
    float disc = 1.0 - smoothstep(r * 0.55, r, d);
    float tw = 0.5 + 0.5 * sin(t * (0.7 + rnd) + rnd * 30.0);
    col += mix(uCol1, uCol3, rnd) * disc * (0.3 + 0.35 * tw) * 0.10;
  }
  float floorY = -0.82;
  col = mix(col, uBg0 * 1.25, smoothstep(0.0, 0.14, floorY - w.y) * 0.55);
  col += uCol1 * exp(-length(w - uPointer) * 3.2) * uPointerPower * 0.10;
  float ringR = uClickAge * 2.5;
  float rd = abs(length(w - uClick) - ringR);
  col += mix(uCol1, uCol2, 0.5) * exp(-rd * rd * 190.0) * exp(-uClickAge * 2.4) * 0.38;
  float vig = 1.0 - smoothstep(0.45, 1.25, length(uv - 0.5) * 1.75);
  col *= 0.6 + 0.4 * vig;
  col = faceGlow(col, w, uFace, uFacePower, uFaceOpen, uFaceSmile, uFaceBlink, uTime, uCol0, uCol1, uCol3);
  gl_FragColor = vec4(col, 1.0);
}
`;

const CONFETTI_SPRITE = `${FRAG_HEAD}
varying vec2 vWorld;
varying vec4 vLook;
varying vec4 vExtra;
uniform vec3 uCol0, uCol1, uCol2, uCol3;
uniform vec2 uPointer;
uniform float uPointerPower;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  p.y = -p.y;
  float ca = cos(vLook.y);
  float sa = sin(vLook.y);
  vec2 q = vec2(p.x * ca - p.y * sa, p.x * sa + p.y * ca);
  float dx = abs(q.x) - 0.58;
  float dy = abs(q.y) - 0.26;
  float d = length(max(vec2(dx, dy), 0.0)) + min(max(dx, dy), 0.0) - 0.13;
  float mask = 1.0 - smoothstep(-0.04, 0.055, d);
  if (mask < 0.008) discard;
  float stripe = 0.5 + 0.5 * sin(q.y * 22.0 + vExtra.x * 6.0);
  vec3 col = mix(uCol1, uCol2, vLook.z);
  col = mix(col, uCol3, smoothstep(0.45, 0.95, stripe) * 0.45);
  col = mix(col, uCol0, smoothstep(0.08, 0.42, abs(q.x)) * 0.32);
  col += uCol0 * exp(-length(vWorld - uPointer) * 4.0) * uPointerPower * 0.28;
  float alpha = vLook.w * mask * (0.82 + 0.18 * stripe);
  gl_FragColor = vec4(col, alpha);
}
`;

/* ------------------------------------------------------------------ */
/* 烟花辅助函数（粒子池、升空、爆炸）                                     */
/* ------------------------------------------------------------------ */

function fwAlloc(fx) {
  const idx = fx.cursor;
  fx.cursor += 1;
  if (fx.cursor >= fx.count) fx.cursor = fx.ambientCount;
  fx.extraDirty = true;
  return idx;
}

const FW_BASE_COUNTS = [110, 90, 82, 132, 74];

function fwCount(fx) {
  let c = 0;
  for (let i = 0; i < fx.count; i++) {
    const kd = fx.kind[i];
    if (kd === 3 || (kd !== 0 && fx.life[i] > 0)) c += 1;
  }
  return c;
}

function fwExplode(fx, x, y, type, power) {
  const rng = fx.rng;
  const p = power == null ? 1 : power;
  const roundN = fx.burstScale * (0.72 + 0.5 * p);
  const n = Math.max(18, Math.round(FW_BASE_COUNTS[type] * roundN));
  const speedMul = 0.72 + 0.35 * p;
  const pos = fx.pos;
  const vel = fx.vel;
  const look = fx.look;
  const extra = fx.extra;
  // 爆炸瞬间的两团大光晕
  for (let f = 0; f < 2; f++) {
    const i = fwAlloc(fx);
    const j = i * 2;
    const k = i * 4;
    fx.kind[i] = 1;
    pos[j] = x;
    pos[j + 1] = y;
    vel[j] = 0;
    vel[j + 1] = 0;
    const life = 0.16 + 0.09 * f;
    fx.life[i] = life;
    fx.maxLife[i] = life;
    fx.baseSize[i] = f === 0 ? 0.075 : 0.135;
    fx.grav[i] = 0;
    fx.drag[i] = 0;
    fx.baseAlpha[i] = f === 0 ? 0.5 : 0.34;
    look[k] = fx.baseSize[i];
    look[k + 1] = 0;
    look[k + 2] = 0;
    look[k + 3] = fx.baseAlpha[i];
    extra[k] = rng();
    extra[k + 1] = 0;
    extra[k + 2] = type;
    extra[k + 3] = 0;
  }
  for (let c = 0; c < n; c++) {
    const i = fwAlloc(fx);
    const j = i * 2;
    const k = i * 4;
    let a;
    let sp;
    let life;
    let size;
    let grav;
    let drag;
    if (type === 0) {
      // 牡丹：均匀炸开
      a = rng() * TAU;
      sp = (0.26 + Math.pow(rng(), 0.7) * 0.62) * speedMul;
      life = 1.0 + rng() * 0.65;
      grav = 0.5;
      drag = 1.35;
      size = 0.009 + rng() * 0.013;
    } else if (type === 1) {
      // 圆环
      a = (c / n) * TAU + (rng() - 0.5) * 0.12;
      sp = (0.46 + rng() * 0.14) * speedMul;
      life = 1.05 + rng() * 0.5;
      grav = 0.32;
      drag = 1.15;
      size = 0.009 + rng() * 0.012;
    } else if (type === 2) {
      // 垂柳：向上抛洒后缓缓垂落
      a = Math.PI * 0.5 + (rng() - 0.5) * 2.2;
      sp = (0.22 + rng() * 0.42) * speedMul;
      life = 1.7 + rng() * 0.7;
      grav = 0.95;
      drag = 1.05;
      size = 0.011 + rng() * 0.013;
    } else if (type === 3) {
      // 菊花：高速拖尾
      a = rng() * TAU;
      sp = (0.34 + Math.pow(rng(), 0.8) * 0.5) * speedMul;
      life = 1.15 + rng() * 0.65;
      grav = 0.45;
      drag = 1.7;
      size = 0.009 + rng() * 0.012;
    } else {
      // 棕榈：少量粗颗粒 + 长拖尾
      a = (c / n) * TAU + (rng() - 0.5) * 0.3;
      sp = (0.3 + rng() * 0.45) * speedMul;
      life = 1.45 + rng() * 0.6;
      grav = 0.62;
      drag = 1.25;
      size = 0.015 + rng() * 0.014;
    }
    let tint = rng();
    if (rng() < 0.14) tint = 0;
    fx.kind[i] = 1;
    pos[j] = x + (rng() - 0.5) * 0.03;
    pos[j + 1] = y + (rng() - 0.5) * 0.03;
    vel[j] = Math.cos(a) * sp;
    vel[j + 1] = Math.sin(a) * sp;
    fx.life[i] = life;
    fx.maxLife[i] = life;
    fx.baseSize[i] = size;
    fx.grav[i] = grav;
    fx.drag[i] = drag;
    fx.baseAlpha[i] = 0.85 + rng() * 0.15;
    look[k] = size;
    look[k + 1] = 0;
    look[k + 2] = tint;
    look[k + 3] = 1;
    extra[k] = rng();
    extra[k + 1] = rng();
    extra[k + 2] = type;
    extra[k + 3] = 0;
  }
}

function fwLaunchRocket(fx, tx, ty) {
  const rng = fx.rng;
  const i = fwAlloc(fx);
  const j = i * 2;
  const k = i * 4;
  const x0 = (rng() * 2 - 1) * Math.min(0.65, fx.aspect * 0.55);
  const y0 = -0.95;
  const T = 0.62 + rng() * 0.28;
  const g = 0.9;
  const vy0 = (ty - y0) / T + 0.5 * g * T;
  const vx0 = (tx - x0) / T;
  const type = Math.floor(rng() * 5);
  fx.kind[i] = 2;
  fx.pos[j] = x0;
  fx.pos[j + 1] = y0;
  fx.vel[j] = vx0;
  fx.vel[j + 1] = vy0;
  fx.life[i] = T;
  fx.maxLife[i] = T;
  fx.baseSize[i] = 0.022 + rng() * 0.012;
  fx.grav[i] = g;
  fx.drag[i] = 0;
  fx.baseAlpha[i] = 1;
  fx.look[k] = fx.baseSize[i];
  fx.look[k + 1] = 0;
  fx.look[k + 2] = rng() * 0.35;
  fx.look[k + 3] = 1;
  fx.extra[k] = rng();
  fx.extra[k + 1] = rng();
  fx.extra[k + 2] = type;
  fx.extra[k + 3] = rng();
}

// 面部张嘴时持续喷出的小火星（从面部位置向外/向上）
function fwEmitFountain(fx, x, y, count) {
  const rng = fx.rng;
  const n = Math.max(1, Math.min(count | 0, 24));
  for (let c = 0; c < n; c++) {
    const i = fwAlloc(fx);
    const j = i * 2;
    const k = i * 4;
    const a = Math.PI * 0.5 + (rng() - 0.5) * 2.1;
    const sp = 0.22 + rng() * 0.62;
    const life = 0.45 + rng() * 0.7;
    fx.kind[i] = 1;
    fx.pos[j] = x + (rng() - 0.5) * 0.06;
    fx.pos[j + 1] = y + (rng() - 0.5) * 0.04;
    fx.vel[j] = Math.cos(a) * sp;
    fx.vel[j + 1] = Math.sin(a) * sp;
    fx.life[i] = life;
    fx.maxLife[i] = life;
    fx.baseSize[i] = 0.007 + rng() * 0.008;
    fx.grav[i] = 0.75;
    fx.drag[i] = 1.5;
    fx.baseAlpha[i] = 0.9 + rng() * 0.1;
    fx.look[k] = fx.baseSize[i];
    fx.look[k + 1] = 0;
    fx.look[k + 2] = rng() * 0.8;
    fx.look[k + 3] = 1;
    fx.extra[k] = rng();
    fx.extra[k + 1] = rng();
    fx.extra[k + 2] = 1;
    fx.extra[k + 3] = 0;
  }
}

/* ------------------------------------------------------------------ */
/* 九个效果：init / update / burst                                     */
/* ------------------------------------------------------------------ */

const FX = {
  /* ---------------------------- 樱花 ---------------------------- */
  sakura: {
    palette: 'rose',
    shaders: { bg: SAKURA_BG, sprite: SAKURA_SPRITE, additive: false, trail: false },
    init(fx, env) {
      const n = fx.count;
      const rng = fx.rng;
      const aspect = env.aspect;
      fx.fall = new Float32Array(n);
      fx.spin = new Float32Array(n);
      fx.phase = new Float32Array(n);
      fx.sway = new Float32Array(n);
      fx.baseAlpha = new Float32Array(n);
      fx.rot = new Float32Array(n);
      const { pos, vel, look, extra } = fx;
      const mx = aspect + 0.25;
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const k = i * 4;
        const size = 0.007 + Math.pow(rng(), 2.4) * 0.028;
        const rot = rng() * TAU;
        const spin = (rng() * 2 - 1) * (0.45 + rng() * 1.15);
        const phase = rng() * TAU;
        const alpha = 0.48 + rng() * 0.38;
        const seed = rng();
        const variant = rng();
        pos[j] = (rng() * 2 - 1) * mx;
        pos[j + 1] = rng() * 2.5 - 1.25;
        vel[j] = 0;
        vel[j + 1] = 0;
        fx.fall[i] = 0.07 + rng() * 0.11;
        fx.spin[i] = spin;
        fx.phase[i] = phase;
        fx.sway[i] = 0.025 + rng() * 0.05;
        fx.baseAlpha[i] = alpha;
        fx.rot[i] = rot;
        look[k] = size;
        look[k + 1] = rot;
        look[k + 2] = Math.pow(rng(), 0.85);
        look[k + 3] = alpha;
        extra[k] = seed;
        extra[k + 1] = variant;
        extra[k + 2] = phase;
        extra[k + 3] = spin;
      }
      fx.emitTimer = 0;
      fx.activeCount = n;
    },
    update(fx, dt, time, pointer, click, face, hand2) {
      const n = fx.count;
      const { pos, vel, look } = fx;
      const { fall, spin, phase, sway, baseAlpha, rot } = fx;
      const aspect = fx.aspect;
      const rng = fx.rng;
      const wind = 0.1 + 0.06 * Math.sin(time * 0.23) + 0.035 * Math.sin(time * 0.57 + 1.3);
      const pstr = pointer.strength;
      const px = pointer.x;
      const py = pointer.y;
      const PR2 = 0.36 * 0.36;
      const k = Math.min(1, dt * 1.6);
      const mx = aspect + 0.25;
      const fstr = face.strength;
      const fopen = face.open;
      const fx0 = face.x;
      const fy0 = face.y;
      const h2s = hand2.strength;
      const h2x = hand2.x;
      const h2y = hand2.y;
      // 张嘴时从面部持续吹出花瓣（约每 120ms 一小簇）
      if (fx.emitTimer > 0) fx.emitTimer -= dt;
      if (fstr > 0.2 && fopen > 0.3 && fx.emitTimer <= 0) {
        fx.emitTimer = 0.12;
        const m = 2 + Math.floor(fopen * 5);
        for (let c = 0; c < m; c++) {
          const i = (rng() * n) | 0;
          const j = i * 2;
          const kk = i * 4;
          const a = rng() * TAU;
          const rr = Math.sqrt(rng()) * 0.12;
          pos[j] = fx0 + Math.cos(a) * rr;
          pos[j + 1] = fy0 + Math.sin(a) * rr;
          const sp = 0.35 + rng() * 0.8;
          vel[j] = Math.cos(a) * sp;
          vel[j + 1] = Math.sin(a) * sp * 0.8 + 0.15;
          const r = rng() * TAU;
          rot[i] = r;
          look[kk + 1] = r;
        }
      }
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const kk = i * 4;
        let x = pos[j];
        let y = pos[j + 1];
        let vx = vel[j];
        let vy = vel[j + 1];
        const ph = phase[i];
        const tvx = wind + Math.sin(time * (0.65 + sway[i] * 5.0) + ph) * sway[i];
        const tvy = -fall[i] + Math.cos(time * 0.9 + ph * 1.7) * 0.025;
        vx += (tvx - vx) * k;
        vy += (tvy - vy) * k;
        if (pstr > 0.01) {
          const dx = x - px;
          const dy = y - py;
          const d2 = dx * dx + dy * dy;
          if (d2 < PR2) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / PR2) * pstr;
            vx += (nx * 1.5 - ny * 1.1) * f * dt * 5.0;
            vy += (ny * 1.5 + nx * 1.1) * f * dt * 5.0;
            x += (nx * 0.9 - ny * 0.5) * f * dt * 1.6;
            y += (ny * 0.9 + nx * 0.5) * f * dt * 1.6;
          }
        }
        if (fstr > 0.01) {
          const dx = x - fx0;
          const dy = y - fy0;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.49) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.49) * fstr;
            // 面部：轻吸引 + 旋涡；张嘴时转为向外吹散
            const pull = -0.55 + fopen * 1.6;
            vx += (nx * pull - ny * 0.9) * f * dt * 2.6;
            vy += (ny * pull + nx * 0.9) * f * dt * 2.6;
            x += (nx * 0.35 - ny * 0.25) * f * dt;
            y += (ny * 0.35 + nx * 0.25) * f * dt;
          }
        }
        if (h2s > 0.01) {
          const dx = x - h2x;
          const dy = y - h2y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.1764) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.1764) * h2s;
            vx += (nx * -0.45 - ny * 0.85) * f * dt * 2.2;
            vy += (ny * -0.45 + nx * 0.85) * f * dt * 2.2;
          }
        }
        x += vx * dt;
        y += vy * dt;
        if (y < -1.32) {
          y = 1.24;
          x = (rng() * 2 - 1) * mx;
          vx *= 0.25;
          vy = -fall[i];
        } else if (y > 1.4) {
          y = -1.25;
          x = (rng() * 2 - 1) * mx;
          vx *= 0.25;
        }
        if (x > mx) x = -mx;
        else if (x < -mx) x = mx;
        pos[j] = x;
        pos[j + 1] = y;
        vel[j] = vx;
        vel[j + 1] = vy;
        const r = rot[i] + (spin[i] + wind * 0.45) * dt;
        rot[i] = r;
        look[kk + 1] = r;
        look[kk + 3] = baseAlpha[i] * (0.84 + 0.16 * Math.sin(time * 1.6 + ph * 2.7));
      }
      fx.activeCount = n;
    },
    burst(fx, x, y, power) {
      const n = fx.count;
      const rng = fx.rng;
      const { pos, vel, look } = fx;
      const rot = fx.rot;
      const pw = power == null ? 1 : Math.max(0.2, Math.min(1.6, power));
      const m = Math.min(n, Math.max(12, Math.round(n * 0.035 * (0.6 + 0.6 * pw))));
      for (let c = 0; c < m; c++) {
        const i = (rng() * n) | 0;
        const j = i * 2;
        const kk = i * 4;
        const a = rng() * TAU;
        const rr = Math.sqrt(rng()) * 0.18;
        pos[j] = x + Math.cos(a) * rr;
        pos[j + 1] = y + Math.sin(a) * rr;
        const sp = (0.35 + rng() * 0.9) * (0.7 + 0.45 * pw);
        vel[j] = Math.cos(a) * sp;
        vel[j + 1] = Math.sin(a) * sp * 0.75 + 0.22;
        const r = rng() * TAU;
        rot[i] = r;
        look[kk + 1] = r;
      }
      const R2 = 0.55 * 0.55;
      const push = 1.6 * (0.55 + 0.6 * pw);
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const dx = pos[j] - x;
        const dy = pos[j + 1] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          const d = Math.sqrt(d2) + 1e-4;
          const f = 1 - d2 / R2;
          vel[j] += (dx / d) * f * push;
          vel[j + 1] += (dy / d) * f * push + 0.2 * f;
        }
      }
    },
  },

  /* ---------------------------- 星河 ---------------------------- */
  galaxy: {
    palette: 'galaxy',
    shaders: { bg: GALAXY_BG, sprite: GALAXY_SPRITE, additive: true, trail: false },
    init(fx, env) {
      const n = fx.count;
      const rng = fx.rng;
      fx.rad = new Float32Array(n);
      fx.a0 = new Float32Array(n);
      fx.hgt = new Float32Array(n);
      fx.wob = new Float32Array(n);
      fx.wph = new Float32Array(n);
      fx.orb = new Float32Array(n);
      fx.ox = new Float32Array(n);
      fx.oy = new Float32Array(n);
      const { look, extra } = fx;
      const arms = 3;
      for (let i = 0; i < n; i++) {
        const k = i * 4;
        const arm = i % arms;
        const r = Math.pow(rng(), 0.7) * 1.0 + 0.03;
        const a0 = arm * (TAU / arms) + r * 4.7 + (rng() + rng() - 1) * (0.16 + 0.5 * r);
        const hgt = (rng() + rng() - 1) * (0.025 + 0.075 * r);
        const wph = rng() * TAU;
        const size = 0.0065 + Math.pow(rng(), 2.0) * 0.016 + (rng() < 0.04 ? 0.02 : 0);
        const near = 1 - Math.min(1, r);
        const alpha = 0.32 + near * 0.26 + rng() * 0.26;
        fx.rad[i] = r;
        fx.a0[i] = a0;
        fx.hgt[i] = hgt;
        fx.wob[i] = 0.012 + rng() * 0.03;
        fx.wph[i] = wph;
        fx.orb[i] = 0.17 + (rng() - 0.5) * 0.035 + 0.06 / (0.45 + r);
        look[k] = size;
        look[k + 1] = 0;
        look[k + 2] = clamp01(r * 0.72 + rng() * 0.42);
        look[k + 3] = Math.min(1, alpha);
        extra[k] = rng();
        extra[k + 1] = rng();
        extra[k + 2] = arm;
        extra[k + 3] = 0;
      }
      fx.activeCount = n;
    },
    update(fx, dt, time, pointer, click, face, hand2) {
      const n = fx.count;
      const { pos } = fx;
      const { rad, a0, hgt, wob, wph, orb, ox, oy } = fx;
      const aspect = fx.aspect;
      const fit = Math.min(1, aspect / 0.95);
      const pstr = pointer.strength;
      const px = pointer.x;
      const py = pointer.y;
      const cAge = click.age;
      const ckx = click.x;
      const cky = click.y;
      const cpower = click.power == null ? 1 : click.power;
      const fstr = face.strength;
      const fopen = face.open;
      const fx0 = face.x;
      const fy0 = face.y;
      const h2s = hand2.strength;
      const h2x = hand2.x;
      const h2y = hand2.y;
      const R2 = 0.56 * 0.56;
      const damp = Math.exp(-dt * 1.7);
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const r = rad[i] + wob[i] * Math.sin(time * 0.6 + wph[i]);
        const ang = a0[i] + time * orb[i] + 0.07 * Math.sin(time * 0.37 + wph[i] * 1.6);
        const X = Math.cos(ang) * r;
        const Z = Math.sin(ang) * r;
        const bx = X * 0.92 * fit;
        const by = Z * 0.4 * 0.92 + hgt[i] * 0.9 + 0.04;
        let dx = ox[i];
        let dy = oy[i];
        if (pstr > 0.01) {
          const ddx = px - bx;
          const ddy = py - by;
          const d2 = ddx * ddx + ddy * ddy;
          if (d2 < R2) {
            const d = Math.sqrt(d2) + 1e-3;
            const f = (1 - d2 / R2) * pstr;
            dx += (ddx / d * 0.35 - ddy / d * 0.75) * f * dt * 2.0;
            dy += (ddy / d * 0.35 + ddx / d * 0.75) * f * dt * 2.0;
          }
        }
        if (fstr > 0.01) {
          const ddx = fx0 - bx;
          const ddy = fy0 - by;
          const d2 = ddx * ddx + ddy * ddy;
          if (d2 < 0.64) {
            const d = Math.sqrt(d2) + 1e-3;
            const f = (1 - d2 / 0.64) * fstr;
            dx += (ddx / d * 0.55 - ddy / d * 0.85) * f * dt * 2.4;
            dy += (ddy / d * 0.55 + ddx / d * 0.85) * f * dt * 2.4;
          }
          // 张嘴：以面部为圆心的环形波把星尘向外推
          if (fopen > 0.04) {
            const odx = bx - fx0;
            const ody = by - fy0;
            const od = Math.sqrt(odx * odx + ody * ody) + 1e-3;
            const ringF = 0.14 + 0.46 * fopen;
            const drF = od - ringF;
            const bandF = Math.exp(-(drF * drF) / 0.02) * fopen * fstr;
            dx += (odx / od) * bandF * dt * 1.5;
            dy += (ody / od) * bandF * dt * 1.5;
          }
        }
        if (h2s > 0.01) {
          const ddx = h2x - bx;
          const ddy = h2y - by;
          const d2 = ddx * ddx + ddy * ddy;
          if (d2 < 0.36) {
            const d = Math.sqrt(d2) + 1e-3;
            const f = (1 - d2 / 0.36) * h2s;
            dx += (ddx / d * 0.4 - ddy / d * 0.75) * f * dt * 2.0;
            dy += (ddy / d * 0.4 + ddx / d * 0.75) * f * dt * 2.0;
          }
        }
        if (cAge < 1.8) {
          const ddx = bx - ckx;
          const ddy = by - cky;
          const d = Math.sqrt(ddx * ddx + ddy * ddy) + 1e-3;
          const ring = cAge * 2.35;
          const dr = d - ring;
          const band = Math.exp(-(dr * dr) / 0.0121) * Math.exp(-cAge * 1.9);
          dx += (ddx / d) * band * dt * 1.6 * (0.45 + 0.55 * cpower);
          dy += (ddy / d) * band * dt * 1.6 * (0.45 + 0.55 * cpower);
        }
        dx *= damp;
        dy *= damp;
        const om = Math.sqrt(dx * dx + dy * dy);
        if (om > 0.9) {
          const s = 0.9 / om;
          dx *= s;
          dy *= s;
        }
        ox[i] = dx;
        oy[i] = dy;
        pos[j] = bx + dx;
        pos[j + 1] = by + dy;
      }
      fx.activeCount = n;
    },
    burst() {
      // 点击冲击波在 update 里按 click.age 计算
    },
  },

  /* ---------------------------- 极光 ---------------------------- */
  aurora: {
    palette: 'aurora',
    shaders: { bg: AURORA_BG, sprite: AURORA_SPRITE, additive: true, trail: false },
    init(fx, env) {
      const n = fx.count;
      const rng = fx.rng;
      const aspect = env.aspect;
      fx.drift = new Float32Array(n);
      fx.rise = new Float32Array(n);
      fx.phase = new Float32Array(n);
      fx.wob = new Float32Array(n);
      fx.baseAlpha = new Float32Array(n);
      const { pos, vel, look, extra } = fx;
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const k = i * 4;
        const size = 0.0035 + Math.pow(rng(), 2.2) * 0.007 + (rng() < 0.03 ? 0.009 : 0);
        const alpha = 0.12 + rng() * 0.34;
        pos[j] = (rng() * 2 - 1) * (aspect + 0.15);
        pos[j + 1] = rng() * 2.05 - 0.8;
        vel[j] = 0;
        vel[j + 1] = 0;
        fx.drift[i] = (rng() * 2 - 1) * 0.035 + 0.02;
        fx.rise[i] = 0.015 + rng() * 0.06;
        fx.phase[i] = rng() * TAU;
        fx.wob[i] = 0.01 + rng() * 0.035;
        fx.baseAlpha[i] = alpha;
        look[k] = size;
        look[k + 1] = 0;
        look[k + 2] = rng();
        look[k + 3] = alpha;
        extra[k] = rng();
        extra[k + 1] = rng();
        extra[k + 2] = 0;
        extra[k + 3] = 0;
      }
      fx.emitTimer = 0;
      fx.activeCount = n;
    },
    update(fx, dt, time, pointer, click, face, hand2) {
      const n = fx.count;
      const { pos, vel, look } = fx;
      const { drift, rise, phase, wob, baseAlpha } = fx;
      const aspect = fx.aspect;
      const rng = fx.rng;
      const pstr = pointer.strength;
      const px = pointer.x;
      const py = pointer.y;
      const PR2 = 0.5 * 0.5;
      const mx = aspect + 0.15;
      const k = Math.min(1, dt * 1.5);
      const fstr = face.strength;
      const fopen = face.open;
      const fx0 = face.x;
      const fy0 = face.y;
      const h2s = hand2.strength;
      const h2x = hand2.x;
      const h2y = hand2.y;
      // 张嘴时从面部持续飘出光尘
      if (fx.emitTimer > 0) fx.emitTimer -= dt;
      if (fstr > 0.2 && fopen > 0.3 && fx.emitTimer <= 0) {
        fx.emitTimer = 0.11;
        const m = 3 + Math.floor(fopen * 6);
        for (let c = 0; c < m; c++) {
          const i = (rng() * n) | 0;
          const j = i * 2;
          const kk = i * 4;
          const a = rng() * TAU;
          const rr = Math.sqrt(rng()) * 0.14;
          pos[j] = fx0 + Math.cos(a) * rr;
          pos[j + 1] = fy0 + Math.sin(a) * rr;
          const sp = 0.25 + rng() * 0.65;
          vel[j] = Math.cos(a) * sp;
          vel[j + 1] = Math.sin(a) * sp * 0.75 + 0.2;
          look[kk + 2] = rng();
        }
      }
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const kk = i * 4;
        let x = pos[j];
        let y = pos[j + 1];
        let vx = vel[j];
        let vy = vel[j + 1];
        const ph = phase[i];
        const tvx = drift[i] + Math.sin(time * 0.35 + ph) * 0.03 + Math.sin(time * 0.13 + ph * 2.0) * 0.02;
        const tvy = rise[i] + Math.sin(time * 0.5 + ph * 1.5) * 0.02;
        vx += (tvx - vx) * k;
        vy += (tvy - vy) * k;
        if (pstr > 0.01) {
          const dx = x - px;
          const dy = y - py;
          const d2 = dx * dx + dy * dy;
          if (d2 < PR2) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / PR2) * pstr;
            vx += (nx * 1.8 - ny * 1.2) * f * dt * 4.5;
            vy += (ny * 1.8 + nx * 1.2) * f * dt * 4.5;
            x += (nx * 0.8 - ny * 0.4) * f * dt * 1.4;
            y += (ny * 0.8 + nx * 0.4) * f * dt * 1.4;
          }
        }
        if (fstr > 0.01) {
          const dx = x - fx0;
          const dy = y - fy0;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.49) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.49) * fstr;
            const pull = -0.45 + fopen * 1.5;
            vx += (nx * pull - ny * 0.95) * f * dt * 2.6;
            vy += (ny * pull + nx * 0.95) * f * dt * 2.6;
            x += (nx * 0.4 - ny * 0.3) * f * dt;
            y += (ny * 0.4 + nx * 0.3) * f * dt;
          }
        }
        if (h2s > 0.01) {
          const dx = x - h2x;
          const dy = y - h2y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.2025) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.2025) * h2s;
            vx += (nx * -0.4 - ny * 0.8) * f * dt * 2.2;
            vy += (ny * -0.4 + nx * 0.8) * f * dt * 2.2;
          }
        }
        x += vx * dt;
        y += vy * dt;
        if (y > 1.28) {
          y = -0.9;
          x = (rng() * 2 - 1) * mx;
          vx *= 0.2;
        } else if (y < -1.25) {
          y = 1.22;
          x = (rng() * 2 - 1) * mx;
        }
        if (x > mx) x = -mx;
        else if (x < -mx) x = mx;
        pos[j] = x;
        pos[j + 1] = y;
        vel[j] = vx;
        vel[j + 1] = vy;
        look[kk + 3] = baseAlpha[i] * (0.8 + 0.2 * Math.sin(time * 1.3 + ph * 2.0));
      }
      fx.activeCount = n;
    },
    burst(fx, x, y, power) {
      const n = fx.count;
      const rng = fx.rng;
      const { pos, vel, look } = fx;
      const pw = power == null ? 1 : Math.max(0.2, Math.min(1.6, power));
      const m = Math.min(n, Math.max(14, Math.round(n * 0.04 * (0.6 + 0.6 * pw))));
      for (let c = 0; c < m; c++) {
        const i = (rng() * n) | 0;
        const j = i * 2;
        const kk = i * 4;
        const a = rng() * TAU;
        const rr = Math.sqrt(rng()) * 0.22;
        pos[j] = x + Math.cos(a) * rr;
        pos[j + 1] = y + Math.sin(a) * rr;
        const sp = (0.25 + rng() * 0.8) * (0.7 + 0.45 * pw);
        vel[j] = Math.cos(a) * sp;
        vel[j + 1] = Math.sin(a) * sp * 0.7 + 0.28;
        look[kk + 2] = rng();
      }
      const R2 = 0.6 * 0.6;
      const push = 1.5 * (0.55 + 0.6 * pw);
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const dx = pos[j] - x;
        const dy = pos[j + 1] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          const d = Math.sqrt(d2) + 1e-4;
          const f = 1 - d2 / R2;
          vel[j] += (dx / d) * f * push;
          vel[j + 1] += (dy / d) * f * push + 0.25 * f;
        }
      }
    },
  },

  /* ---------------------------- 烟花 ---------------------------- */
  fireworks: {
    palette: 'rose',
    shaders: { bg: FIREWORKS_BG, sprite: FIREWORKS_SPRITE, additive: true, trail: true },
    init(fx, env) {
      const n = fx.count;
      const rng = fx.rng;
      const aspect = env.aspect;
      fx.kind = new Uint8Array(n);
      fx.life = new Float32Array(n);
      fx.maxLife = new Float32Array(n);
      fx.baseSize = new Float32Array(n);
      fx.grav = new Float32Array(n);
      fx.drag = new Float32Array(n);
      fx.baseAlpha = new Float32Array(n);
      fx.ambientCount = Math.max(40, Math.round(n * 0.28));
      fx.cursor = fx.ambientCount;
      fx.burstScale = env.density === 'low' ? 0.68 : env.density === 'high' ? 1.55 : 1.0;
      fx.interval = env.density === 'low' ? 1.05 : env.density === 'high' ? 0.6 : 0.82;
      fx.autoTimer = 0.35 + rng() * 0.3;
      fx.emitTimer = 0;
      const { pos, vel, look, extra } = fx;
      // 夜空里缓缓飘动的萤火 / 余烬尘
      for (let i = 0; i < fx.ambientCount; i++) {
        const j = i * 2;
        const k = i * 4;
        pos[j] = (rng() * 2 - 1) * (aspect + 0.1);
        pos[j + 1] = rng() * 2.1 - 1.0;
        vel[j] = 0;
        vel[j + 1] = 0;
        fx.kind[i] = 3;
        fx.life[i] = 1e9;
        fx.maxLife[i] = 1e9;
        fx.baseSize[i] = 0.0035 + rng() * 0.0055;
        fx.baseAlpha[i] = 0.14 + rng() * 0.26;
        fx.grav[i] = 0;
        fx.drag[i] = 0;
        look[k] = fx.baseSize[i];
        look[k + 1] = 0;
        look[k + 2] = rng();
        look[k + 3] = fx.baseAlpha[i];
        extra[k] = rng();
        extra[k + 1] = rng();
        extra[k + 2] = 0;
        extra[k + 3] = 0;
      }
      // 进入效果时立刻有一两朵花火，避免空场
      const seeds = env.density === 'low' ? 1 : 2;
      for (let s = 0; s < seeds; s++) {
        const bx = (rng() * 2 - 1) * Math.min(0.58, aspect * 0.5);
        const by = 0.16 + rng() * 0.44;
        fwExplode(fx, bx, by, (s + Math.floor(rng() * 5)) % 5, 0.85);
      }
      fx.activeCount = fwCount(fx);
    },
    update(fx, dt, time, pointer, click, face, hand2) {
      const n = fx.count;
      const rng = fx.rng;
      const { pos, vel, look, extra } = fx;
      const { kind, life, maxLife, baseSize, grav, drag, baseAlpha } = fx;
      const aspect = fx.aspect;
      const pstr = pointer.strength;
      const px = pointer.x;
      const py = pointer.y;
      const PR2 = 0.32 * 0.32;
      const fstr = face.strength;
      const fopen = face.open;
      const fx0 = face.x;
      const fy0 = face.y;
      const h2s = hand2.strength;
      const h2x = hand2.x;
      const h2y = hand2.y;
      // 张嘴时持续从面部喷出小火星
      if (fx.emitTimer > 0) fx.emitTimer -= dt;
      if (fstr > 0.2 && fopen > 0.28 && fx.emitTimer <= 0) {
        fx.emitTimer = 0.11;
        fwEmitFountain(fx, fx0, fy0, 2 + Math.round(fopen * 9));
      }
      // 自动升空
      fx.autoTimer -= dt;
      if (fx.autoTimer <= 0) {
        fx.autoTimer = fx.interval * (0.7 + rng() * 0.6);
        const tx = (rng() * 2 - 1) * Math.min(0.72, aspect * 0.6);
        const ty = 0.12 + rng() * 0.62;
        fwLaunchRocket(fx, tx, ty);
        if (rng() < 0.28) {
          fwLaunchRocket(fx, -(tx * 0.6 + (rng() - 0.5) * 0.3), 0.2 + rng() * 0.45);
        }
      }
      let alive = 0;
      for (let i = 0; i < n; i++) {
        const kd = kind[i];
        if (kd === 0) continue;
        const j = i * 2;
        const k = i * 4;
        if (kd === 3) {
          alive += 1;
          let x = pos[j];
          let y = pos[j + 1];
          const ph = extra[k] * TAU;
          x += (Math.sin(time * 0.23 + ph) * 0.02 + 0.015) * dt;
          y += (0.014 + 0.018 * Math.sin(time * 0.31 + ph * 2.0)) * dt;
          if (pstr > 0.01) {
            const dx = x - px;
            const dy = y - py;
            const d2 = dx * dx + dy * dy;
            if (d2 < PR2) {
              const d = Math.sqrt(d2) + 1e-3;
              const f = (1 - d2 / PR2) * pstr;
              x += (dx / d * 0.9 - dy / d * 0.4) * f * dt * 1.4;
              y += (dy / d * 0.9 + dx / d * 0.4) * f * dt * 1.4;
            }
          }
          if (fstr > 0.01) {
            const dx = x - fx0;
            const dy = y - fy0;
            const d2 = dx * dx + dy * dy;
            if (d2 < 0.36) {
              const d = Math.sqrt(d2) + 1e-3;
              const nx = dx / d;
              const ny = dy / d;
              const f = (1 - d2 / 0.36) * fstr * (1.0 + fopen);
              x += (nx * -0.35 - ny * 0.55) * f * dt * 1.8;
              y += (ny * -0.35 + nx * 0.55) * f * dt * 1.8;
            }
          }
          if (h2s > 0.01) {
            const dx = x - h2x;
            const dy = y - h2y;
            const d2 = dx * dx + dy * dy;
            if (d2 < 0.16) {
              const d = Math.sqrt(d2) + 1e-3;
              const f = (1 - d2 / 0.16) * h2s;
              x += ((dx / d) * -0.4 - (dy / d) * 0.5) * f * dt * 1.6;
              y += ((dy / d) * -0.4 + (dx / d) * 0.5) * f * dt * 1.6;
            }
          }
          if (y > 1.12) {
            y = -1.05;
            x = (rng() * 2 - 1) * (aspect + 0.1);
          }
          if (x > aspect + 0.1) x = -aspect - 0.1;
          else if (x < -aspect - 0.1) x = aspect + 0.1;
          pos[j] = x;
          pos[j + 1] = y;
          continue;
        }
        life[i] -= dt;
        if (life[i] <= 0) {
          if (kd === 2) {
            fwExplode(fx, pos[j], pos[j + 1], (extra[k + 2] | 0) % 5, 0.72 + 0.3 * extra[k + 3]);
            if (kind[i] === 2) {
              kind[i] = 0;
              look[k + 3] = 0;
            }
          } else {
            kind[i] = 0;
            look[k + 3] = 0;
          }
          continue;
        }
        alive += 1;
        let vx = vel[j];
        let vy = vel[j + 1];
        const dg = drag[i];
        if (dg > 0) {
          const dm = Math.exp(-dg * dt);
          vx *= dm;
          vy *= dm;
        }
        vy -= grav[i] * dt;
        let x = pos[j] + vx * dt;
        let y = pos[j + 1] + vy * dt;
        if (pstr > 0.01) {
          const dx = x - px;
          const dy = y - py;
          const d2 = dx * dx + dy * dy;
          if (d2 < PR2) {
            const d = Math.sqrt(d2) + 1e-3;
            const f = (1 - d2 / PR2) * pstr;
            vx += (dx / d * 0.8 - dy / d * 0.5) * f * dt * 3.0;
            vy += (dy / d * 0.8 + dx / d * 0.5) * f * dt * 3.0;
          }
        }
        if (fstr > 0.01) {
          const dx = x - fx0;
          const dy = y - fy0;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.1764) {
            const d = Math.sqrt(d2) + 1e-3;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.1764) * fstr;
            const pull = -0.35 + fopen * 1.1;
            vx += (nx * pull - ny * 0.4) * f * dt * 2.6;
            vy += (ny * pull + nx * 0.4) * f * dt * 2.6;
          }
        }
        if (h2s > 0.01) {
          const dx = x - h2x;
          const dy = y - h2y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.09) {
            const d = Math.sqrt(d2) + 1e-3;
            const f = (1 - d2 / 0.09) * h2s;
            vx += ((dx / d) * -0.4 - (dy / d) * 0.4) * f * dt * 2.2;
            vy += ((dy / d) * -0.4 + (dx / d) * 0.4) * f * dt * 2.2;
          }
        }
        pos[j] = x;
        pos[j + 1] = y;
        vel[j] = vx;
        vel[j + 1] = vy;
        const frac = life[i] / maxLife[i];
        if (kd === 2) {
          look[k] = baseSize[i];
          look[k + 3] = 0.85 + 0.15 * Math.sin(time * 24.0 + extra[k] * 30.0);
        } else {
          const fade = Math.min(1, frac * 2.0);
          const flick = 0.62 + 0.38 * Math.sin(time * (7.0 + extra[k] * 9.0) + extra[k] * 40.0);
          look[k] = baseSize[i] * (0.55 + 0.45 * frac);
          look[k + 3] = baseAlpha[i] * fade * (0.55 + 0.45 * flick);
        }
      }
      fx.activeCount = alive;
    },
    burst(fx, x, y, power) {
      fwExplode(fx, x, y, Math.floor(fx.rng() * 5), power == null ? 1 : power);
      fx.activeCount = fwCount(fx);
    },
  },

  /* ---------------------------- 余烬 ---------------------------- */
  embers: {
    palette: 'ember',
    shaders: { bg: EMBERS_BG, sprite: EMBERS_SPRITE, additive: true, trail: false },
    init(fx, env) {
      const n = fx.count;
      const rng = fx.rng;
      const aspect = env.aspect;
      fx.rise = new Float32Array(n);
      fx.phase = new Float32Array(n);
      fx.wob = new Float32Array(n);
      fx.freq = new Float32Array(n);
      fx.baseAlpha = new Float32Array(n);
      const { pos, vel, look, extra } = fx;
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const k = i * 4;
        const size = 0.006 + Math.pow(rng(), 2.3) * 0.026;
        const alpha = 0.32 + rng() * 0.46;
        pos[j] = (rng() + rng() - 1) * (aspect + 0.3);
        pos[j + 1] = rng() * 2.5 - 1.25;
        vel[j] = 0;
        vel[j + 1] = 0;
        fx.rise[i] = 0.07 + rng() * 0.2;
        fx.phase[i] = rng() * TAU;
        fx.wob[i] = 0.02 + rng() * 0.06;
        fx.freq[i] = 0.5 + rng() * 1.2;
        fx.baseAlpha[i] = alpha;
        look[k] = size;
        look[k + 1] = 0;
        look[k + 2] = rng();
        look[k + 3] = alpha;
        extra[k] = rng();
        extra[k + 1] = rng();
        extra[k + 2] = 0;
        extra[k + 3] = 0;
      }
      fx.emitTimer = 0;
      fx.activeCount = n;
    },
    update(fx, dt, time, pointer, click, face, hand2) {
      const n = fx.count;
      const { pos, vel, look } = fx;
      const { rise, phase, wob, freq, baseAlpha } = fx;
      const aspect = fx.aspect;
      const rng = fx.rng;
      const wind = 0.05 * Math.sin(time * 0.27) + 0.025 * Math.sin(time * 0.71 + 1.1);
      const pstr = pointer.strength;
      const px = pointer.x;
      const py = pointer.y;
      const PR2 = 0.55 * 0.55;
      const k = Math.min(1, dt * 1.9);
      const fstr = face.strength;
      const fopen = face.open;
      const fx0 = face.x;
      const fy0 = face.y;
      const h2s = hand2.strength;
      const h2x = hand2.x;
      const h2y = hand2.y;
      // 张嘴时从面部持续喷出余烬
      if (fx.emitTimer > 0) fx.emitTimer -= dt;
      if (fstr > 0.2 && fopen > 0.3 && fx.emitTimer <= 0) {
        fx.emitTimer = 0.1;
        const m = 2 + Math.floor(fopen * 5);
        for (let c = 0; c < m; c++) {
          const i = (rng() * n) | 0;
          const j = i * 2;
          const kk = i * 4;
          const a = rng() * TAU;
          const rr = Math.sqrt(rng()) * 0.16;
          pos[j] = fx0 + Math.cos(a) * rr;
          pos[j + 1] = fy0 + Math.sin(a) * rr;
          const sp = 0.3 + rng() * 0.85;
          vel[j] = Math.cos(a) * sp;
          vel[j + 1] = Math.sin(a) * sp * 0.8 + 0.25;
          look[kk + 0] = 0.006 + Math.pow(rng(), 2.0) * 0.022;
          look[kk + 2] = rng();
        }
      }
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const kk = i * 4;
        let x = pos[j];
        let y = pos[j + 1];
        let vx = vel[j];
        let vy = vel[j + 1];
        const ph = phase[i];
        const tvx = wind + Math.sin(time * freq[i] + ph) * wob[i] + Math.sin(time * 0.19 + ph * 1.7) * 0.03;
        const tvy = rise[i] + Math.sin(time * freq[i] * 0.8 + ph * 1.4) * 0.022;
        vx += (tvx - vx) * k;
        vy += (tvy - vy) * k;
        if (pstr > 0.01) {
          const dx = x - px;
          const dy = y - py;
          const d2 = dx * dx + dy * dy;
          if (d2 < PR2) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / PR2) * pstr;
            vx += (nx * 1.3 - ny * 1.4) * f * dt * 4.2;
            vy += (ny * 1.3 + nx * 1.4) * f * dt * 4.2;
            x += (nx * 0.6 - ny * 0.35) * f * dt * 1.2;
            y += (ny * 0.6 + nx * 0.35) * f * dt * 1.2;
          }
        }
        if (fstr > 0.01) {
          const dx = x - fx0;
          const dy = y - fy0;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.5625) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.5625) * fstr;
            const pull = -0.5 + fopen * 1.5;
            vx += (nx * pull - ny * 1.0) * f * dt * 3.2;
            vy += (ny * pull + nx * 1.0) * f * dt * 3.2;
            x += (nx * 0.4 - ny * 0.3) * f * dt;
            y += (ny * 0.4 + nx * 0.3) * f * dt;
          }
        }
        if (h2s > 0.01) {
          const dx = x - h2x;
          const dy = y - h2y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.25) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.25) * h2s;
            vx += (nx * -0.45 - ny * 0.85) * f * dt * 2.4;
            vy += (ny * -0.45 + nx * 0.85) * f * dt * 2.4;
          }
        }
        x += vx * dt;
        y += vy * dt;
        if (y > 1.36) {
          y = -1.12 - rng() * 0.1;
          x = (rng() + rng() - 1) * (aspect + 0.3);
          vx *= 0.2;
          vy = rise[i];
        }
        if (x > aspect + 0.25) x = -aspect - 0.25;
        else if (x < -aspect - 0.25) x = aspect + 0.25;
        pos[j] = x;
        pos[j + 1] = y;
        vel[j] = vx;
        vel[j + 1] = vy;
        const topFade = 1 - clamp01((y - 0.35) / 0.85);
        look[kk + 3] = baseAlpha[i] * topFade * (0.76 + 0.24 * Math.sin(time * (1.0 + freq[i]) + ph * 2.6));
      }
      fx.activeCount = n;
    },
    burst(fx, x, y, power) {
      const n = fx.count;
      const rng = fx.rng;
      const { pos, vel, look } = fx;
      const pw = power == null ? 1 : Math.max(0.2, Math.min(1.6, power));
      const m = Math.min(n, Math.max(12, Math.round(n * 0.04 * (0.6 + 0.6 * pw))));
      for (let c = 0; c < m; c++) {
        const i = (rng() * n) | 0;
        const j = i * 2;
        const kk = i * 4;
        const a = rng() * TAU;
        const rr = Math.sqrt(rng()) * 0.2;
        pos[j] = x + Math.cos(a) * rr;
        pos[j + 1] = y + Math.sin(a) * rr;
        const sp = (0.3 + rng() * 0.95) * (0.7 + 0.45 * pw);
        vel[j] = Math.cos(a) * sp;
        vel[j + 1] = Math.sin(a) * sp * 0.75 + 0.25;
        look[kk + 2] = rng();
        look[kk + 0] = 0.006 + Math.pow(rng(), 2.0) * 0.022;
      }
      const R2 = 0.6 * 0.6;
      const push = 1.4 * (0.55 + 0.6 * pw);
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const dx = pos[j] - x;
        const dy = pos[j + 1] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          const d = Math.sqrt(d2) + 1e-4;
          const f = 1 - d2 / R2;
          vel[j] += (dx / d) * f * push;
          vel[j + 1] += (dy / d) * f * push + 0.15 * f;
        }
      }
    },
  },

  /* ---------------------------- 深海 ---------------------------- */
  bubbles: {
    palette: 'ocean',
    shaders: { bg: BUBBLES_BG, sprite: BUBBLES_SPRITE, additive: false, trail: false },
    init(fx, env) {
      const n = fx.count;
      const rng = fx.rng;
      const aspect = env.aspect;
      fx.rise = new Float32Array(n);
      fx.wob = new Float32Array(n);
      fx.freq = new Float32Array(n);
      fx.phase = new Float32Array(n);
      fx.baseAlpha = new Float32Array(n);
      const { pos, vel, look, extra } = fx;
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const k = i * 4;
        const big = rng() < 0.22;
        const size = big ? 0.016 + Math.pow(rng(), 1.6) * 0.048 : 0.0035 + Math.pow(rng(), 1.6) * 0.008;
        const alpha = big ? 0.48 + rng() * 0.38 : 0.16 + rng() * 0.32;
        pos[j] = (rng() * 2 - 1) * (aspect + 0.12);
        pos[j + 1] = rng() * 2.6 - 1.3;
        vel[j] = 0;
        vel[j + 1] = 0;
        fx.rise[i] = big ? 0.045 + rng() * 0.11 : 0.07 + rng() * 0.16;
        fx.wob[i] = big ? 0.03 + rng() * 0.07 : 0.015 + rng() * 0.04;
        fx.freq[i] = 0.45 + rng() * 1.2;
        fx.phase[i] = rng() * TAU;
        fx.baseAlpha[i] = alpha;
        look[k] = size;
        look[k + 1] = 0;
        look[k + 2] = rng();
        look[k + 3] = alpha;
        extra[k] = rng();
        extra[k + 1] = rng();
        extra[k + 2] = 0;
        extra[k + 3] = 0;
      }
      fx.emitTimer = 0;
      fx.activeCount = n;
    },
    update(fx, dt, time, pointer, click, face, hand2) {
      const n = fx.count;
      const { pos, vel, look } = fx;
      const { rise, wob, freq, phase, baseAlpha } = fx;
      const aspect = fx.aspect;
      const rng = fx.rng;
      const wind = 0.03 * Math.sin(time * 0.21);
      const pstr = pointer.strength;
      const px = pointer.x;
      const py = pointer.y;
      const PR2 = 0.62 * 0.62;
      const k = Math.min(1, dt * 1.7);
      const fstr = face.strength;
      const fopen = face.open;
      const fx0 = face.x;
      const fy0 = face.y;
      const h2s = hand2.strength;
      const h2x = hand2.x;
      const h2y = hand2.y;
      // 张嘴时从面部持续冒出小气泡
      if (fx.emitTimer > 0) fx.emitTimer -= dt;
      if (fstr > 0.2 && fopen > 0.3 && fx.emitTimer <= 0) {
        fx.emitTimer = 0.12;
        const m = 1 + Math.floor(fopen * 4);
        for (let c = 0; c < m; c++) {
          const i = (rng() * n) | 0;
          const j = i * 2;
          const kk = i * 4;
          const a = rng() * TAU;
          const rr = Math.sqrt(rng()) * 0.16;
          pos[j] = fx0 + Math.cos(a) * rr;
          pos[j + 1] = fy0 + Math.sin(a) * rr;
          const sp = 0.25 + rng() * 0.55;
          vel[j] = Math.cos(a) * sp;
          vel[j + 1] = Math.sin(a) * sp * 0.8 + 0.1;
          look[kk + 0] = 0.004 + Math.pow(rng(), 1.6) * 0.012;
          look[kk + 2] = rng();
        }
      }
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const kk = i * 4;
        let x = pos[j];
        let y = pos[j + 1];
        let vx = vel[j];
        let vy = vel[j + 1];
        const ph = phase[i];
        const tvx = wind + Math.sin(time * freq[i] + ph) * wob[i] + Math.sin(time * 0.3 + ph * 2.0) * 0.02;
        const tvy = rise[i] + Math.sin(time * freq[i] * 0.8 + ph * 1.2) * 0.02;
        vx += (tvx - vx) * k;
        vy += (tvy - vy) * k;
        if (pstr > 0.01) {
          const dx = x - px;
          const dy = y - py;
          const d2 = dx * dx + dy * dy;
          if (d2 < PR2) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / PR2) * pstr;
            vx += (nx * 1.4 - ny * 1.0) * f * dt * 4.5;
            vy += (ny * 1.4 + nx * 1.0) * f * dt * 4.5;
            x += (nx * 0.8 - ny * 0.4) * f * dt * 1.2;
            y += (ny * 0.8 + nx * 0.4) * f * dt * 1.2;
          }
        }
        if (fstr > 0.01) {
          const dx = x - fx0;
          const dy = y - fy0;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.64) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.64) * fstr;
            const pull = -0.55 + fopen * 1.8;
            vx += (nx * pull - ny * 0.9) * f * dt * 3.0;
            vy += (ny * pull + nx * 0.9) * f * dt * 3.0;
            x += (nx * 0.45 - ny * 0.3) * f * dt;
            y += (ny * 0.45 + nx * 0.3) * f * dt;
          }
        }
        if (h2s > 0.01) {
          const dx = x - h2x;
          const dy = y - h2y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.36) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.36) * h2s;
            vx += (nx * 1.0 - ny * 0.8) * f * dt * 3.0;
            vy += (ny * 1.0 + nx * 0.8) * f * dt * 3.0;
          }
        }
        x += vx * dt;
        y += vy * dt;
        if (y > 1.28) {
          y = -1.16;
          x = (rng() * 2 - 1) * (aspect + 0.1);
          vx *= 0.2;
          vy = rise[i];
        } else if (y < -1.42) {
          y = 1.2;
          x = (rng() * 2 - 1) * (aspect + 0.1);
        }
        if (x > aspect + 0.2) x = -aspect - 0.2;
        else if (x < -aspect - 0.2) x = aspect + 0.2;
        pos[j] = x;
        pos[j + 1] = y;
        vel[j] = vx;
        vel[j + 1] = vy;
        look[kk + 3] = baseAlpha[i] * (0.86 + 0.14 * Math.sin(time * 0.9 + ph * 2.0));
      }
      fx.activeCount = n;
    },
    burst(fx, x, y, power) {
      const n = fx.count;
      const rng = fx.rng;
      const { pos, vel, look } = fx;
      const pw = power == null ? 1 : Math.max(0.2, Math.min(1.6, power));
      const m = Math.min(n, Math.max(10, Math.round(n * 0.03 * (0.6 + 0.6 * pw))));
      for (let c = 0; c < m; c++) {
        const i = (rng() * n) | 0;
        const j = i * 2;
        const kk = i * 4;
        const a = rng() * TAU;
        const rr = Math.sqrt(rng()) * 0.22;
        pos[j] = x + Math.cos(a) * rr;
        pos[j + 1] = y + Math.sin(a) * rr;
        const sp = (0.22 + rng() * 0.6) * (0.7 + 0.45 * pw);
        vel[j] = Math.cos(a) * sp;
        vel[j + 1] = Math.sin(a) * sp * 0.8 + 0.12;
        look[kk + 2] = rng();
      }
      const R2 = 0.7 * 0.7;
      const push = 1.5 * (0.55 + 0.6 * pw);
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const dx = pos[j] - x;
        const dy = pos[j + 1] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          const d = Math.sqrt(d2) + 1e-4;
          const f = 1 - d2 / R2;
          vel[j] += (dx / d) * f * push;
          vel[j + 1] += (dy / d) * f * push + 0.08 * f;
        }
      }
    },
  },

  /* ---------------------------- 雪境 ---------------------------- */
  snow: {
    palette: 'frost',
    shaders: { bg: SNOW_BG, sprite: SNOW_SPRITE, additive: false, trail: false },
    init(fx, env) {
      const n = fx.count;
      const rng = fx.rng;
      const aspect = env.aspect;
      fx.fall = new Float32Array(n);
      fx.sway = new Float32Array(n);
      fx.phase = new Float32Array(n);
      fx.baseAlpha = new Float32Array(n);
      fx.rot = new Float32Array(n);
      fx.spin = new Float32Array(n);
      const { pos, vel, look, extra } = fx;
      const mx = aspect + 0.25;
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const k = i * 4;
        const size = 0.008 + Math.pow(rng(), 1.9) * 0.03;
        const alpha = 0.42 + rng() * 0.44;
        const rot = rng() * TAU;
        const spin = (rng() * 2 - 1) * (0.25 + rng() * 0.85);
        const phase = rng() * TAU;
        pos[j] = (rng() * 2 - 1) * mx;
        pos[j + 1] = rng() * 2.6 - 1.3;
        vel[j] = 0;
        vel[j + 1] = 0;
        fx.fall[i] = 0.035 + rng() * 0.085;
        fx.sway[i] = 0.015 + rng() * 0.045;
        fx.phase[i] = phase;
        fx.baseAlpha[i] = alpha;
        fx.rot[i] = rot;
        fx.spin[i] = spin;
        look[k] = size;
        look[k + 1] = rot;
        look[k + 2] = rng();
        look[k + 3] = alpha;
        extra[k] = rng();
        extra[k + 1] = rng();
        extra[k + 2] = phase;
        extra[k + 3] = spin;
      }
      fx.emitTimer = 0;
      fx.activeCount = n;
    },
    update(fx, dt, time, pointer, click, face, hand2) {
      const n = fx.count;
      const { pos, vel, look } = fx;
      const { fall, sway, phase, baseAlpha, rot, spin } = fx;
      const aspect = fx.aspect;
      const rng = fx.rng;
      const wind = 0.055 + 0.04 * Math.sin(time * 0.19) + 0.025 * Math.sin(time * 0.47 + 1.1);
      const pstr = pointer.strength;
      const px = pointer.x;
      const py = pointer.y;
      const PR2 = 0.42 * 0.42;
      const k = Math.min(1, dt * 1.5);
      const mx = aspect + 0.25;
      const fstr = face.strength;
      const fopen = face.open;
      const fx0 = face.x;
      const fy0 = face.y;
      const h2s = hand2.strength;
      const h2x = hand2.x;
      const h2y = hand2.y;
      if (fx.emitTimer > 0) fx.emitTimer -= dt;
      if (fstr > 0.2 && fopen > 0.35 && fx.emitTimer <= 0) {
        fx.emitTimer = 0.13;
        const m = 2 + Math.floor(fopen * 5);
        for (let c = 0; c < m; c++) {
          const i = (rng() * n) | 0;
          const j = i * 2;
          const kk = i * 4;
          const a = rng() * TAU;
          const rr = Math.sqrt(rng()) * 0.12;
          pos[j] = fx0 + Math.cos(a) * rr;
          pos[j + 1] = fy0 + Math.sin(a) * rr;
          const sp = 0.28 + rng() * 0.62;
          vel[j] = Math.cos(a) * sp;
          vel[j + 1] = Math.sin(a) * sp * 0.8 + 0.08;
          const r = rng() * TAU;
          rot[i] = r;
          look[kk + 1] = r;
        }
      }
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const kk = i * 4;
        let x = pos[j];
        let y = pos[j + 1];
        let vx = vel[j];
        let vy = vel[j + 1];
        const ph = phase[i];
        const tvx = wind + Math.sin(time * (0.55 + sway[i] * 5.0) + ph) * sway[i];
        const tvy = -fall[i] + Math.cos(time * 0.7 + ph * 1.5) * 0.018;
        vx += (tvx - vx) * k;
        vy += (tvy - vy) * k;
        if (pstr > 0.01) {
          const dx = x - px;
          const dy = y - py;
          const d2 = dx * dx + dy * dy;
          if (d2 < PR2) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / PR2) * pstr;
            vx += (nx * 1.2 - ny * 1.35) * f * dt * 5.2;
            vy += (ny * 1.2 + nx * 1.35) * f * dt * 5.2;
            x += (nx * 0.8 - ny * 0.6) * f * dt * 1.7;
            y += (ny * 0.8 + nx * 0.6) * f * dt * 1.7;
          }
        }
        if (fstr > 0.01) {
          const dx = x - fx0;
          const dy = y - fy0;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.49) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.49) * fstr;
            const pull = -0.45 + fopen * 1.5;
            vx += (nx * pull - ny * 1.0) * f * dt * 2.8;
            vy += (ny * pull + nx * 1.0) * f * dt * 2.8;
          }
        }
        if (h2s > 0.01) {
          const dx = x - h2x;
          const dy = y - h2y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.2) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.2) * h2s;
            vx += (nx * -0.4 - ny * 0.9) * f * dt * 2.4;
            vy += (ny * -0.4 + nx * 0.9) * f * dt * 2.4;
          }
        }
        x += vx * dt;
        y += vy * dt;
        if (y < -1.32) {
          y = 1.24;
          x = (rng() * 2 - 1) * mx;
          vx *= 0.25;
          vy = -fall[i];
        } else if (y > 1.4) {
          y = -1.25;
          x = (rng() * 2 - 1) * mx;
          vx *= 0.25;
        }
        if (x > mx) x = -mx;
        else if (x < -mx) x = mx;
        pos[j] = x;
        pos[j + 1] = y;
        vel[j] = vx;
        vel[j + 1] = vy;
        const r = rot[i] + spin[i] * dt * 0.8;
        rot[i] = r;
        look[kk + 1] = r;
        look[kk + 3] = baseAlpha[i] * (0.78 + 0.22 * Math.sin(time * 1.2 + ph * 2.5));
      }
      fx.activeCount = n;
    },
    burst(fx, x, y, power) {
      const n = fx.count;
      const rng = fx.rng;
      const { pos, vel, look } = fx;
      const pw = power == null ? 1 : Math.max(0.2, Math.min(1.6, power));
      const m = Math.min(n, Math.max(14, Math.round(n * 0.04 * (0.6 + 0.6 * pw))));
      for (let c = 0; c < m; c++) {
        const i = (rng() * n) | 0;
        const j = i * 2;
        const kk = i * 4;
        const a = rng() * TAU;
        const rr = Math.sqrt(rng()) * 0.2;
        pos[j] = x + Math.cos(a) * rr;
        pos[j + 1] = y + Math.sin(a) * rr;
        const sp = (0.4 + rng() * 1.0) * (0.7 + 0.45 * pw);
        vel[j] = Math.cos(a) * sp;
        vel[j + 1] = Math.sin(a) * sp * 0.85 + 0.18;
        look[kk + 3] = 0.5 + rng() * 0.4;
      }
      const R2 = 0.62 * 0.62;
      const push = 1.8 * (0.55 + 0.6 * pw);
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const dx = pos[j] - x;
        const dy = pos[j + 1] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          const d = Math.sqrt(d2) + 1e-4;
          const f = 1 - d2 / R2;
          vel[j] += (dx / d) * f * push;
          vel[j + 1] += (dy / d) * f * push + 0.1 * f;
        }
      }
    },
  },

  /* ---------------------------- 萤火 ---------------------------- */
  fireflies: {
    palette: 'firefly',
    shaders: { bg: FIREFLY_BG, sprite: FIREFLY_SPRITE, additive: true, trail: false },
    init(fx, env) {
      const n = fx.count;
      const rng = fx.rng;
      const aspect = env.aspect;
      fx.phase = new Float32Array(n);
      fx.freq = new Float32Array(n);
      fx.amp = new Float32Array(n);
      fx.baseAlpha = new Float32Array(n);
      const { pos, vel, look, extra } = fx;
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const k = i * 4;
        const size = 0.006 + Math.pow(rng(), 1.7) * 0.02;
        const alpha = 0.5 + rng() * 0.45;
        pos[j] = (rng() * 2 - 1) * (aspect + 0.16);
        pos[j + 1] = (rng() * 2 - 1) * 1.16;
        vel[j] = (rng() * 2 - 1) * 0.08;
        vel[j + 1] = (rng() * 2 - 1) * 0.08;
        fx.phase[i] = rng() * TAU;
        fx.freq[i] = 0.25 + rng() * 0.85;
        fx.amp[i] = 0.03 + rng() * 0.08;
        fx.baseAlpha[i] = alpha;
        look[k] = size;
        look[k + 1] = 0;
        look[k + 2] = rng();
        look[k + 3] = alpha;
        extra[k] = rng();
        extra[k + 1] = rng();
        extra[k + 2] = 0;
        extra[k + 3] = 0;
      }
      fx.activeCount = n;
    },
    update(fx, dt, time, pointer, click, face, hand2) {
      const n = fx.count;
      const { pos, vel, look } = fx;
      const { phase, freq, amp, baseAlpha } = fx;
      const aspect = fx.aspect;
      const pstr = pointer.strength;
      const px = pointer.x;
      const py = pointer.y;
      const fstr = face.strength;
      const fx0 = face.x;
      const fy0 = face.y;
      const h2s = hand2.strength;
      const h2x = hand2.x;
      const h2y = hand2.y;
      const damp = Math.exp(-dt * 0.8);
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const kk = i * 4;
        let x = pos[j];
        let y = pos[j + 1];
        let vx = vel[j];
        let vy = vel[j + 1];
        const ph = phase[i];
        const fr = freq[i];
        const am = amp[i];
        // 萤火虫式游走：两组不同频率的正弦叠加，再带一点持续漂移
        vx += (Math.sin(time * fr * 1.7 + ph) * am + Math.sin(time * 0.43 + ph * 2.1) * am * 0.7) * dt * 4.2;
        vy += (Math.cos(time * fr * 1.3 + ph * 1.3) * am * 0.8 + Math.sin(time * 0.37 + ph * 0.7) * am * 0.6) * dt * 4.2;
        if (pstr > 0.01) {
          const dx = x - px;
          const dy = y - py;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.36) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.36) * pstr;
            // 指尖轻聚拢并绕指尖缓慢旋转
            vx += (nx * -0.85 - ny * 0.7) * f * dt * 3.4;
            vy += (ny * -0.85 + nx * 0.7) * f * dt * 3.4;
          }
        }
        if (fstr > 0.01) {
          const dx = x - fx0;
          const dy = y - fy0;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.64) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.64) * fstr;
            vx += (nx * -0.5 - ny * 0.8) * f * dt * 2.6;
            vy += (ny * -0.5 + nx * 0.8) * f * dt * 2.6;
          }
        }
        if (h2s > 0.01) {
          const dx = x - h2x;
          const dy = y - h2y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.36) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.36) * h2s;
            vx += (nx * -0.5 - ny * 0.9) * f * dt * 3.0;
            vy += (ny * -0.5 + nx * 0.9) * f * dt * 3.0;
          }
        }
        vx *= damp;
        vy *= damp;
        x += vx * dt;
        y += vy * dt;
        if (x > aspect + 0.22) x = -aspect - 0.22;
        else if (x < -aspect - 0.22) x = aspect + 0.22;
        if (y > 1.24) y = -1.24;
        else if (y < -1.24) y = 1.24;
        pos[j] = x;
        pos[j + 1] = y;
        vel[j] = vx;
        vel[j + 1] = vy;
        const blink = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(time * (0.9 + fr * 0.6) + ph * 2.4));
        look[kk + 3] = baseAlpha[i] * blink;
      }
      fx.activeCount = n;
    },
    burst(fx, x, y, power) {
      const n = fx.count;
      const rng = fx.rng;
      const { pos, vel, look } = fx;
      const pw = power == null ? 1 : Math.max(0.2, Math.min(1.6, power));
      const R2 = 0.75 * 0.75;
      const push = 2.0 * (0.55 + 0.6 * pw);
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const dx = pos[j] - x;
        const dy = pos[j + 1] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          const d = Math.sqrt(d2) + 1e-4;
          const f = 1 - d2 / R2;
          const nx = dx / d;
          const ny = dy / d;
          vel[j] += (nx * 1.2 - ny * 0.6) * f * push;
          vel[j + 1] += (ny * 1.2 + nx * 0.6) * f * push;
          look[i * 4 + 3] = 0.7 + rng() * 0.3;
        }
      }
      const m = Math.min(n, Math.max(8, Math.round(n * 0.012 * pw)));
      for (let c = 0; c < m; c++) {
        const i = (rng() * n) | 0;
        const j = i * 2;
        const a = rng() * TAU;
        const rr = Math.sqrt(rng()) * 0.28;
        pos[j] = x + Math.cos(a) * rr;
        pos[j + 1] = y + Math.sin(a) * rr;
        vel[j] = Math.cos(a) * (0.5 + rng() * 0.9) * pw;
        vel[j + 1] = Math.sin(a) * (0.5 + rng() * 0.9) * pw;
      }
    },
  },

  /* ---------------------------- 庆典 ---------------------------- */
  confetti: {
    palette: 'confetti',
    shaders: { bg: CONFETTI_BG, sprite: CONFETTI_SPRITE, additive: false, trail: false },
    init(fx, env) {
      const n = fx.count;
      const rng = fx.rng;
      const aspect = env.aspect;
      fx.fall = new Float32Array(n);
      fx.spin = new Float32Array(n);
      fx.phase = new Float32Array(n);
      fx.sway = new Float32Array(n);
      fx.baseAlpha = new Float32Array(n);
      fx.rot = new Float32Array(n);
      const { pos, vel, look, extra } = fx;
      const mx = aspect + 0.25;
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const k = i * 4;
        const size = 0.009 + Math.pow(rng(), 1.5) * 0.026;
        const alpha = 0.64 + rng() * 0.32;
        const rot = rng() * TAU;
        const spin = (rng() * 2 - 1) * (2.0 + rng() * 4.5);
        const phase = rng() * TAU;
        pos[j] = (rng() * 2 - 1) * mx;
        pos[j + 1] = rng() * 2.6 - 1.3;
        vel[j] = 0;
        vel[j + 1] = 0;
        fx.fall[i] = 0.12 + rng() * 0.24;
        fx.spin[i] = spin;
        fx.phase[i] = phase;
        fx.sway[i] = 0.04 + rng() * 0.1;
        fx.baseAlpha[i] = alpha;
        fx.rot[i] = rot;
        look[k] = size;
        look[k + 1] = rot;
        look[k + 2] = rng();
        look[k + 3] = alpha;
        extra[k] = rng();
        extra[k + 1] = rng();
        extra[k + 2] = phase;
        extra[k + 3] = spin;
      }
      fx.emitTimer = 0;
      fx.activeCount = n;
    },
    update(fx, dt, time, pointer, click, face, hand2) {
      const n = fx.count;
      const { pos, vel, look } = fx;
      const { fall, spin, phase, sway, baseAlpha, rot } = fx;
      const aspect = fx.aspect;
      const rng = fx.rng;
      const wind = 0.15 + 0.08 * Math.sin(time * 0.27) + 0.04 * Math.sin(time * 0.63 + 0.8);
      const pstr = pointer.strength;
      const px = pointer.x;
      const py = pointer.y;
      const PR2 = 0.42 * 0.42;
      const k = Math.min(1, dt * 2.0);
      const mx = aspect + 0.25;
      const fstr = face.strength;
      const fopen = face.open;
      const fx0 = face.x;
      const fy0 = face.y;
      const h2s = hand2.strength;
      const h2x = hand2.x;
      const h2y = hand2.y;
      if (fx.emitTimer > 0) fx.emitTimer -= dt;
      if (fstr > 0.2 && fopen > 0.35 && fx.emitTimer <= 0) {
        fx.emitTimer = 0.1;
        const m = 3 + Math.floor(fopen * 7);
        for (let c = 0; c < m; c++) {
          const i = (rng() * n) | 0;
          const j = i * 2;
          const kk = i * 4;
          const a = rng() * TAU;
          const rr = Math.sqrt(rng()) * 0.16;
          pos[j] = fx0 + Math.cos(a) * rr;
          pos[j + 1] = fy0 + Math.sin(a) * rr;
          const sp = 0.35 + rng() * 0.8;
          vel[j] = Math.cos(a) * sp;
          vel[j + 1] = Math.sin(a) * sp * 0.9 + 0.16;
          const r = rng() * TAU;
          rot[i] = r;
          look[kk + 1] = r;
          look[kk + 2] = rng();
        }
      }
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const kk = i * 4;
        let x = pos[j];
        let y = pos[j + 1];
        let vx = vel[j];
        let vy = vel[j + 1];
        const ph = phase[i];
        const tvx = wind + Math.sin(time * (1.2 + sway[i] * 4.0) + ph) * sway[i] * 1.3;
        const tvy = -fall[i] + Math.cos(time * 1.6 + ph * 1.6) * 0.045;
        vx += (tvx - vx) * k;
        vy += (tvy - vy) * k;
        if (pstr > 0.01) {
          const dx = x - px;
          const dy = y - py;
          const d2 = dx * dx + dy * dy;
          if (d2 < PR2) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / PR2) * pstr;
            vx += (nx * 1.5 - ny * 1.2) * f * dt * 5.5;
            vy += (ny * 1.5 + nx * 1.2) * f * dt * 5.5;
            x += (nx * 0.9 - ny * 0.5) * f * dt * 1.8;
            y += (ny * 0.9 + nx * 0.5) * f * dt * 1.8;
          }
        }
        if (fstr > 0.01) {
          const dx = x - fx0;
          const dy = y - fy0;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.49) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.49) * fstr;
            const pull = -0.5 + fopen * 1.8;
            vx += (nx * pull - ny * 0.9) * f * dt * 2.8;
            vy += (ny * pull + nx * 0.9) * f * dt * 2.8;
          }
        }
        if (h2s > 0.01) {
          const dx = x - h2x;
          const dy = y - h2y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.2) {
            const d = Math.sqrt(d2) + 1e-4;
            const nx = dx / d;
            const ny = dy / d;
            const f = (1 - d2 / 0.2) * h2s;
            vx += (nx * -0.4 - ny * 0.9) * f * dt * 2.4;
            vy += (ny * -0.4 + nx * 0.9) * f * dt * 2.4;
          }
        }
        x += vx * dt;
        y += vy * dt;
        if (y < -1.32) {
          y = 1.24;
          x = (rng() * 2 - 1) * mx;
          vx *= 0.25;
          vy = -fall[i];
        } else if (y > 1.4) {
          y = -1.25;
          x = (rng() * 2 - 1) * mx;
          vx *= 0.25;
        }
        if (x > mx) x = -mx;
        else if (x < -mx) x = mx;
        pos[j] = x;
        pos[j + 1] = y;
        vel[j] = vx;
        vel[j + 1] = vy;
        const r = rot[i] + (spin[i] + wind * 0.8) * dt;
        rot[i] = r;
        look[kk + 1] = r;
        look[kk + 3] = baseAlpha[i] * (0.82 + 0.18 * Math.sin(time * 2.2 + ph * 2.3));
      }
      fx.activeCount = n;
    },
    burst(fx, x, y, power) {
      const n = fx.count;
      const rng = fx.rng;
      const { pos, vel, look } = fx;
      const pw = power == null ? 1 : Math.max(0.2, Math.min(1.6, power));
      const m = Math.min(n, Math.max(18, Math.round(n * 0.05 * (0.6 + 0.6 * pw))));
      for (let c = 0; c < m; c++) {
        const i = (rng() * n) | 0;
        const j = i * 2;
        const kk = i * 4;
        const a = rng() * TAU;
        const rr = Math.sqrt(rng()) * 0.2;
        pos[j] = x + Math.cos(a) * rr;
        pos[j + 1] = y + Math.sin(a) * rr;
        const sp = (0.55 + rng() * 1.15) * (0.7 + 0.45 * pw);
        vel[j] = Math.cos(a) * sp;
        vel[j + 1] = Math.sin(a) * sp * 0.95 + 0.35;
        const r = rng() * TAU;
        look[kk + 1] = r;
        look[kk + 2] = rng();
        look[kk + 3] = 0.7 + rng() * 0.3;
      }
      const R2 = 0.62 * 0.62;
      const push = 2.2 * (0.55 + 0.6 * pw);
      for (let i = 0; i < n; i++) {
        const j = i * 2;
        const dx = pos[j] - x;
        const dy = pos[j + 1] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          const d = Math.sqrt(d2) + 1e-4;
          const f = 1 - d2 / R2;
          vel[j] += (dx / d) * f * push;
          vel[j + 1] += (dy / d) * f * push + 0.35 * f;
        }
      }
    },
  },
};

/* ------------------------------------------------------------------ */
/* 面板模板                                                            */
/* ------------------------------------------------------------------ */

function buildTemplate() {
  const effectButtons = PARTICLE_EFFECTS.map((e, i) => {
    const ui = FX_UI[e.id];
    return (
      '<button type="button" class="mos-particles-chip' + (i === 0 ? ' is-active' : '') + '" data-effect="' + e.id + '"' +
      ' aria-pressed="' + (i === 0 ? 'true' : 'false') + '" title="' + e.name + '：' + e.desc + '">' +
      '<span class="mos-particles-chip-icon" aria-hidden="true">' + ICON_WRAP_OPEN + ui.icon + ICON_WRAP_CLOSE + '</span>' +
      '<span class="mos-particles-chip-text"><b>' + e.name + '</b><small>' + ui.sub + '</small></span>' +
      '</button>'
    );
  }).join('');

  const densityButtons = PARTICLE_DENSITIES.map((d) => (
    '<button type="button" data-density="' + d.id + '" aria-pressed="' + (d.id === 'medium' ? 'true' : 'false') + '"' +
    ' title="' + d.name + ' · ' + d.count + ' 粒子">' + d.name + '</button>'
  )).join('');

  const paletteButtons = PALETTE_DEFS.map((p) => (
    '<button type="button" class="mos-particles-swatch" data-palette="' + p.id + '" aria-pressed="false"' +
    ' aria-label="' + p.name + '配色" title="' + p.name + '">' +
    '<span style="--s0:' + p.colors[0] + ';--s1:' + p.colors[1] + ';--s2:' + p.colors[2] + '"></span></button>'
  )).join('');

  const pauseIcon =
    '<svg class="mos-particles-icon-pause" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6v12M15 6v12"/></svg>' +
    '<svg class="mos-particles-icon-play" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M8.2 5.6v12.8L18.6 12z"/></svg>';

  const hintIcon = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3.5l5.2 16.2 2.3-6.4 6.5-2.2z"/><path d="M13.6 14.2l4.6 5.2"/></svg>';

  return (
    '<canvas class="mos-particles-canvas" aria-label="粒子实验室画布：移动指针、手势或面部扰动粒子；点击、双击、右键、按住拖动、捏合或张嘴触发不同爆发；滚轮切换效果"></canvas>' +
    '<div class="mos-particles-vignette" aria-hidden="true"></div>' +
    '<div class="mos-particles-cursor" aria-hidden="true"><span></span></div>' +
    '<div class="mos-particles-cursor mos-particles-cursor-2" aria-hidden="true"><span></span></div>' +
    '<div class="mos-particles-face" data-face-marker aria-hidden="true">' +
      '<i class="mos-particles-face-pulse"></i>' +
      '<i class="mos-particles-face-glow"></i>' +
      '<i class="mos-particles-face-ring"></i>' +
      '<i class="mos-particles-face-core"></i>' +
      '<i class="mos-particles-face-mouth"></i>' +
      '<i class="mos-particles-face-cheek mos-particles-face-cheek-l"></i>' +
      '<i class="mos-particles-face-cheek mos-particles-face-cheek-r"></i>' +
    '</div>' +

    '<header class="mos-particles-top">' +
      '<div class="mos-particles-heading">' +
        '<span class="mos-particles-eyebrow"><i></i>PARTICLE LAB <em>粒子实验室</em></span>' +
        '<div class="mos-particles-title-row">' +
          '<h2 class="mos-particles-title" data-title>樱花</h2>' +
          '<span class="mos-particles-badge" data-tag>SAKURA</span>' +
        '</div>' +
        '<p class="mos-particles-desc" data-desc>' + PARTICLE_EFFECTS[0].desc + '</p>' +
      '</div>' +
      '<div class="mos-particles-hud">' +
        '<div class="mos-particles-stat" title="实时帧率"><span>FPS</span><b data-fps>--</b></div>' +
        '<div class="mos-particles-stat" title="当前活跃粒子数"><span>粒子</span><b data-count>--</b></div>' +
        '<button type="button" class="mos-particles-pause" data-pause aria-pressed="false" aria-label="暂停动画" title="暂停 / 继续">' +
          pauseIcon + '<span data-pause-label>暂停</span>' +
        '</button>' +
      '</div>' +
      '<div class="mos-particles-capture" data-particle-capture data-capture-state="idle">' +
        '<div class="mos-particles-capture-bar">' +
          '<div class="mos-particles-capture-info">' +
            '<span class="mos-particles-capture-state"><i aria-hidden="true"></i><b data-capture-status>开启互动</b></span>' +
            '<small data-capture-sub>将请求摄像头权限</small>' +
          '</div>' +
          '<div class="mos-particles-capture-modes" data-capture-modes role="group" aria-label="选择互动捕捉方式">' +
            '<button type="button" data-capture-mode="hand" title="开启手势互动（将请求摄像头权限）">手势</button>' +
            '<button type="button" data-capture-mode="face" title="开启面部互动（将请求摄像头权限）">面部</button>' +
            '<button type="button" data-capture-mode="fusion" title="开启手势 + 面部互动（将请求摄像头权限）">手势+面部</button>' +
          '</div>' +
          '<button type="button" class="mos-particles-capture-stop" data-capture-stop hidden>停止互动</button>' +
        '</div>' +
      '</div>' +
    '</header>' +

    '<div class="mos-particles-bottom">' +
      '<div class="mos-particles-hint">' + hintIcon + '<span data-hint-text>' + FX_UI.sakura.hint + '</span><span class="mos-particles-shortcut">滚轮切换 · 双击大爆发 · 右键冲击波 · 拖动撒粒子</span></div>' +
      '<div class="mos-particles-dock">' +
        '<div class="mos-particles-effects" role="group" aria-label="粒子效果">' + effectButtons + '</div>' +
        '<div class="mos-particles-controls">' +
          '<div class="mos-particles-control">' +
            '<span class="mos-particles-label">密度</span>' +
            '<div class="mos-particles-seg" role="group" aria-label="粒子密度">' + densityButtons + '</div>' +
          '</div>' +
          '<label class="mos-particles-control mos-particles-speed">' +
            '<span class="mos-particles-label">速度 <b data-speed-val>1.0x</b></span>' +
            '<input class="mos-particles-range" type="range" data-speed min="0.25" max="2.5" step="0.05" value="1" aria-label="动画速度" />' +
          '</label>' +
          '<div class="mos-particles-control">' +
            '<span class="mos-particles-label">配色</span>' +
            '<div class="mos-particles-palettes" role="group" aria-label="配色">' + paletteButtons + '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>' +

    '<div class="mos-particles-fallback" data-fallback hidden>' +
      '<div class="mos-particles-fallback-card">' +
        '<span class="mos-particles-eyebrow"><i></i>WEBGL REQUIRED</span>' +
        '<h3>粒子渲染暂不可用</h3>' +
        '<p data-fallback-text>当前环境未能启用 WebGL，粒子效果不会运行。</p>' +
        '<ul class="mos-particles-fallback-tips">' +
          '<li>在浏览器设置中开启“使用硬件加速”后重启浏览器</li>' +
          '<li>更新显卡驱动，或换用 Chrome / Edge / WebView2 访问</li>' +
          '<li>其余页面功能不受影响，可以随时离开本页</li>' +
        '</ul>' +
      '</div>' +
    '</div>' +

    '<div class="mos-particles-lost" data-lost hidden>' +
      '<div class="mos-particles-lost-card">' +
        '<span class="mos-particles-spinner" aria-hidden="true"></span>' +
        '<div><b>渲染上下文丢失</b><span>正在尝试恢复粒子画面，请稍候…</span></div>' +
      '</div>' +
    '</div>'
  );
}

const UNIFORM_NAMES = [
  'uTime', 'uAspect', 'uSizePx', 'uMaxPoint', 'uDensity',
  'uPointer', 'uPointerPower', 'uClick', 'uClickAge', 'uPulse',
  'uFace', 'uFacePower', 'uFaceOpen', 'uFaceSmile', 'uFaceBlink',
  'uCol0', 'uCol1', 'uCol2', 'uCol3', 'uBg0', 'uBg1', 'uBg2', 'uAccent',
  'uRes', 'uTex', 'uFade',
];
const ATTR_NAMES = ['aQ', 'aPos', 'aLook', 'aExtra'];

/* ------------------------------------------------------------------ */
/* 实例                                                                */
/* ------------------------------------------------------------------ */

class ParticleLibrary {
  constructor(root, options) {
    let host = root;
    if (typeof host === 'string') host = document.querySelector(host);
    if (!host || host.nodeType !== 1) {
      throw new TypeError('mountParticleLibrary(root, options): root 必须是已存在的 DOM 容器元素');
    }
    this.host = host;
    this.options = options && typeof options === 'object' ? options : {};
    this.destroyed = false;
    this.paused = false;
    this.hidden = !!document.hidden;
    this.contextLost = false;
    this.glFailed = false;
    this._fallbackReason = '';
    this.effectId = 'sakura';
    this.density = 'medium';
    this.speed = 1;
    this.paletteId = 'rose';
    this.paletteUserSet = false;
    this.fps = 0;
    this.time = 0;
    this.aspect = 1.6;
    this.cssW = 1;
    this.cssH = 1;
    this.dpr = 1;
    this.maxPoint = 64;
    this.maxAttribs = 8;
    this.raf = 0;
    this._lastTs = 0;
    this._fpsTime = 0;
    this._fpsFrames = 0;
    this._stopped = false;
    this._cursorKey = '';
    this.gl = null;
    this.fx = null;
    this.programsFor = null;
    this.programs = new Map();
    this.trail = null;
    this.trailBroken = false;
    this.aux = null;
    this.buffers = null;
    this.quadBuf = null;
    this.loseExt = null;
    this._ro = null;
    this._prevHostPosition = null;
    this._setHostPosition = false;
    this.root = null;
    this.canvas = null;
    this.refs = null;

    this.pointer = { nx: 0.5, ny: 0.5, x: 0, y: 0, strength: 0, inside: false, down: false };
    this._lastDownAt = 0;
    this._lastDownX = 0;
    this._lastDownY = 0;
    this._dragBurstAt = 0;
    this._wheelAt = 0;
    // 0–2 只手；slot 0 为第一/主手，slot 1 为第二只手
    this.hands = [
      { x: 0.5, y: 0.5, active: false, down: false, prevDown: false },
      { x: 0.5, y: 0.5, active: false, down: false, prevDown: false },
    ];
    this.hand2Smooth = { x: 0, y: 0, strength: 0 };
    // 面部互动：归一化坐标 + 张嘴 / 微笑 / 眨眼 0..1
    this.face = { x: 0.5, y: 0.5, active: false, open: 0, smile: 0, blink: 0 };
    this.faceSmooth = { x: 0, y: 0, strength: 0, open: 0, smile: 0, blink: 0 };
    this.click = { x: 0, y: 0, age: 99, power: 1 };
    this.burstCount = 0;
    this.lastBurstSource = null;
    this.lastBurstAt = 0;
    this._faceOpenLatch = false;
    this._faceLastBurstAt = -1e9;
    this._faceUIKey = '';
    this._cursor2Key = '';
    // 页面内互动捕捉状态（由主程序 setCaptureState 驱动）
    this.captureActive = false;
    this.captureMode = 'hand';
    this.captureHands = -1;
    this.captureFaces = -1;
    this._capturePending = '';
    this._captureKey = '';

    // 初始参数
    const opt = this.options;
    if (FX[opt.initialEffect]) this.effectId = opt.initialEffect;
    this.paletteId = FX[this.effectId].palette;
    if (PALETTE_BUILT[opt.initialPalette]) {
      this.paletteId = opt.initialPalette;
      this.paletteUserSet = true;
    }
    if (DENSITIES[opt.initialDensity]) this.density = opt.initialDensity;
    if (opt.initialSpeed !== undefined && Number.isFinite(Number(opt.initialSpeed))) {
      this.speed = Math.round(Math.min(4, Math.max(0.1, Number(opt.initialSpeed))) * 100) / 100;
    }
    this.pal = PALETTE_BUILT[this.paletteId] || PALETTE_BUILT.rose;

    // 绑定事件处理函数
    this._frame = this._frame.bind(this);
    this._onRootClick = this._onRootClick.bind(this);
    this._onRootInput = this._onRootInput.bind(this);
    this._onCanvasPointerDown = this._onCanvasPointerDown.bind(this);
    this._onCanvasPointerMove = this._onCanvasPointerMove.bind(this);
    this._onCanvasPointerUp = this._onCanvasPointerUp.bind(this);
    this._onCanvasPointerCancel = this._onCanvasPointerCancel.bind(this);
    this._onCanvasPointerLeave = this._onCanvasPointerLeave.bind(this);
    this._onCanvasContextMenu = this._onCanvasContextMenu.bind(this);
    this._onCanvasWheel = this._onCanvasWheel.bind(this);
    this._onVisibility = this._onVisibility.bind(this);
    this._onResize = this._onResize.bind(this);
    this._onContextLost = this._onContextLost.bind(this);
    this._onContextRestored = this._onContextRestored.bind(this);

    // 注入样式 + 构建 DOM
    acquireStyles();
    try {
      const pos = getComputedStyle(host).position;
      if (!pos || pos === 'static') {
        this._prevHostPosition = host.style.position;
        this._setHostPosition = true;
        host.style.position = 'relative';
      }
    } catch (err) {
      // 忽略：宿主可能处于特殊文档环境
    }
    const wrap = document.createElement('div');
    wrap.className = 'mos-particles';
    wrap.innerHTML = buildTemplate();
    wrap.style.position = 'relative';
    wrap.style.width = '100%';
    wrap.style.height = '100%';
    wrap.style.overflow = 'hidden';
    wrap.style.background = '#170b13';
    host.appendChild(wrap);

    this.root = wrap;
    this.canvas = wrap.querySelector('.mos-particles-canvas');

    const q = (sel) => wrap.querySelector(sel);
    this.refs = {
      canvas: this.canvas,
      cursor: q('.mos-particles-cursor'),
      cursor2: q('.mos-particles-cursor-2'),
      face: q('.mos-particles-face'),
      fps: q('[data-fps]'),
      count: q('[data-count]'),
      pauseBtn: q('[data-pause]'),
      pauseLabel: q('[data-pause-label]'),
      title: q('[data-title]'),
      desc: q('[data-desc]'),
      tag: q('[data-tag]'),
      hint: q('[data-hint-text]'),
      speed: q('[data-speed]'),
      speedVal: q('[data-speed-val]'),
      fallback: q('[data-fallback]'),
      fallbackText: q('[data-fallback-text]'),
      lost: q('[data-lost]'),
      capture: q('[data-particle-capture]'),
      captureStatus: q('[data-capture-status]'),
      captureSub: q('[data-capture-sub]'),
      captureModes: q('[data-capture-modes]'),
      captureStop: q('[data-capture-stop]'),
      captureModeButtons: Array.from(wrap.querySelectorAll('[data-capture-mode]')),
      fxButtons: Array.from(wrap.querySelectorAll('[data-effect]')),
      densityButtons: Array.from(wrap.querySelectorAll('[data-density]')),
      paletteButtons: Array.from(wrap.querySelectorAll('[data-palette]')),
    };

    this._wireUI();
    this._syncUI();
    this._syncCaptureUI();

    const glOk = this._initGL();
    if (glOk) {
      this._resize();
      if (this._resetEffect(true)) {
        this._syncUI();
        if (!this.glFailed) this._status('粒子实验室就绪 · ' + EFFECT_META[this.effectId].name, 'ok');
        this._notifyStats();
        if (!this.hidden && !this.paused) this._schedule();
      }
    } else {
      this._enterFallback(this._fallbackReason || '当前环境未能启用 WebGL');
    }
  }

  get effects() {
    return PARTICLE_EFFECTS;
  }

  get state() {
    const hands = [];
    for (let i = 0; i < 2; i++) {
      const h = this.hands[i];
      if (h.active) hands.push({ x: h.x, y: h.y, down: h.down });
    }
    return {
      effect: this.effectId,
      density: this.density,
      speed: this.speed,
      paused: this.paused,
      particleCount: this._count(),
      fps: this.fps,
      destroyed: this.destroyed,
      palette: this.paletteId,
      hidden: this.hidden,
      contextLost: this.contextLost,
      fallback: this.glFailed,
      handActive: hands.length > 0,
      handCount: hands.length,
      hands,
      faceActive: this.face.active,
      faceOpen: this.face.open,
      face: {
        x: this.face.x,
        y: this.face.y,
        active: this.face.active,
        open: this.face.open,
        smile: this.face.smile,
        blink: this.face.blink,
      },
      captureActive: this.captureActive,
      captureMode: this.captureMode,
      captureHands: this.captureHands,
      captureFaces: this.captureFaces,
      burstCount: this.burstCount,
      lastBurstSource: this.lastBurstSource,
      lastBurstAt: this.lastBurstAt,
      pointer: {
        nx: Math.round(this.pointer.nx * 1000) / 1000,
        ny: Math.round(this.pointer.ny * 1000) / 1000,
        x: Math.round(this.pointer.x * 1000) / 1000,
        y: Math.round(this.pointer.y * 1000) / 1000,
        strength: Math.round(this.pointer.strength * 1000) / 1000,
        inside: this.pointer.inside,
        down: this.pointer.down,
      },
    };
  }

  /* ---------------------------- 公共 API ---------------------------- */

  setEffect(id) {
    if (this.destroyed || !FX[id]) return false;
    if (id === this.effectId) return true;
    this.effectId = id;
    if (!this.paletteUserSet) {
      this.paletteId = FX[id].palette;
      this.pal = PALETTE_BUILT[this.paletteId] || PALETTE_BUILT.rose;
    }
    this._resetEffect(true);
    this._syncUI();
    if (!this.glFailed) this._status('已切换至「' + EFFECT_META[id].name + '」', 'ok');
    this._notifyStats();
    if (this.paused && this._canRender() && !this.hidden) this._renderOnce();
    return true;
  }

  setDensity(level) {
    if (this.destroyed || !DENSITIES[level]) return false;
    if (level === this.density) return true;
    this.density = level;
    this._resetEffect(false);
    this._syncUI();
    if (!this.glFailed) {
      this._status('粒子密度：' + DENSITIES[level].label + ' · ' + DENSITIES[level].count + ' 粒', 'ok');
    }
    this._notifyStats();
    if (this.paused && this._canRender() && !this.hidden) this._renderOnce();
    return true;
  }

  setSpeed(value) {
    if (this.destroyed) return false;
    const n = typeof value === 'number' ? value : parseFloat(value);
    if (!Number.isFinite(n)) return false;
    this.speed = Math.round(Math.min(4, Math.max(0.1, n)) * 100) / 100;
    this._syncSpeedUI();
    return true;
  }

  setPalette(id) {
    if (this.destroyed || !PALETTE_BUILT[id]) return false;
    const changed = this.paletteId !== id;
    this.paletteId = id;
    this.paletteUserSet = true;
    this.pal = PALETTE_BUILT[id];
    this._syncUI();
    if (changed && !this.glFailed) this._status('配色已切换：' + this.pal.name, 'ok');
    if (this.paused && this._canRender() && !this.hidden) this._renderOnce();
    return true;
  }

  pause() {
    if (this.destroyed || this.paused) return;
    this.paused = true;
    this._stopLoop();
    this.fps = 0;
    this._syncPauseUI();
    if (!this.glFailed) this._status('已暂停粒子动画', 'warn');
    this._notifyStats();
  }

  resume() {
    if (this.destroyed || !this.paused) return;
    this.paused = false;
    this._syncPauseUI();
    this._lastTs = 0;
    this._fpsTime = 0;
    this._fpsFrames = 0;
    if (!this.glFailed) this._status('继续播放粒子动画', 'ok');
    if (this._canRender() && !this.hidden) this._schedule();
    this._notifyStats();
  }

  setHandInput(input) {
    if (this.destroyed) return false;
    if (!input || typeof input !== 'object') return false;
    const x = Number(input.x);
    const y = Number(input.y);
    const active = !!input.active && Number.isFinite(x) && Number.isFinite(y);
    const h0 = this.hands[0];
    h0.active = active;
    if (active) {
      h0.x = clamp01(x);
      h0.y = clamp01(y);
    }
    h0.down = active && (input.down === true || input.pinch === true || input.trigger === true);
    if (!active) h0.prevDown = false;
    // 单手机械接口：第二只手归零，保持旧语义
    const h1 = this.hands[1];
    h1.active = false;
    h1.down = false;
    h1.prevDown = false;
    this._applyHands();
    return true;
  }

  // 多手输入：0–2 只手，归一化画布坐标（y 向下）；第一只手为主手，第二只手为副吸引子
  setHandsInput(list) {
    if (this.destroyed || !Array.isArray(list)) return false;
    for (let i = 0; i < 2; i++) {
      const item = list[i];
      const h = this.hands[i];
      const x = Number(item && item.x);
      const y = Number(item && item.y);
      const active = !!(item && item.active && Number.isFinite(x) && Number.isFinite(y));
      h.active = active;
      if (active) {
        h.x = clamp01(x);
        h.y = clamp01(y);
      }
      h.down = active && (item.down === true || item.pinch === true || item.trigger === true);
      if (!active) h.prevDown = false;
    }
    this._applyHands();
    return true;
  }

  // 面部输入：归一化画布坐标 + 张嘴 / 微笑 / 眨眼 0..1；张嘴越过阈值触发冲击波（约 220ms 限频）
  setFaceInput(input) {
    if (this.destroyed) return false;
    if (!input || typeof input !== 'object') return false;
    const x = Number(input.x);
    const y = Number(input.y);
    const active = input.active === true && Number.isFinite(x) && Number.isFinite(y);
    const f = this.face;
    if (!active) {
      f.active = false;
      f.open = 0;
      f.smile = 0;
      f.blink = 0;
      this.faceSmooth.strength = 0;
      this.faceSmooth.open = 0;
      this.faceSmooth.smile = 0;
      this.faceSmooth.blink = 0;
      this._faceOpenLatch = false;
      this._updateFaceUI();
      if (this.captureActive) this._syncCaptureUI();
      return true;
    }
    f.x = clamp01(x);
    f.y = clamp01(y);
    f.active = true;
    f.open = clamp01(Number.isFinite(Number(input.open)) ? Number(input.open) : 0);
    f.smile = clamp01(Number.isFinite(Number(input.smile)) ? Number(input.smile) : 0);
    f.blink = clamp01(Number.isFinite(Number(input.blink)) ? Number(input.blink) : 0);
    const open = f.open;
    const now = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    const canBurst = !this.paused && !this.hidden && !this.contextLost && !this.glFailed && this._canRender();
    // 滞后阈值：> 0.35 视为张嘴；< 0.22 才解除，避免临界抖动重复触发
    const rising = open > FACE_OPEN_THRESHOLD && !this._faceOpenLatch;
    if (open > FACE_OPEN_THRESHOLD) this._faceOpenLatch = true;
    else if (open < FACE_OPEN_RESET) this._faceOpenLatch = false;
    if (canBurst && open > FACE_OPEN_THRESHOLD) {
      const periodic = this._faceOpenLatch && now - this._faceLastBurstAt >= FACE_BURST_INTERVAL;
      if (rising || periodic) {
        const power = 0.55 + 0.45 * clamp01((open - FACE_OPEN_THRESHOLD) / 0.55);
        const wx = (f.x * 2 - 1) * this.aspect;
        const wy = 1 - f.y * 2;
        if (this._triggerBurstWorld(wx, wy, 'face', power)) {
          this._faceLastBurstAt = now;
        }
      }
    }
    this._updateFaceUI();
    if (this.captureActive) this._syncCaptureUI();
    return true;
  }

  // 主程序在开始/停止摄像头、或手/脸数量变化时调用（约 5Hz 或变化时）
  setCaptureState(st) {
    if (this.destroyed || !st || typeof st !== 'object') return false;
    const wasActive = this.captureActive;
    const prevMode = this.captureMode;
    this.captureActive = !!st.active;
    const hc = Number(st.handCount);
    const fc = Number(st.faceCount);
    if (st.mode && CAPTURE_MODE_LABEL[st.mode]) {
      this.captureMode = st.mode;
    } else if (this.captureActive) {
      // 主程序可能处于其它模式（如 body / idle）：按实际检测到的数量推断最接近的展示模式
      const hn = Number.isFinite(hc) ? hc : 0;
      const fn = Number.isFinite(fc) ? fc : 0;
      if (hn > 0 && fn > 0) this.captureMode = 'fusion';
      else if (fn > 0) this.captureMode = 'face';
      else if (hn > 0) this.captureMode = 'hand';
    }
    this.captureHands = Number.isFinite(hc) ? Math.max(0, Math.min(2, Math.round(hc))) : -1;
    this.captureFaces = Number.isFinite(fc) ? Math.max(0, Math.min(4, Math.round(fc))) : -1;
    this._capturePending = '';
    this._syncCaptureUI();
    if (this.captureActive && !wasActive) {
      this._status('互动捕捉已开启：' + CAPTURE_MODE_LABEL[this.captureMode], 'ok');
    } else if (!this.captureActive && wasActive) {
      // 摄像头互动停止后，清掉残留的手/脸输入与光环，避免“断线还挂在画面上”
      this._clearInputs();
      this._status('互动捕捉已停止', 'ok');
    } else if (this.captureActive && prevMode !== this.captureMode) {
      this._status('互动捕捉已切换：' + CAPTURE_MODE_LABEL[this.captureMode], 'ok');
    }
    return true;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.paused = false;
    this._stopLoop();

    const canvas = this.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this._onCanvasPointerDown);
      canvas.removeEventListener('pointermove', this._onCanvasPointerMove);
    canvas.removeEventListener('pointerup', this._onCanvasPointerUp);
    canvas.removeEventListener('pointercancel', this._onCanvasPointerCancel);
    canvas.removeEventListener('pointerleave', this._onCanvasPointerLeave);
    canvas.removeEventListener('contextmenu', this._onCanvasContextMenu);
    canvas.removeEventListener('wheel', this._onCanvasWheel);
      canvas.removeEventListener('webglcontextlost', this._onContextLost, false);
      canvas.removeEventListener('webglcontextrestored', this._onContextRestored, false);
    }
    if (this.root) {
      this.root.removeEventListener('click', this._onRootClick);
      this.root.removeEventListener('input', this._onRootInput);
    }
    document.removeEventListener('visibilitychange', this._onVisibility);
    window.removeEventListener('resize', this._onResize);
    if (this._ro) {
      try { this._ro.disconnect(); } catch (err) { /* ignore */ }
      this._ro = null;
    }

    const gl = this.gl;
    if (gl) {
      try { this._teardownGL(); } catch (err) { /* ignore */ }
      try {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      } catch (err) { /* ignore */ }
      try {
        if (this.loseExt && typeof this.loseExt.loseContext === 'function') this.loseExt.loseContext();
      } catch (err) { /* ignore */ }
      try {
        if (canvas) {
          canvas.width = 1;
          canvas.height = 1;
        }
      } catch (err) { /* ignore */ }
    }

    this.gl = null;
    this.fx = null;
    this.programsFor = null;
    this.programs = new Map();
    this.trail = null;
    this.aux = null;
    this.buffers = null;
    this.quadBuf = null;
    this.loseExt = null;
    this.fps = 0;

    if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
    this.root = null;
    this.refs = null;
    this.canvas = null;

    if (this.host) {
      if (this._setHostPosition) this.host.style.position = this._prevHostPosition == null ? '' : this._prevHostPosition;
      this.host = null;
    }
    releaseStyles();
  }

  /* ---------------------------- 内部：状态与 DOM ---------------------------- */

  _count() {
    if (this.destroyed || !this.fx) return 0;
    return typeof this.fx.activeCount === 'number' ? this.fx.activeCount : this.fx.count;
  }

  _canRender() {
    return !!(this.gl && !this.glFailed && !this.contextLost && !this.destroyed && this.fx && this.programsFor);
  }

  _status(text, cls) {
    const fn = this.options && this.options.onStatus;
    if (typeof fn === 'function') {
      try { fn(text, cls || 'ok'); } catch (err) { /* 回调异常不影响渲染 */ }
    }
  }

  _notifyStatsCore(fps, count) {
    const fn = this.options && this.options.onStats;
    if (typeof fn === 'function') {
      try { fn({ fps, count }); } catch (err) { /* 回调异常不影响渲染 */ }
    }
  }

  _notifyStats() {
    if (this.destroyed) return;
    const stopped = this.paused || this.hidden || this.contextLost || this.glFailed || !this.gl;
    const fps = stopped ? 0 : this.fps;
    this._syncStatsUI();
    this._notifyStatsCore(fps, this._count());
  }

  _tickStats(rawDt) {
    this._fpsFrames += 1;
    this._fpsTime += rawDt;
    if (this._fpsTime >= 0.4) {
      this.fps = Math.round(this._fpsFrames / this._fpsTime);
      this._fpsFrames = 0;
      this._fpsTime = 0;
      this._syncStatsUI();
      this._notifyStatsCore(this.fps, this._count());
    }
  }

  _syncStatsUI() {
    if (!this.refs) return;
    const off = this.destroyed || this.glFailed || !this.gl;
    if (this.refs.fps) this.refs.fps.textContent = off ? '--' : String(this.fps);
    if (this.refs.count) this.refs.count.textContent = off ? '--' : String(this._count());
  }

  _syncPauseUI() {
    if (!this.root) return;
    const paused = this.paused;
    this.root.classList.toggle('is-paused', paused);
    if (this.refs && this.refs.pauseBtn) {
      this.refs.pauseBtn.setAttribute('aria-pressed', paused ? 'true' : 'false');
      this.refs.pauseBtn.setAttribute('aria-label', paused ? '继续动画' : '暂停动画');
    }
    if (this.refs && this.refs.pauseLabel) this.refs.pauseLabel.textContent = paused ? '继续' : '暂停';
  }

  _syncSpeedUI() {
    if (!this.refs) return;
    if (this.refs.speed) {
      const min = Number(this.refs.speed.min) || 0.25;
      const max = Number(this.refs.speed.max) || 2.5;
      this.refs.speed.value = String(Math.min(max, Math.max(min, this.speed)));
    }
    if (this.refs.speedVal) this.refs.speedVal.textContent = formatSpeed(this.speed);
  }

  _syncUI() {
    if (!this.root || !this.refs) return;
    const meta = EFFECT_META[this.effectId] || PARTICLE_EFFECTS[0];
    const ui = FX_UI[this.effectId] || FX_UI.sakura;
    const pal = this.pal || PALETTE_BUILT.rose;
    this.root.dataset.fx = this.effectId;
    if (this.refs.title) this.refs.title.textContent = meta.name;
    if (this.refs.desc) this.refs.desc.textContent = meta.desc;
    if (this.refs.tag) this.refs.tag.textContent = ui.tag;
    if (this.refs.hint) this.refs.hint.textContent = ui.hint;
    for (const b of this.refs.fxButtons) {
      const on = b.dataset.effect === this.effectId;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    for (const b of this.refs.densityButtons) {
      const on = b.dataset.density === this.density;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    for (const b of this.refs.paletteButtons) {
      const on = b.dataset.palette === this.paletteId;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const st = this.root.style;
    st.setProperty('--mos-p-accent', rgbText(pal.accent));
    st.setProperty('--mos-p-accent-soft', rgbaText(pal.accent, 0.28));
    st.setProperty('--mos-p-c0', rgbText(pal.colors[0]));
    st.setProperty('--mos-p-c1', rgbText(pal.colors[1]));
    st.setProperty('--mos-p-c2', rgbText(pal.colors[2]));
    this._syncSpeedUI();
    this._syncPauseUI();
    this._syncCaptureUI();
  }

  _wireUI() {
    this.root.addEventListener('click', this._onRootClick);
    this.root.addEventListener('input', this._onRootInput);
    this.canvas.addEventListener('pointerdown', this._onCanvasPointerDown);
    this.canvas.addEventListener('pointermove', this._onCanvasPointerMove);
    this.canvas.addEventListener('pointerup', this._onCanvasPointerUp);
    this.canvas.addEventListener('pointercancel', this._onCanvasPointerCancel);
    this.canvas.addEventListener('pointerleave', this._onCanvasPointerLeave);
    this.canvas.addEventListener('contextmenu', this._onCanvasContextMenu);
    this.canvas.addEventListener('wheel', this._onCanvasWheel, { passive: false });
    this.canvas.addEventListener('webglcontextlost', this._onContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this._onContextRestored, false);
    document.addEventListener('visibilitychange', this._onVisibility);
    window.addEventListener('resize', this._onResize);
    if (typeof ResizeObserver !== 'undefined') {
      try {
        this._ro = new ResizeObserver(this._onResize);
        this._ro.observe(this.root);
      } catch (err) {
        this._ro = null;
      }
    }
  }

  _onRootClick(e) {
    if (this.destroyed) return;
    const t = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!t || !this.root || !this.root.contains(t)) return;
    if (t.hasAttribute('data-pause')) {
      if (this.paused) this.resume();
      else this.pause();
      return;
    }
    if (t.dataset.effect) {
      this.setEffect(t.dataset.effect);
      return;
    }
    if (t.dataset.density) {
      this.setDensity(t.dataset.density);
      return;
    }
    if (t.dataset.palette) {
      this.setPalette(t.dataset.palette);
      return;
    }
    if (t.dataset.captureMode) {
      this._startCapture(t.dataset.captureMode);
      return;
    }
    if (t.hasAttribute('data-capture-stop')) {
      this._stopCapture();
      return;
    }
  }

  _onRootInput(e) {
    if (this.destroyed) return;
    const t = e.target;
    if (!t || !t.matches) return;
    if (t.matches('[data-speed]')) this.setSpeed(Number(t.value));
  }

  /* ---------------------------- 内部：指针 / 手部输入 ---------------------------- */

  _onCanvasPointerDown(e) {
    if (this.destroyed) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const now = performance.now();
    const isDouble = e.pointerType === 'mouse' && this._lastDownAt
      && now - this._lastDownAt < 320
      && Math.hypot(e.clientX - this._lastDownX, e.clientY - this._lastDownY) < 28;
    this._lastDownAt = now;
    this._lastDownX = e.clientX;
    this._lastDownY = e.clientY;
    this.pointer.inside = true;
    this.pointer.down = true;
    this._setPointerFromEvent(e);
    if (e.cancelable) e.preventDefault();
    try { this.canvas.setPointerCapture(e.pointerId); } catch {}
    this._updateCursorFromInput();
    const power = isDouble ? 1.5 : 1;
    this._burstAtNormalized(
      this.pointer.nx, this.pointer.ny,
      isDouble ? 'double' : (e.pointerType === 'mouse' ? 'mouse' : 'click'),
      power,
    );
    if (isDouble) {
      this._pulseCursorDot();
      this._status('双击大爆发', 'ok');
    }
  }

  _onCanvasPointerMove(e) {
    if (this.destroyed) return;
    this.pointer.inside = true;
    this._setPointerFromEvent(e);
    if (e.cancelable && this.pointer.down) e.preventDefault();
    this._updateCursorFromInput();
  }

  _onCanvasPointerUp(e) {
    if (this.destroyed) return;
    this.pointer.down = false;
    try {
      if (this.canvas.hasPointerCapture && this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
    } catch {}
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      this.pointer.inside = false;
    }
    this._updateCursorFromInput();
  }

  _onCanvasPointerCancel(e) {
    if (this.destroyed) return;
    this.pointer.down = false;
    try {
      if (e && this.canvas.hasPointerCapture && this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
    } catch {}
    this.pointer.inside = false;
    this._updateCursorFromInput();
  }

  _onCanvasPointerLeave() {
    if (this.destroyed) return;
    if (this.pointer.down) return;
    this.pointer.inside = false;
    this._updateCursorFromInput();
  }

  _onCanvasContextMenu(e) {
    if (this.destroyed) return;
    e.preventDefault();
    this.pointer.inside = true;
    this._setPointerFromEvent(e);
    this._updateCursorFromInput();
    this._burstAtNormalized(this.pointer.nx, this.pointer.ny, 'right', 1.35);
    this._pulseCursorDot();
    this._status('右键冲击波', 'ok');
  }

  _onCanvasWheel(e) {
    if (this.destroyed) return;
    if (e.cancelable) e.preventDefault();
    const now = performance.now();
    if (now - this._wheelAt < 380) return;
    this._wheelAt = now;
    const ids = PARTICLE_EFFECTS.map((x) => x.id);
    let idx = ids.indexOf(this.effectId);
    if (idx < 0) idx = 0;
    idx = (idx + (e.deltaY > 0 ? 1 : -1) + ids.length) % ids.length;
    this.setEffect(ids[idx]);
  }

  _setPointerFromEvent(e) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.pointer.nx = clamp01((e.clientX - rect.left) / rect.width);
      this.pointer.ny = clamp01((e.clientY - rect.top) / rect.height);
    }
  }

  /* ---------------------------- 内部：手 / 脸 / 捕捉面板 ---------------------------- */

  _primaryHand() {
    if (this.hands[0].active) return this.hands[0];
    if (this.hands[1].active) return this.hands[1];
    return null;
  }

  _secondaryHand() {
    if (this.hands[0].active && this.hands[1].active) return this.hands[1];
    return null;
  }

  _applyHands() {
    const bothDown = this.hands[0].active && this.hands[1].active
      && this.hands[0].down && this.hands[1].down
      && !(this.hands[0].prevDown && this.hands[1].prevDown);
    for (let i = 0; i < 2; i++) {
      const h = this.hands[i];
      if (h.active && h.down && !h.prevDown && !bothDown) {
        const wx = (h.x * 2 - 1) * this.aspect;
        const wy = 1 - h.y * 2;
        this._triggerBurstWorld(wx, wy, 'hand', 1);
      }
      h.prevDown = h.active ? h.down : false;
    }
    if (bothDown) {
      // 双手同时捏合：在两手之间触发一次更大范围的“合击”爆发
      const midX = ((this.hands[0].x + this.hands[1].x) / 2 * 2 - 1) * this.aspect;
      const midY = 1 - ((this.hands[0].y + this.hands[1].y) / 2) * 2;
      this._triggerBurstWorld(midX, midY, 'hand', 1.5);
      this._status('双手合击', 'ok');
    }
    if (!this._secondaryHand()) this.hand2Smooth.strength = 0;
    this._updateCursorFromInput();
    if (this.captureActive || this._capturePending) this._syncCaptureUI();
  }

  _startCapture(mode) {
    if (this.destroyed || this.captureActive || !CAPTURE_MODE_LABEL[mode]) return false;
    if (this._capturePending === 'stop') return false;
    const fn = this.options && this.options.onStartCapture;
    if (typeof fn !== 'function') {
      // 主程序尚未接入回调：保持 idle，不进入无法结束的 pending 状态
      this._status('摄像头互动尚未接入，请由主程序提供 onStartCapture', 'warn');
      return false;
    }
    this._capturePending = mode;
    this._syncCaptureUI();
    try {
      fn(mode);
    } catch (err) {
      this._capturePending = '';
      this._syncCaptureUI();
      this._status('开启互动捕捉失败：' + (err && err.message ? err.message : String(err)), 'error');
      return false;
    }
    return true;
  }

  _stopCapture() {
    if (this.destroyed) return false;
    const fn = this.options && this.options.onStopCapture;
    if (typeof fn !== 'function') {
      this._capturePending = '';
      const was = this.captureActive;
      this.captureActive = false;
      this.captureHands = -1;
      this.captureFaces = -1;
      if (was) this._clearInputs();
      this._syncCaptureUI();
      return false;
    }
    this._capturePending = 'stop';
    this._syncCaptureUI();
    try {
      fn();
    } catch (err) {
      this._capturePending = '';
      this._syncCaptureUI();
      this._status('停止互动捕捉失败：' + (err && err.message ? err.message : String(err)), 'error');
      return false;
    }
    return true;
  }

  _syncCaptureUI() {
    if (!this.refs || !this.refs.capture) return;
    const refs = this.refs;
    const active = this.captureActive;
    const pending = this._capturePending;
    const mode = this.captureMode;
    const modeLabel = CAPTURE_MODE_LABEL[mode] || '手势';
    let incHands = 0;
    for (let i = 0; i < 2; i++) if (this.hands[i].active) incHands += 1;
    const incFaces = this.face.active ? 1 : 0;
    const hc = this.captureHands >= 0 ? this.captureHands : incHands;
    const fc = this.captureFaces >= 0 ? this.captureFaces : incFaces;
    let state = 'idle';
    let statusText = '开启互动';
    let subText = '将请求摄像头权限';
    if (pending === 'stop') {
      state = 'pending';
      statusText = '正在停止互动…';
      subText = '即将释放摄像头';
    } else if (pending) {
      state = 'pending';
      statusText = '正在开启' + (CAPTURE_MODE_LABEL[pending] || '互动') + '…';
      subText = '请允许使用摄像头';
    } else if (active) {
      state = 'active';
      if (mode === 'face') statusText = modeLabel + ' · 脸 ' + fc;
      else if (mode === 'fusion') statusText = modeLabel + ' · 手 ' + hc + ' / 脸 ' + fc;
      else statusText = modeLabel + ' · 手 ' + hc;
      subText = '捏合 / 张嘴试试';
    }
    const selected = pending && pending !== 'stop' ? pending : active ? mode : '';
    const key = state + '|' + selected + '|' + statusText + '|' + subText;
    if (key === this._captureKey) return;
    this._captureKey = key;
    refs.capture.dataset.captureState = state;
    refs.capture.dataset.mode = state === 'active' ? mode : pending && pending !== 'stop' ? pending : '';
    refs.capture.classList.toggle('is-active', state === 'active');
    refs.capture.classList.toggle('is-pending', state === 'pending');
    if (refs.captureStatus) refs.captureStatus.textContent = statusText;
    if (refs.captureSub) refs.captureSub.textContent = subText;
    if (refs.captureModes) refs.captureModes.hidden = state !== 'idle';
    if (refs.captureStop) refs.captureStop.hidden = state !== 'active';
    for (const b of refs.captureModeButtons) {
      const on = b.dataset.captureMode === selected;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  _updateFaceUI() {
    if (!this.refs || !this.refs.face || !this.canvas) return;
    const el = this.refs.face;
    const f = this.face;
    if (!f.active) {
      if (this._faceUIKey !== 'off') {
        this._faceUIKey = 'off';
        el.classList.remove('is-on', 'is-open', 'is-smile', 'is-blink');
        el.style.removeProperty('--open');
        el.style.removeProperty('--smile');
        el.style.removeProperty('--blink');
      }
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const key = 'on|' + Math.round(f.x * 1000) + '|' + Math.round(f.y * 1000) + '|' + Math.round(rect.width) + '|' + Math.round(rect.height) + '|' + f.open.toFixed(2) + '|' + f.smile.toFixed(2) + '|' + f.blink.toFixed(2);
    if (key === this._faceUIKey) return;
    this._faceUIKey = key;
    el.style.transform = 'translate3d(' + (f.x * rect.width).toFixed(1) + 'px, ' + (f.y * rect.height).toFixed(1) + 'px, 0)';
    el.style.setProperty('--open', f.open.toFixed(3));
    el.style.setProperty('--smile', f.smile.toFixed(3));
    el.style.setProperty('--blink', f.blink.toFixed(3));
    el.classList.add('is-on');
    el.classList.toggle('is-open', f.open > FACE_OPEN_THRESHOLD);
    el.classList.toggle('is-smile', f.smile > 0.35);
    el.classList.toggle('is-blink', f.blink > 0.5);
  }

  _pulseFaceRing() {
    const el = this.refs && this.refs.face;
    if (!el) return;
    el.classList.remove('is-burst');
    // 强制重排以重新触发一次性动画；只在张嘴爆发时调用（已限频）
    void el.offsetWidth;
    el.classList.add('is-burst');
  }

  _pulseCursorDot() {
    const ring = this.refs && this.refs.cursor;
    if (!ring) return;
    ring.classList.remove('is-burst');
    void ring.offsetWidth;
    ring.classList.add('is-burst');
  }

  _clearInputs() {
    for (let i = 0; i < 2; i++) {
      const h = this.hands[i];
      h.active = false;
      h.down = false;
      h.prevDown = false;
    }
    this.hand2Smooth.strength = 0;
    this.face.active = false;
    this.face.open = 0;
    this.face.smile = 0;
    this.face.blink = 0;
    this.faceSmooth.strength = 0;
    this.faceSmooth.open = 0;
    this.faceSmooth.smile = 0;
    this.faceSmooth.blink = 0;
    this._faceOpenLatch = false;
    this._updateCursorFromInput();
    this._updateFaceUI();
  }

  _updateCursorFromInput() {
    if (!this.refs || !this.refs.cursor || !this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const prim = this._primaryHand();
    const sec = this._secondaryHand();
    // 主环：手 > 鼠标 / 触摸
    const ring = this.refs.cursor;
    let nx = 0;
    let ny = 0;
    let active = false;
    let source = '';
    if (prim) {
      nx = prim.x;
      ny = prim.y;
      active = true;
      source = 'hand';
    } else if (this.pointer.inside) {
      nx = this.pointer.nx;
      ny = this.pointer.ny;
      active = true;
      source = 'pointer';
    }
    if (!active) {
      if (this._cursorKey !== 'off') {
        this._cursorKey = 'off';
        ring.classList.remove('is-on');
        ring.classList.remove('is-hand');
        ring.classList.remove('is-down');
      }
    } else {
      const key = source + '|' + Math.round(nx * 1000) + '|' + Math.round(ny * 1000) + '|' + Math.round(rect.width) + '|' + Math.round(rect.height);
      if (key !== this._cursorKey) {
        this._cursorKey = key;
        ring.style.transform = 'translate3d(' + (nx * rect.width).toFixed(1) + 'px, ' + (ny * rect.height).toFixed(1) + 'px, 0)';
        ring.classList.add('is-on');
        ring.classList.toggle('is-hand', source === 'hand');
      }
      ring.classList.toggle('is-down', source === 'pointer' && !!this.pointer.down);
    }
    // 第二只手：副光环
    const ring2 = this.refs.cursor2;
    if (!ring2) return;
    if (sec) {
      const key2 = 'on|' + Math.round(sec.x * 1000) + '|' + Math.round(sec.y * 1000) + '|' + Math.round(rect.width) + '|' + Math.round(rect.height);
      if (key2 !== this._cursor2Key) {
        this._cursor2Key = key2;
        ring2.style.transform = 'translate3d(' + (sec.x * rect.width).toFixed(1) + 'px, ' + (sec.y * rect.height).toFixed(1) + 'px, 0)';
        ring2.classList.add('is-on');
      }
    } else if (this._cursor2Key !== 'off') {
      this._cursor2Key = 'off';
      ring2.classList.remove('is-on');
    }
  }

  _updatePointer(rawDt) {
    const p = this.pointer;
    const prim = this._primaryHand();
    let nx = 0;
    let ny = 0;
    let active = false;
    if (prim) {
      nx = prim.x;
      ny = prim.y;
      active = true;
    } else if (p.inside) {
      nx = p.nx;
      ny = p.ny;
      active = true;
    }
    const tx = (nx * 2 - 1) * this.aspect;
    const ty = 1 - ny * 2;
    const isPointer = !prim && p.inside;
    if (active) {
      if (p.strength < 0.02 || isPointer) {
        // 鼠标 / 触摸：粒子吸引子与光标同点、同帧更新，不再落后一截（解决鼠标与粒子/光环分离）
        p.x = tx;
        p.y = ty;
      } else {
        const k = 1 - Math.exp(-rawDt * 16);
        p.x += (tx - p.x) * k;
        p.y += (ty - p.y) * k;
      }
      if (isPointer) p.strength = Math.max(p.strength, 0.96);
      else p.strength += (1 - p.strength) * Math.min(1, rawDt * 9);
    } else {
      p.strength *= Math.exp(-rawDt * 7);
      if (p.strength < 0.002) p.strength = 0;
    }

    // 第二只手：副吸引子（两只手同时活跃时）
    const h2 = this.hand2Smooth;
    const sec = this._secondaryHand();
    if (sec) {
      const x2 = (sec.x * 2 - 1) * this.aspect;
      const y2 = 1 - sec.y * 2;
      if (h2.strength < 0.02) {
        h2.x = x2;
        h2.y = y2;
      } else {
        const kh = 1 - Math.exp(-rawDt * 12);
        h2.x += (x2 - h2.x) * kh;
        h2.y += (y2 - h2.y) * kh;
      }
      h2.strength += (1 - h2.strength) * Math.min(1, rawDt * 8);
    } else {
      h2.strength *= Math.exp(-rawDt * 9);
      if (h2.strength < 0.002) h2.strength = 0;
    }

    // 面部：位置 / 强度平滑；open / smile / blink 平滑后交给着色器与粒子
    const f = this.face;
    const fs = this.faceSmooth;
    if (f.active) {
      const fx = (f.x * 2 - 1) * this.aspect;
      const fy = 1 - f.y * 2;
      if (fs.strength < 0.02) {
        fs.x = fx;
        fs.y = fy;
      } else {
        const kf = 1 - Math.exp(-rawDt * 13);
        fs.x += (fx - fs.x) * kf;
        fs.y += (fy - fs.y) * kf;
      }
      fs.strength += (1 - fs.strength) * Math.min(1, rawDt * 7);
    } else {
      fs.strength *= Math.exp(-rawDt * 8);
      if (fs.strength < 0.002) fs.strength = 0;
    }
    const ks = Math.min(1, rawDt * 9);
    fs.open += ((f.active ? f.open : 0) - fs.open) * ks;
    fs.smile += ((f.active ? f.smile : 0) - fs.smile) * ks;
    fs.blink += ((f.active ? f.blink : 0) - fs.blink) * ks;
  }

  _triggerBurstWorld(x, y, source, power) {
    if (this.destroyed || this.paused || this.hidden || !this._canRender()) return false;
    const pw = power == null ? 1 : Math.max(0.1, Math.min(1.6, Number(power) || 1));
    this.burstCount += 1;
    this.lastBurstSource = source || 'click';
    this.lastBurstAt = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    this.click.x = x;
    this.click.y = y;
    this.click.age = 0;
    this.click.power = pw;
    const burst = FX[this.effectId].burst;
    if (typeof burst === 'function') {
      try {
        burst(this.fx, x, y, pw);
      } catch (err) {
        this._fatal(err);
      }
    }
    if (this.lastBurstSource === 'face') this._pulseFaceRing();
    else this._pulseCursorDot();
    return true;
  }

  // 按住拖动时沿轨迹撒出小爆发，拖动与粒子连成一体（约 90ms 一次、移动超过阈值才触发）
  _updateDragBursts(now) {
    const p = this.pointer;
    if (!p.down || !p.inside) {
      this._dragX = null;
      return;
    }
    if (this._dragX == null) {
      this._dragX = p.x;
      this._dragY = p.y;
      return;
    }
    if (now - this._dragBurstAt < 90) return;
    if (Math.hypot(p.x - this._dragX, p.y - this._dragY) < 0.11) return;
    this._dragBurstAt = now;
    this._dragX = p.x;
    this._dragY = p.y;
    this._triggerBurstWorld(p.x, p.y, 'drag', 0.55);
  }

  _burstAtNormalized(nx, ny, source, power) {
    const x = (clamp01(nx) * 2 - 1) * this.aspect;
    const y = 1 - clamp01(ny) * 2;
    return this._triggerBurstWorld(x, y, source || 'click', power == null ? 1 : power);
  }

  /* ---------------------------- 内部：GL 生命周期 ---------------------------- */

  _initGL() {
    const canvas = this.canvas;
    if (!canvas) return false;
    const attrs = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    };
    let gl = null;
    try {
      gl = canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs);
      if (!gl) gl = canvas.getContext('webgl2', attrs);
    } catch (err) {
      gl = null;
    }
    if (!gl) {
      this._fallbackReason = '当前浏览器或设备未能创建 WebGL 上下文';
      return false;
    }
    this.gl = gl;
    try {
      const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
      const max = range && range.length > 1 ? Number(range[1]) : 64;
      this.maxPoint = Math.max(1, Math.min(512, Number.isFinite(max) ? max : 64));
      this.maxAttribs = Math.max(4, Math.min(16, Number(gl.getParameter(gl.MAX_VERTEX_ATTRIBS)) || 8));
      this.loseExt = gl.getExtension('WEBGL_lose_context');
    } catch (err) {
      this.maxPoint = 64;
      this.maxAttribs = 8;
      this.loseExt = null;
    }
    try {
      this._setupGL();
    } catch (err) {
      this._fallbackReason = 'WebGL 资源初始化失败：' + (err && err.message ? err.message : String(err));
      return false;
    }
    return true;
  }

  _setupGL() {
    const gl = this.gl;
    if (!gl) throw new Error('WebGL 上下文不可用');
    this.quadBuf = gl.createBuffer();
    if (!this.quadBuf) throw new Error('无法创建顶点缓冲');
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    this.buffers = {
      pos: gl.createBuffer(),
      look: gl.createBuffer(),
      extra: gl.createBuffer(),
    };
    if (!this.buffers.pos || !this.buffers.look || !this.buffers.extra) throw new Error('无法创建粒子缓冲');
    this.programs = new Map();
    this.programsFor = null;
    this.trail = null;
    this.trailBroken = false;
    this.aux = null;
    try {
      this.aux = {
        fade: this._makeProgram(BG_VS, FADE_FRAG),
        copy: this._makeProgram(BG_VS, COPY_FRAG),
      };
    } catch (err) {
      // 轨迹缓冲不可用时，烟花降级为直接叠加渲染
      this.aux = null;
    }
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 1);
    return true;
  }

  _teardownGL() {
    const gl = this.gl;
    if (!gl) return;
    this._disposeTrail();
    this._disposePrograms();
    this._disposeAux();
    const b = this.buffers;
    if (b) {
      if (b.pos) gl.deleteBuffer(b.pos);
      if (b.look) gl.deleteBuffer(b.look);
      if (b.extra) gl.deleteBuffer(b.extra);
    }
    if (this.quadBuf) gl.deleteBuffer(this.quadBuf);
    this.buffers = null;
    this.quadBuf = null;
  }

  _disposePrograms() {
    const gl = this.gl;
    if (!gl || !this.programs) return;
    try {
      this.programs.forEach((entry) => {
        if (entry.bg && entry.bg.prog) gl.deleteProgram(entry.bg.prog);
        if (entry.sprite && entry.sprite.prog) gl.deleteProgram(entry.sprite.prog);
      });
    } catch (err) { /* ignore */ }
    this.programs.clear();
    this.programsFor = null;
  }

  _disposeAux() {
    const gl = this.gl;
    if (!gl || !this.aux) return;
    try {
      if (this.aux.fade && this.aux.fade.prog) gl.deleteProgram(this.aux.fade.prog);
      if (this.aux.copy && this.aux.copy.prog) gl.deleteProgram(this.aux.copy.prog);
    } catch (err) { /* ignore */ }
    this.aux = null;
  }

  _disposeTrail() {
    const t = this.trail;
    this.trail = null;
    if (!t) return;
    const gl = this.gl;
    if (!gl) return;
    try {
      for (const part of [t.front, t.back]) {
        if (!part) continue;
        if (part.fbo) gl.deleteFramebuffer(part.fbo);
        if (part.tex) gl.deleteTexture(part.tex);
      }
    } catch (err) { /* ignore */ }
  }

  _linkProgram(vsSrc, fsSrc) {
    const gl = this.gl;
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      if (!sh) throw new Error('无法创建着色器');
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh) || '着色器编译失败';
        gl.deleteShader(sh);
        throw new Error(log);
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    let fs = null;
    let prog = null;
    try {
      fs = compile(gl.FRAGMENT_SHADER, fsSrc);
      prog = gl.createProgram();
      if (!prog) throw new Error('无法创建着色器程序');
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(prog) || '着色器链接失败';
        throw new Error(log);
      }
      return prog;
    } catch (err) {
      if (prog) gl.deleteProgram(prog);
      throw err;
    } finally {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
    }
  }

  _makeProgram(vsSrc, fsSrc) {
    const gl = this.gl;
    const prog = this._linkProgram(vsSrc, fsSrc);
    const u = {};
    for (const name of UNIFORM_NAMES) u[name] = gl.getUniformLocation(prog, name);
    const a = {};
    for (const name of ATTR_NAMES) a[name] = gl.getAttribLocation(prog, name);
    return { prog, u, a };
  }

  _getPrograms(effectId) {
    if (this.programs.has(effectId)) return this.programs.get(effectId);
    const def = FX[effectId];
    const bg = this._makeProgram(BG_VS, def.shaders.bg);
    let sprite;
    try {
      sprite = this._makeProgram(SPRITE_VS, def.shaders.sprite);
    } catch (err) {
      try { gl_deleteProgramSafe(this.gl, bg.prog); } catch (e) { /* ignore */ }
      throw err;
    }
    const entry = { bg, sprite };
    this.programs.set(effectId, entry);
    return entry;
  }

  _resetEffect(resetTime) {
    this._disposeTrail();
    if (resetTime) {
      this.time = 0;
      this.click.age = 99;
      this._lastTs = 0;
      this._fpsTime = 0;
      this._fpsFrames = 0;
    }
    this.fx = null;
    this.programsFor = null;
    if (!this.gl || this.contextLost || this.glFailed) return false;
    let progs;
    try {
      progs = this._getPrograms(this.effectId);
    } catch (err) {
      this._enterFallback('着色器初始化失败：' + (err && err.message ? err.message : String(err)));
      return false;
    }
    this.programsFor = progs;
    const count = DENSITIES[this.density].count;
    const rng = mulberry32((Math.random() * 0xffffffff) >>> 0);
    const fx = {
      count,
      aspect: this.aspect,
      rng,
      pos: new Float32Array(count * 2),
      vel: new Float32Array(count * 2),
      look: new Float32Array(count * 4),
      extra: new Float32Array(count * 4),
      activeCount: count,
    };
    try {
      FX[this.effectId].init(fx, { count, aspect: this.aspect, rng, density: this.density });
    } catch (err) {
      this._enterFallback('粒子初始化失败：' + (err && err.message ? err.message : String(err)));
      return false;
    }
    if (typeof fx.activeCount !== 'number') fx.activeCount = count;
    this.fx = fx;
    this._uploadAll(fx);
    this._syncStatsUI();
    return true;
  }

  _uploadAll(fx) {
    const gl = this.gl;
    if (!gl || !fx || !this.buffers) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.pos);
    gl.bufferData(gl.ARRAY_BUFFER, fx.pos, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.look);
    gl.bufferData(gl.ARRAY_BUFFER, fx.look, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.extra);
    gl.bufferData(gl.ARRAY_BUFFER, fx.extra, gl.DYNAMIC_DRAW);
    fx.extraDirty = false;
  }

  _uploadFrame() {
    const gl = this.gl;
    const fx = this.fx;
    if (!gl || !fx || !this.buffers) return;
    // extra（seed / variant 等）在效果初始化后不再变化，只在 _uploadAll 上传一次，
    // 每帧只上传会变的 pos 与 look，减少带宽与 CPU 开销。
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.pos);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, fx.pos);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.look);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, fx.look);
    if (fx.extraDirty) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.extra);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, fx.extra);
      fx.extraDirty = false;
    }
  }

  /* ---------------------------- 内部：绘制 ---------------------------- */

  _resetAttribs() {
    const gl = this.gl;
    const max = Math.min(this.maxAttribs || 8, 16);
    for (let i = 0; i < max; i++) gl.disableVertexAttribArray(i);
  }

  _bindQuad(progInfo) {
    const gl = this.gl;
    this._resetAttribs();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    const loc = progInfo.a.aQ;
    if (loc >= 0) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    }
  }

  _bindPoints(progInfo) {
    const gl = this.gl;
    const a = progInfo.a;
    this._resetAttribs();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.pos);
    if (a.aPos >= 0) {
      gl.enableVertexAttribArray(a.aPos);
      gl.vertexAttribPointer(a.aPos, 2, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.look);
    if (a.aLook >= 0) {
      gl.enableVertexAttribArray(a.aLook);
      gl.vertexAttribPointer(a.aLook, 4, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.extra);
    if (a.aExtra >= 0) {
      gl.enableVertexAttribArray(a.aExtra);
      gl.vertexAttribPointer(a.aExtra, 4, gl.FLOAT, false, 0, 0);
    }
  }

  _setCommon(progInfo, sizePx) {
    const gl = this.gl;
    const L = progInfo.u;
    if (!L) return;
    const pal = this.pal || PALETTE_BUILT.rose;
    const c = pal.colors;
    const b = pal.bg;
    if (L.uTime) gl.uniform1f(L.uTime, this.time);
    if (L.uAspect) gl.uniform1f(L.uAspect, this.aspect);
    if (L.uSizePx) gl.uniform1f(L.uSizePx, sizePx);
    if (L.uMaxPoint) gl.uniform1f(L.uMaxPoint, this.maxPoint);
    if (L.uDensity) gl.uniform1f(L.uDensity, DENSITIES[this.density].density);
    if (L.uPointer) gl.uniform2f(L.uPointer, this.pointer.x, this.pointer.y);
    if (L.uPointerPower) gl.uniform1f(L.uPointerPower, this.pointer.strength);
    if (L.uClick) gl.uniform2f(L.uClick, this.click.x, this.click.y);
    if (L.uClickAge) gl.uniform1f(L.uClickAge, this.click.age);
    if (L.uPulse) gl.uniform1f(L.uPulse, (this.click.power == null ? 1 : this.click.power) * Math.exp(-this.click.age * 3.2));
    if (L.uFace) gl.uniform2f(L.uFace, this.faceSmooth.x, this.faceSmooth.y);
    if (L.uFacePower) gl.uniform1f(L.uFacePower, this.faceSmooth.strength);
    if (L.uFaceOpen) gl.uniform1f(L.uFaceOpen, this.faceSmooth.open);
    if (L.uFaceSmile) gl.uniform1f(L.uFaceSmile, this.faceSmooth.smile);
    if (L.uFaceBlink) gl.uniform1f(L.uFaceBlink, this.faceSmooth.blink);
    if (L.uCol0) gl.uniform3f(L.uCol0, c[0][0], c[0][1], c[0][2]);
    if (L.uCol1) gl.uniform3f(L.uCol1, c[1][0], c[1][1], c[1][2]);
    if (L.uCol2) gl.uniform3f(L.uCol2, c[2][0], c[2][1], c[2][2]);
    if (L.uCol3) gl.uniform3f(L.uCol3, c[3][0], c[3][1], c[3][2]);
    if (L.uBg0) gl.uniform3f(L.uBg0, b[0][0], b[0][1], b[0][2]);
    if (L.uBg1) gl.uniform3f(L.uBg1, b[1][0], b[1][1], b[1][2]);
    if (L.uBg2) gl.uniform3f(L.uBg2, b[2][0], b[2][1], b[2][2]);
    if (L.uAccent) gl.uniform3f(L.uAccent, pal.accent[0], pal.accent[1], pal.accent[2]);
    if (L.uRes) gl.uniform2f(L.uRes, this.canvas.width, this.canvas.height);
  }

  _createTrailTarget(w, h) {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer();
    if (!fbo) {
      gl.deleteTexture(tex);
      return null;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    if (!ok) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      return null;
    }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return { tex, fbo };
  }

  _ensureTrail() {
    if (!this.gl || !this.aux || this.trailBroken) return null;
    if (!(this.cssW > 2 && this.cssH > 2)) return null;
    if (this.trail && this.trail.cssW === this.cssW && this.trail.cssH === this.cssH) return this.trail;
    this._disposeTrail();
    const scale = Math.min(0.8, 1400 / Math.max(this.cssW, this.cssH));
    const w = Math.max(8, Math.round(this.cssW * scale));
    const h = Math.max(8, Math.round(this.cssH * scale));
    const front = this._createTrailTarget(w, h);
    const back = front ? this._createTrailTarget(w, h) : null;
    if (!front || !back) {
      const gl = this.gl;
      if (front) {
        if (front.fbo) gl.deleteFramebuffer(front.fbo);
        if (front.tex) gl.deleteTexture(front.tex);
      }
      if (back) {
        if (back.fbo) gl.deleteFramebuffer(back.fbo);
        if (back.tex) gl.deleteTexture(back.tex);
      }
      // 该环境无法创建离屏轨迹缓冲：后续直接走屏幕叠加路径，避免每帧反复重建
      this.trailBroken = true;
      return null;
    }
    this.trail = { w, h, cssW: this.cssW, cssH: this.cssH, front, back };
    return this.trail;
  }

  _draw(dt) {
    const gl = this.gl;
    const fx = this.fx;
    const progs = this.programsFor;
    if (!gl || !fx || !progs) return;
    const def = FX[this.effectId];
    const bg = progs.bg;
    const sprite = progs.sprite;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (def.shaders.trail) {
      const t = this._ensureTrail();
      if (t && this.aux) {
        this._drawTrail(t, bg, sprite, dt);
        return;
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.useProgram(bg.prog);
    this._bindQuad(bg);
    this._setCommon(bg, h);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, def.shaders.additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(sprite.prog);
    this._bindPoints(sprite);
    this._setCommon(sprite, h);
    gl.drawArrays(gl.POINTS, 0, fx.count);
  }

  _drawTrail(t, bg, sprite, dt) {
    const gl = this.gl;
    const fx = this.fx;
    const aux = this.aux;
    if (!aux || !aux.fade || !aux.copy) return;
    const fade = aux.fade;
    const copy = aux.copy;
    const w = this.canvas.width;
    const h = this.canvas.height;

    // 1) 旧拖尾衰减写入 back
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.back.fbo);
    gl.viewport(0, 0, t.w, t.h);
    gl.disable(gl.BLEND);
    gl.useProgram(fade.prog);
    this._bindQuad(fade);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.front.tex);
    if (fade.u.uTex) gl.uniform1i(fade.u.uTex, 0);
    if (fade.u.uFade) gl.uniform1f(fade.u.uFade, Math.exp(-dt * 6.4));
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 2) 本帧粒子叠加写入 back
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.useProgram(sprite.prog);
    this._bindPoints(sprite);
    this._setCommon(sprite, t.h);
    gl.drawArrays(gl.POINTS, 0, fx.count);

    // 3) 屏幕：背景 + 拖尾叠加
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.useProgram(bg.prog);
    this._bindQuad(bg);
    this._setCommon(bg, h);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(copy.prog);
    this._bindQuad(copy);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.back.tex);
    if (copy.u.uTex) gl.uniform1i(copy.u.uTex, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    const tmp = t.front;
    t.front = t.back;
    t.back = tmp;
  }

  /* ---------------------------- 内部：主循环 / 尺寸 / 可见性 ---------------------------- */

  _frame(now) {
    this.raf = 0;
    if (this.destroyed || this.paused || this.hidden || this.contextLost || this.glFailed || !this.gl || !this.fx || !this.programsFor) {
      return;
    }
    if (!this._lastTs) this._lastTs = now;
    let rawDt = (now - this._lastTs) / 1000;
    this._lastTs = now;
    if (!(rawDt > 0)) rawDt = 1 / 60;
    if (rawDt > 0.05) rawDt = 0.05;
    if (!(this.cssW > 2 && this.cssH > 2)) {
      this._schedule();
      return;
    }
    try {
      const dt = rawDt * this.speed;
      this.time += dt;
      if (this.click.age < 90) this.click.age = Math.min(90, this.click.age + dt);
      this._updatePointer(rawDt);
      this._updateDragBursts(now);
      FX[this.effectId].update(this.fx, dt, this.time, this.pointer, this.click, this.faceSmooth, this.hand2Smooth);
      this._uploadFrame();
      this._draw(dt);
      this._tickStats(rawDt);
    } catch (err) {
      this._fatal(err);
      return;
    }
    this._schedule();
  }

  _schedule() {
    if (this.raf || this.destroyed || this.paused || this.hidden || this.contextLost || this.glFailed || !this.gl || !this.fx) return;
    this.raf = requestAnimationFrame(this._frame);
  }

  _stopLoop() {
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  _renderOnce() {
    if (!this._canRender() || !(this.cssW > 2 && this.cssH > 2)) return;
    try {
      FX[this.effectId].update(this.fx, 0, this.time, this.pointer, this.click, this.faceSmooth, this.hand2Smooth);
      this._uploadFrame();
      this._draw(0);
      this._syncStatsUI();
    } catch (err) {
      this._fatal(err);
    }
  }

  _onResize() {
    if (this.destroyed) return;
    this._resize();
  }

  _resize() {
    if (this.destroyed || !this.root || !this.canvas) return;
    let rect;
    try {
      rect = this.root.getBoundingClientRect();
    } catch (err) {
      return;
    }
    if (!rect || rect.width < 2 || rect.height < 2) return;
    const cssW = Math.max(2, Math.round(rect.width));
    const cssH = Math.max(2, Math.round(rect.height));
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    // 像素总量上限，避免超大窗口 / 高 DPR 拖慢 GPU
    if (cssW * cssH * dpr * dpr > 2600000) {
      dpr = Math.max(0.75, Math.sqrt(2600000 / (cssW * cssH)));
    }
    const bw = Math.max(1, Math.round(cssW * dpr));
    const bh = Math.max(1, Math.round(cssH * dpr));
    const sizeChanged = bw !== this.canvas.width || bh !== this.canvas.height;
    const cssChanged = cssW !== this.cssW || cssH !== this.cssH;
    if (!sizeChanged && !cssChanged) return;
    this.cssW = cssW;
    this.cssH = cssH;
    this.aspect = cssW / cssH;
    this.dpr = dpr;
    if (sizeChanged) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    if (this.fx) this.fx.aspect = this.aspect;
    // 尺寸变化后重新定位指针 / 面部光环
    this._cursorKey = '';
    this._cursor2Key = '';
    this._faceUIKey = '';
    this._updateCursorFromInput();
    this._updateFaceUI();
    if (this.gl && !this.contextLost && !this.glFailed) {
      try { glSafeViewport(this.gl, this.canvas.width, this.canvas.height); } catch (err) { /* ignore */ }
    }
    if (this.paused && this._canRender() && !this.hidden) this._renderOnce();
    else if (!this.paused && !this.hidden && !this.raf) this._schedule();
  }

  _onVisibility() {
    if (this.destroyed) return;
    const hidden = !!document.hidden;
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    if (hidden) {
      this._stopLoop();
      this.fps = 0;
      this._syncStatsUI();
      this._notifyStatsCore(0, this._count());
    } else {
      this._lastTs = 0;
      this._fpsTime = 0;
      this._fpsFrames = 0;
      if (!this.paused && this._canRender()) this._schedule();
      this._notifyStats();
    }
  }

  _onContextLost(e) {
    if (this.destroyed) return;
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    this.contextLost = true;
    this._stopLoop();
    this.fps = 0;
    if (this.root) this.root.classList.add('is-lost');
    if (this.refs && this.refs.lost) this.refs.lost.hidden = false;
    this._syncStatsUI();
    this._status('WebGL 上下文丢失，正在等待恢复', 'warn');
    this._notifyStatsCore(0, this._count());
  }

  _onContextRestored() {
    if (this.destroyed) return;
    this.contextLost = false;
    try {
      this._teardownGL();
      if (!this._setupGL()) throw new Error('资源重建失败');
      if (!this._resetEffect(false)) {
        if (!this.glFailed) this._enterFallback('WebGL 恢复失败：效果初始化失败');
        return;
      }
    } catch (err) {
      if (!this.glFailed) this._enterFallback('WebGL 恢复失败：' + (err && err.message ? err.message : String(err)));
      return;
    }
    if (this.root) this.root.classList.remove('is-lost');
    if (this.refs && this.refs.lost) this.refs.lost.hidden = true;
    this._lastTs = 0;
    this._fpsTime = 0;
    this._fpsFrames = 0;
    if (!this.glFailed) this._status('粒子渲染已恢复', 'ok');
    this._notifyStats();
    if (!this.paused && !this.hidden) this._schedule();
  }

  _fatal(err) {
    try { console.error('[mos-particles] 渲染异常：', err); } catch (e) { /* ignore */ }
    this._stopLoop();
    this._enterFallback('渲染异常：' + (err && err.message ? err.message : String(err)));
  }

  _enterFallback(reason) {
    if (this.destroyed) return;
    this.glFailed = true;
    this._stopLoop();
    this.fx = null;
    this.programsFor = null;
    this.fps = 0;
    if (reason) {
      try { console.warn('[mos-particles] 已降级：' + reason); } catch (e) { /* ignore */ }
    }
    if (this.root) {
      this.root.classList.add('is-fallback');
      this.root.classList.remove('is-lost');
    }
    if (this.refs) {
      if (this.refs.fallback) this.refs.fallback.hidden = false;
      if (this.refs.fallbackText) {
        this.refs.fallbackText.textContent = reason
          ? '原因：' + reason + '。粒子效果已安全停止，其余界面不受影响。'
          : '当前环境未能启用 WebGL，粒子效果不会运行。';
      }
    }
    this._syncStatsUI();
    this._syncPauseUI();
    this._status('WebGL 不可用，粒子效果未启动', 'error');
    this._notifyStatsCore(0, 0);
  }
}

function gl_deleteProgramSafe(gl, prog) {
  if (gl && prog) gl.deleteProgram(prog);
}

function glSafeViewport(gl, w, h) {
  if (gl && typeof gl.viewport === 'function') gl.viewport(0, 0, w, h);
}

/* ------------------------------------------------------------------ */
/* 入口                                                                */
/* ------------------------------------------------------------------ */

export function mountParticleLibrary(root, options = {}) {
  return new ParticleLibrary(root, options);
}
