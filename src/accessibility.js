// MOS 无障碍沟通：手语 / 口型自定义词库 + 语音转写 + 翻译 + 语音控电脑
// 纯前端模块：手语 / 口型用现有 MediaPipe 追踪结果做本地 kNN；语音经本地桥（SAPI）或浏览器 Web Speech；
// 翻译走内置短语库 + 可选在线代理（/translate）；语音命令经本地桥执行白名单系统动作。
// 说明：通用 CSL/ASL 句子级手语翻译与通用口型读句需要训练模型/数据集，见 docs/ACCESSIBILITY.md。

/* ============================== 纯函数（可单测） ============================== */

const clamp01 = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : 0);
const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- 内置短语库（离线兜底） ----------
export const PHRASE_PAIRS = [
  ['你好', 'Hello'], ['您好', 'Hello'], ['你好吗', 'How are you?'], ['我很好', 'I am fine.'],
  ['谢谢', 'Thank you'], ['谢谢你', 'Thank you'], ['谢谢你的帮助', 'Thank you for your help'],
  ['不客气', "You're welcome"], ['对不起', 'Sorry'], ['没关系', "It's okay"],
  ['请', 'Please'], ['请帮我', 'Please help me'], ['我需要帮助', 'I need help'],
  ['我需要翻译', 'I need an interpreter'], ['请找会手语的人', 'Please find someone who knows sign language'],
  ['我会手语', 'I use sign language'], ['我使用手语', 'I use sign language'],
  ['我听不见', 'I cannot hear'], ['我听不懂', 'I do not understand'], ['我不会说话', 'I cannot speak'],
  ['请说慢一点', 'Please speak more slowly'], ['请你再说一遍', 'Please say that again'],
  ['请写下来', 'Please write it down'], ['请写字', 'Please write it down'],
  ['是', 'Yes'], ['不是', 'No'], ['好', 'Okay'], ['不好', 'Not good'], ['可以', 'Yes, that is okay'], ['不可以', 'No, that is not allowed'],
  ['请稍等', 'Please wait a moment'], ['请等我', 'Please wait for me'],
  ['我要水', 'I want water'], ['我渴了', 'I am thirsty'], ['我饿了', 'I am hungry'], ['我要吃东西', 'I want to eat'],
  ['我要去洗手间', 'I need to use the restroom'], ['洗手间在哪里', 'Where is the restroom?'],
  ['我要去医院', 'I need to go to the hospital'], ['医院在哪里', 'Where is the hospital?'],
  ['我不舒服', 'I do not feel well'], ['我生病了', 'I am sick'], ['请叫医生', 'Please call a doctor'], ['请叫救护车', 'Please call an ambulance'],
  ['请帮我打电话', 'Please help me make a phone call'], ['报警', 'Call the police'],
  ['我迷路了', 'I am lost'], ['请帮我回家', 'Please help me go home'], ['家在哪里', 'Where is home?'],
  ['多少钱', 'How much is it?'], ['这是什么', 'What is this?'], ['你叫什么名字', 'What is your name?'],
  ['我的朋友', 'My friend'], ['我的家人', 'My family'], ['我', 'I'], ['你', 'You'], ['他', 'He'], ['她', 'She'],
  ['需要', 'need'], ['帮助', 'help'], ['水', 'water'], ['吃', 'eat'], ['喝', 'drink'], ['厕所', 'restroom'], ['洗手间', 'restroom'],
  ['医院', 'hospital'], ['医生', 'doctor'], ['警察', 'police'], ['家', 'home'], ['朋友', 'friend'], ['家人', 'family'],
  ['翻译', 'interpreter'], ['手语', 'sign language'], ['写字', 'write'], ['慢一点', 'more slowly'], ['再说一遍', 'say it again'],
  ['不', 'not'], ['很', 'very'], ['请', 'please'], ['哪里', 'where'], ['什么', 'what'], ['谁', 'who'], ['为什么', 'why'], ['怎么', 'how'],
  ['今天', 'today'], ['明天', 'tomorrow'], ['现在', 'now'], ['这里', 'here'], ['那里', 'there'],
  ['早上好', 'Good morning'], ['晚上好', 'Good evening'], ['再见', 'Goodbye'], ['晚安', 'Good night'],
  ['请帮我叫出租车', 'Please call a taxi for me'], ['我要去火车站', 'I want to go to the train station'],
  ['我要去机场', 'I want to go to the airport'], ['请帮我翻译', 'Please translate for me'],
  ['我会写字', 'I can write'], ['请用文字交流', 'Please communicate by text'],
];

const PHRASE_ZH_EN = new Map();
const PHRASE_EN_ZH = new Map();
const ZH_KEYS_SORTED = [];
for (const [zh, en] of PHRASE_PAIRS) {
  if (!PHRASE_ZH_EN.has(zh)) PHRASE_ZH_EN.set(zh, en);
  const enKey = cleanEn(en);
  if (enKey && !PHRASE_EN_ZH.has(enKey)) PHRASE_EN_ZH.set(enKey, zh);
}
for (const key of PHRASE_ZH_EN.keys()) ZH_KEYS_SORTED.push(key);
ZH_KEYS_SORTED.sort((a, b) => b.length - a.length);

function cleanText(text) {
  return String(text == null ? '' : text)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*([，。！？；：、,.!?;:])\s*/g, '$1')
    .trim();
}

function cleanEn(text) {
  return cleanText(text).replace(/[.?!。！？]+$/g, '').trim().toLowerCase();
}

/** 离线短语翻译：支持整句精确匹配 + 中文按词最长匹配 / 英文按词表；覆盖不到返回 null。 */
export function offlineTranslate(text, dir = 'zh-en') {
  const raw = cleanText(text);
  if (!raw) return '';
  if (dir === 'en-zh') {
    const en = cleanEn(raw);
    if (PHRASE_EN_ZH.has(en)) return PHRASE_EN_ZH.get(en);
    const words = en.split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    let out = '';
    let i = 0;
    let all = true;
    while (i < words.length) {
      let matched = false;
      for (let len = Math.min(5, words.length - i); len >= 1; len--) {
        const key = words.slice(i, i + len).join(' ');
        if (PHRASE_EN_ZH.has(key)) {
          out += PHRASE_EN_ZH.get(key);
          i += len;
          matched = true;
          break;
        }
      }
      if (!matched) { all = false; break; }
    }
    return all && out ? out : null;
  }
  // 中文 → 英文
  if (PHRASE_ZH_EN.has(raw)) return PHRASE_ZH_EN.get(raw);
  const compact = raw.replace(/\s+/g, '');
  if (PHRASE_ZH_EN.has(compact)) return PHRASE_ZH_EN.get(compact);
  let out = [];
  let i = 0;
  while (i < compact.length) {
    let matched = null;
    for (const key of ZH_KEYS_SORTED) {
      if (key.length <= compact.length - i && compact.startsWith(key, i)) { matched = key; break; }
    }
    if (!matched) return null;
    out.push(PHRASE_ZH_EN.get(matched));
    i += matched.length;
  }
  return out.length ? out.join(' ') : null;
}

// ---------- 语音命令解析 ----------
export const LAUNCH_TARGETS = {
  browser: { label: '浏览器', zh: ['浏览器', '默认浏览器', '网页', '上网'], en: ['browser', 'the browser', 'web browser'] },
  edge: { label: 'Edge 浏览器', zh: ['edge', '微软浏览器'], en: ['edge', 'microsoft edge'] },
  chrome: { label: 'Chrome 浏览器', zh: ['chrome', '谷歌浏览器'], en: ['chrome', 'google chrome'] },
  notepad: { label: '记事本', zh: ['记事本', '文本编辑器'], en: ['notepad', 'text editor'] },
  calculator: { label: '计算器', zh: ['计算器'], en: ['calculator'] },
  explorer: { label: '文件资源管理器', zh: ['文件资源管理器', '资源管理器', '文件夹', '我的电脑'], en: ['file explorer', 'explorer', 'file manager'] },
  settings: { label: '设置', zh: ['设置', '系统设置'], en: ['settings', 'system settings'] },
  camera: { label: '相机', zh: ['相机', '摄像头'], en: ['camera'] },
  terminal: { label: '终端', zh: ['终端', '命令行', '命令提示符', 'powershell'], en: ['terminal', 'command prompt', 'powershell'] },
  paint: { label: '画图', zh: ['画图', '画板', '绘图'], en: ['paint', 'paint app', 'mspaint'] },
  vscode: { label: 'VS Code', zh: ['vs code', 'vscode', '代码编辑器', 'visual studio code'], en: ['vs code', 'vscode', 'visual studio code', 'code'] },
};

const KEY_COMMANDS = [
  { action: 'enter', zh: ['回车', '确认', '确定', '发送', '按回车', '按确认', '按发送'], en: ['enter', 'confirm', 'send', 'press enter'], label: '回车 / 确认' },
  { action: 'backspace', zh: ['退格', '删除', '删掉', '删了', '按删除'], en: ['backspace', 'delete', 'press backspace'], label: '退格 / 删除' },
  { action: 'copy', zh: ['复制', '复制一下'], en: ['copy'], label: '复制' },
  { action: 'paste', zh: ['粘贴'], en: ['paste'], label: '粘贴' },
  { action: 'cut', zh: ['剪切'], en: ['cut'], label: '剪切' },
  { action: 'selectAll', zh: ['全选'], en: ['select all'], label: '全选' },
  { action: 'undo', zh: ['撤销'], en: ['undo'], label: '撤销' },
  { action: 'save', zh: ['保存'], en: ['save'], label: '保存' },
  { action: 'closeWindow', zh: ['关闭窗口', '关闭当前窗口', '关掉窗口', '关掉当前窗口'], en: ['close window', 'close this window', 'close the window'], label: '关闭当前窗口' },
  { action: 'ctrlTab', zh: ['切换标签页', '下一个标签页', '下一标签页'], en: ['next tab', 'switch tab'], label: '切换到下一个标签页' },
  { action: 'ctrlTabPrev', zh: ['上一个标签页', '上一标签页'], en: ['previous tab', 'last tab'], label: '切换到上一个标签页' },
  { action: 'appNext', zh: ['切换窗口', '下一个窗口', '下一窗口', '切到下一个窗口'], en: ['switch window', 'next window', 'switch to next window'], label: '切换到下一个窗口' },
  { action: 'appPrev', zh: ['上一个窗口', '上一窗口', '切回上一个窗口'], en: ['previous window', 'last window'], label: '切换到上一个窗口' },
];

function normalizeSpeech(text) {
  let s = cleanText(text).replace(/[。！？!?.]+$/g, '').trim();
  for (let i = 0; i < 2; i++) s = s.replace(/^(?:请帮我|帮我|请|麻烦|能不能|可以)\s*/u, '').trim();
  return s;
}

export function describeCommand(cmd) {
  if (!cmd || cmd.kind === 'none') return '';
  if (cmd.kind === 'stop') return '停止语音聆听';
  if (cmd.kind === 'action') {
    const found = KEY_COMMANDS.find((k) => k.action === cmd.action);
    return found ? found.label : `按键：${cmd.action}`;
  }
  if (cmd.kind === 'system') {
    if (cmd.action === 'launch') return `打开 ${(LAUNCH_TARGETS[cmd.target] && LAUNCH_TARGETS[cmd.target].label) || cmd.target}`;
    if (cmd.action === 'search') return `搜索：${cmd.query}`;
    if (cmd.action === 'type') return `输入文字：${cmd.text.length > 12 ? cmd.text.slice(0, 12) + '…' : cmd.text}`;
    if (cmd.action === 'lock') return '锁屏';
    if (cmd.action === 'minimizeAll') return '最小化所有窗口';
    if (cmd.action === 'volume') return `音量：${cmd.direction === 'up' ? '增大' : cmd.direction === 'down' ? '减小' : '静音'}`;
  }
  return '';
}

/** 解析中文 / 英文语音命令；返回 {kind:'stop'|'action'|'system'|'none', ...}。 */
export function parseVoiceCommand(input) {
  const raw = normalizeSpeech(input);
  if (!raw) return { kind: 'none', text: '' };
  const lower = raw.toLowerCase().replace(/\s+/g, ' ').trim();
  const zh = raw.replace(/\s+/g, '');

  // 停止
  if (/^(?:停止语音|停止监听|关闭语音|停止语音控制|别听了|不用听了|stop listening|stop voice|stop)$/i.test(zh) || /^(?:stop listening|stop voice|stop)$/i.test(lower)) {
    return { kind: 'stop', label: '停止语音聆听' };
  }
  // 打开应用
  let m = zh.match(/^(?:打开|启动|运行)(.+)$/u);
  if (m) {
    const targetText = m[1].replace(/^(?:一下|这个|那个)/u, '');
    for (const [id, info] of Object.entries(LAUNCH_TARGETS)) {
      if (info.zh.some((k) => targetText === k.replace(/\s+/g, '') || targetText.startsWith(k.replace(/\s+/g, '')))) {
        return { kind: 'system', action: 'launch', target: id, label: `打开 ${info.label}` };
      }
    }
    return { kind: 'none', text: raw, reason: 'unknown-app', target: targetText };
  }
  m = lower.match(/^(?:open|launch|start)\s+(?:the\s+)?(.+)$/);
  if (m) {
    const targetText = m[1].replace(/\s+(?:app|application)$/i, '').trim();
    for (const [id, info] of Object.entries(LAUNCH_TARGETS)) {
      if (info.en.some((k) => targetText === k || targetText.startsWith(k + ' '))) {
        return { kind: 'system', action: 'launch', target: id, label: `打开 ${info.label}` };
      }
    }
    return { kind: 'none', text: raw, reason: 'unknown-app', target: targetText };
  }
  // 搜索
  m = zh.match(/^(?:搜索|搜一下|搜一搜|查一下|查查|查询|百度一下|谷歌一下|上网搜)(?:一下)?(.+)$/u);
  if (m && m[1].trim()) return { kind: 'system', action: 'search', query: m[1].trim(), label: `搜索：${m[1].trim()}` };
  m = lower.match(/^(?:search|google|look up|lookup)\s+(.+)$/);
  if (m && m[1].trim()) return { kind: 'system', action: 'search', query: raw.slice(raw.toLowerCase().indexOf(m[1])).trim(), label: `搜索：${m[1].trim()}` };
  // 输入文字
  m = zh.match(/^(?:输入|打字|键入|输入文字|打上)(.+)$/u);
  if (m && m[1].trim()) return { kind: 'system', action: 'type', text: m[1].trim(), label: `输入文字：${m[1].trim().slice(0, 16)}` };
  m = lower.match(/^(?:type|write)\s+(.+)$/);
  if (m && m[1].trim()) return { kind: 'system', action: 'type', text: raw.slice(raw.toLowerCase().indexOf(m[1])).trim(), label: `输入文字：${m[1].trim().slice(0, 16)}` };
  // 系统
  if (/^(?:锁屏|锁定屏幕|锁定电脑|锁一下屏|lock(?: the)?(?: screen| computer| pc)?)$/i.test(zh) || /^(?:lock screen|lock computer|lock pc|lock)$/i.test(lower)) {
    return { kind: 'system', action: 'lock', label: '锁屏' };
  }
  if (/^(?:最小化所有窗口|全部最小化|最小化全部|显示桌面|minimize all(?: windows)?|show desktop)$/i.test(zh) || /^(?:minimize all(?: windows)?|show desktop)$/i.test(lower)) {
    return { kind: 'system', action: 'minimizeAll', label: '最小化所有窗口' };
  }
  if (/^(?:音量|声音)(?:调)?(?:大|加|增大|提高)(?:一点|一些|点)?$|^(?:volume up|turn (?:it )?up|louder)$/i.test(zh) || /^(?:volume up|turn (?:it )?up|louder)$/i.test(lower)) {
    return { kind: 'system', action: 'volume', direction: 'up', label: '音量增大' };
  }
  if (/^(?:音量|声音)(?:调)?(?:小|减小|调低|降低)(?:一点|一些|点)?$|^(?:volume down|turn (?:it )?down|quieter)$/i.test(zh) || /^(?:volume down|turn (?:it )?down|quieter)$/i.test(lower)) {
    return { kind: 'system', action: 'volume', direction: 'down', label: '音量减小' };
  }
  if (/^(?:静音|关闭声音|声音关掉|mute)$/i.test(zh) || /^mute$/i.test(lower)) {
    return { kind: 'system', action: 'volume', direction: 'mute', label: '静音' };
  }
  // 按键命令
  for (const item of KEY_COMMANDS) {
    if (item.zh.includes(zh) || item.en.includes(lower)) {
      return { kind: 'action', action: item.action, label: item.label };
    }
  }
  return { kind: 'none', text: raw };
}

export const VOICE_COMMAND_HELP = [
  { group: '打开应用', items: ['打开浏览器', '打开记事本', '打开计算器', '打开文件资源管理器', '打开设置', '打开相机', '打开终端', '打开画图', '打开 VS Code', 'open notepad / open browser'] },
  { group: '文字输入', items: ['输入 你好世界（粘贴到当前窗口）', '搜索 今天的天气（用浏览器搜索）', 'type hello world / search weather'] },
  { group: '编辑按键', items: ['回车 / 确认 / 发送', '退格 / 删除', '复制 / 粘贴 / 剪切 / 全选 / 撤销 / 保存', '关闭窗口', '切换窗口 / 下一个窗口 / 上一个窗口', '下一个标签页 / 上一个标签页'] },
  { group: '系统', items: ['最小化所有窗口 / 显示桌面', '锁屏', '音量增大 / 音量减小 / 静音', '停止语音'] },
];

// ---------- 手 / 口特征 + kNN 分类 ----------
const SIGN_TIP_IDS = [4, 8, 12, 16, 20];

/** 归一化 21 个手部关键点（腕部为原点、最大距离为尺度）+ 手指伸直位 + 指尖距离，共 52 维。 */
export function extractSignFeatures(hand) {
  if (!hand || !Array.isArray(hand.landmarks) || hand.landmarks.length < 21) return null;
  const lm = hand.landmarks;
  const wrist = lm[0];
  if (!wrist || !Number.isFinite(wrist.x) || !Number.isFinite(wrist.y)) return null;
  let maxD = 0.04;
  for (let i = 1; i < 21; i++) {
    const p = lm[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    const d = Math.hypot(p.x - wrist.x, p.y - wrist.y);
    if (d > maxD) maxD = d;
  }
  const vec = [];
  for (let i = 0; i < 21; i++) {
    const p = lm[i];
    vec.push((p.x - wrist.x) / maxD, (p.y - wrist.y) / maxD);
  }
  const fs = hand.fingerStates || {};
  for (const name of ['thumb', 'index', 'middle', 'ring', 'pinky']) vec.push(fs[name] ? 1 : 0);
  for (const id of SIGN_TIP_IDS) {
    const p = lm[id];
    vec.push(Math.hypot(p.x - wrist.x, p.y - wrist.y) / maxD);
  }
  return vec;
}

const MOUTH_BLEND_NAMES = [
  'jawOpen', 'mouthClose', 'mouthFunnel', 'mouthPucker', 'mouthSmileLeft', 'mouthSmileRight',
  'mouthStretchLeft', 'mouthStretchRight', 'mouthUpperUpLeft', 'mouthUpperUpRight',
  'mouthLowerDownLeft', 'mouthLowerDownRight', 'cheekSquintLeft', 'cheekSquintRight',
];

/** 口型特征：ARKit 嘴部 blendshape（14）+ 嘴部几何（张嘴 / 唇宽 / 圆度，共 3）→ 17 维。 */
export function extractMouthFeatures(face) {
  if (!face) return null;
  const b = face.blends || {};
  const lm = face.landmarks;
  let open = 0;
  let width = 0;
  let round = 0;
  if (Array.isArray(lm) && lm[13] && lm[14] && lm[61] && lm[291]) {
    const scaleBase = (lm[33] && lm[263]) ? Math.hypot(lm[33].x - lm[263].x, lm[33].y - lm[263].y) : 0.12;
    const faceScale = Math.max(0.04, scaleBase);
    const mouthW = Math.max(0.005, Math.hypot(lm[61].x - lm[291].x, lm[61].y - lm[291].y));
    const mouthH = Math.hypot(lm[13].x - lm[14].x, lm[13].y - lm[14].y);
    open = clamp01(mouthH / (faceScale * 0.42));
    width = clamp01(mouthW / (faceScale * 0.72));
    round = clamp01((mouthH / mouthW) * 1.6);
  }
  const hasBlend = Object.keys(b).length > 0;
  if (!hasBlend && !open && !width) return null;
  const vec = MOUTH_BLEND_NAMES.map((name) => clamp01(b[name] || 0));
  vec.push(open, width, round);
  return vec;
}

/** 当前口型提示（给 UI 用）。 */
export function describeMouth(face, feature) {
  const b = (face && face.blends) || {};
  const jaw = clamp01(b.jawOpen != null ? b.jawOpen : (feature ? feature[0] : 0));
  const funnel = clamp01(b.mouthFunnel || 0);
  const pucker = clamp01(b.mouthPucker || 0);
  const smile = Math.max(clamp01(b.mouthSmileLeft || 0), clamp01(b.mouthSmileRight || 0));
  const stretch = Math.max(clamp01(b.mouthStretchLeft || 0), clamp01(b.mouthStretchRight || 0));
  const geOpen = feature ? clamp01(feature[14]) : 0;
  const geRound = feature ? clamp01(feature[16]) : 0;
  let viseme = '闭唇';
  if (jaw < 0.1 && funnel < 0.2 && pucker < 0.2) viseme = '闭唇 / 静音';
  else if (pucker > 0.32 || funnel > 0.32 || geRound > 0.52) viseme = '圆唇（O / U）';
  else if (stretch > 0.32 || smile > 0.45) viseme = '扁唇（E / I）';
  else if (jaw > 0.55 || geOpen > 0.65) viseme = '大张（A）';
  else if (jaw > 0.25) viseme = '微张';
  return { viseme, jaw, funnel, pucker, smile, open: geOpen, round: geRound };
}

/* ---------- 内置词库：基础手势词 / 口型音节 / 常用词卡（无需训练） ---------- */

// MediaPipe GestureRecognizer 自带的标准手型 → 沟通用词。是“标准手型到常用词”的约定，
// 不是 CSL / ASL 标准手语；真正的通用手语句子翻译需要数据与模型（见 docs/ACCESSIBILITY.md）。
export const BUILTIN_SIGN_GESTURES = {
  Closed_Fist: { word: '不', shape: '握拳' },
  Open_Palm: { word: '请', shape: '张开手掌' },
  Pointing_Up: { word: '你', shape: '食指向上' },
  Victory: { word: '二', shape: '剪刀手 / 2' },
  Thumb_Up: { word: '好', shape: '竖大拇指' },
  Thumb_Down: { word: '不好', shape: '倒大拇指' },
  ILoveYou: { word: '谢谢', shape: '拇指+食指+小指' },
};

// 口型音节：嘴型 → 发音 / 字，作为不出声时的基础表达；不是通用读唇成句。
export const BUILTIN_LIP_SYLLABLES = [
  { code: 'A', word: '啊', shape: '大张嘴' },
  { code: 'O', word: '哦', shape: '圆唇 / O' },
  { code: 'E', word: '呃', shape: '微张嘴' },
  { code: 'I', word: '衣', shape: '扁唇 / 微笑' },
  { code: 'M', word: '呣', shape: '双唇闭紧' },
];

// 点选即可追加的常用词卡；两个页签共用。训练自定义词后也可以点回这些词补句子。
export const BUILTIN_WORDS = [
  '你好', '谢谢', '请', '不', '好', '是', '不是', '我', '你', '要',
  '帮助', '需要帮助', '听不见', '不会说话', '听不懂', '请稍等', '写字', '慢一点',
  '医院', '洗手间', '水', '吃饭', '家', '再见', '多少钱', '哪里', '什么', '朋友',
  '请帮我叫救护车', '请帮我报警', '我迷路了', '我需要翻译', '请找会手语的人', '请说慢一点',
  '请再说一遍', '谢谢你的帮助', '我要去机场', '我要去火车站', '请帮我叫出租车', '我可以写字',
];

/** 内置基础手势 → 词；手势分数不足或不是标准手型时返回空串。 */
export function builtinSignWord(hand) {
  if (!hand) return '';
  const info = BUILTIN_SIGN_GESTURES[hand.gesture];
  const score = typeof hand.gestureScore === 'number' ? hand.gestureScore : 1;
  if (info && score >= 0.55) return info.word;
  // 非标准 / 低置信度手型：按伸出指数兜底（1 指=一 … 5 指=五），补充数字沟通
  const n = Number(hand.fingerCount);
  if (Number.isInteger(n) && n >= 1 && n <= 5) return ['一', '二', '三', '四', '五'][n - 1];
  return '';
}

/** 内置口型音节：根据嘴型提示映射到 啊/哦/呃/衣/呣；静息闭唇（未压唇）不触发。 */
export function builtinLipSyllable(face, feature) {
  if (!face) return null;
  const info = describeMouth(face, feature);
  const b = face.blends || {};
  const jaw = clamp01(b.jawOpen != null ? b.jawOpen : info.jaw);
  const pucker = clamp01(b.mouthPucker || 0);
  const funnel = clamp01(b.mouthFunnel || 0);
  const stretch = Math.max(clamp01(b.mouthStretchLeft || 0), clamp01(b.mouthStretchRight || 0));
  const smile = Math.max(clamp01(b.mouthSmileLeft || 0), clamp01(b.mouthSmileRight || 0));
  // 优先按 blendshape 判断，避免几何“圆度”把单纯大张嘴误判成圆唇
  if (pucker > 0.32 || funnel > 0.32) return { code: 'O', word: '哦', shape: '圆唇 / O' };
  if (stretch > 0.32 || smile > 0.45) return { code: 'I', word: '衣', shape: '扁唇 / 微笑' };
  if (jaw > 0.55) return { code: 'A', word: '啊', shape: '大张嘴' };
  if (jaw > 0.25) return { code: 'E', word: '呃', shape: '微张嘴' };
  if (info.viseme.includes('圆唇')) return { code: 'O', word: '哦', shape: '圆唇 / O' };
  if (info.viseme.includes('扁唇')) return { code: 'I', word: '衣', shape: '扁唇 / 微笑' };
  if (info.viseme.includes('大张')) return { code: 'A', word: '啊', shape: '大张嘴' };
  if (info.viseme.includes('微张')) return { code: 'E', word: '呃', shape: '微张嘴' };
  if (info.viseme.includes('闭唇')) {
    const close = Math.max(clamp01(b.mouthClose || 0), clamp01(b.mouthPressLeft || 0), clamp01(b.mouthPressRight || 0));
    if (close > 0.4) return { code: 'M', word: '呣', shape: '双唇闭紧' };
  }
  return null;
}

/** 计算单条向量与样本集的 kNN 结果；置信度综合“距离阈值”与“与第二名差距”。 */
export function classifyVector(samples, vector, options = {}) {
  const maxDistance = Number.isFinite(options.maxDistance) ? options.maxDistance : 0.7;
  if (!Array.isArray(samples) || !samples.length || !Array.isArray(vector) || !vector.length) return null;
  const dim = vector.length;
  const bestByLabel = new Map();
  for (const sample of samples) {
    if (!sample || !Array.isArray(sample.vector) || sample.vector.length !== dim) continue;
    let sum = 0;
    for (let i = 0; i < dim; i++) {
      const d = vector[i] - (Number(sample.vector[i]) || 0);
      sum += d * d;
    }
    const dist = Math.sqrt(sum / dim);
    if (!bestByLabel.has(sample.label) || dist < bestByLabel.get(sample.label)) bestByLabel.set(sample.label, dist);
  }
  if (!bestByLabel.size) return null;
  const sorted = Array.from(bestByLabel.entries()).sort((a, b) => a[1] - b[1]);
  const [label, bestDist] = sorted[0];
  const secondDist = sorted[1] ? sorted[1][1] : bestDist + 0.18;
  const absConf = clamp01(1 - bestDist / Math.max(0.01, maxDistance));
  const margin = clamp01((secondDist - bestDist) / Math.max(0.001, secondDist));
  const confidence = clamp01(absConf * 0.62 + margin * 0.38);
  return { label, confidence, distance: bestDist, secondDistance: secondDist, maxDistance };
}

export function flattenVocab(vocab) {
  const out = [];
  for (const word of vocab || []) {
    if (!word || !Array.isArray(word.samples)) continue;
    for (const vec of word.samples) {
      if (Array.isArray(vec) && vec.length) out.push({ label: word.label, vector: vec });
    }
  }
  return out;
}

/* ============================== 工作台 UI / 状态 ============================== */

const SIGN_KEY = 'mocap.a11y.signVocab.v1';
const LIP_KEY = 'mocap.a11y.lipVocab.v1';
const SIGN_SAMPLE_COUNT = 5;
const LIP_SAMPLE_COUNT = 5;
const SIGN_THRESHOLD = 0.58;
const LIP_THRESHOLD = 0.6;
const SIGN_STABLE_FRAMES = 4;
const LIP_STABLE_FRAMES = 5;
const EMIT_COOLDOWN_MS = 1200;
const SAMPLE_INTERVAL_MS = 110;

function safeParseVocab(raw, featureLen) {
  try {
    const arr = JSON.parse(raw || '[]');
    if (!Array.isArray(arr)) return [];
    return arr.filter((w) => w && typeof w.label === 'string' && w.label.trim() && Array.isArray(w.samples))
      .map((w) => ({
        label: w.label.trim().slice(0, 40),
        samples: w.samples.filter((s) => Array.isArray(s) && s.length === featureLen && s.every(Number.isFinite)).slice(0, 8),
      }))
      .filter((w) => w.samples.length)
      .slice(0, 40);
  } catch {
    return [];
  }
}

function loadVocab(key, featureLen) {
  try { return safeParseVocab(localStorage.getItem(key) || '[]', featureLen); } catch { return []; }
}

function saveVocab(key, vocab) {
  try { localStorage.setItem(key, JSON.stringify(vocab)); } catch {}
}

/** 创建无障碍工作台；host 由 main.js 提供（摄像头、追踪、桥）。 */
export function initAccessibility(host) {
  const params = host.params || new URLSearchParams();
  const state = {
    open: false,
    tab: 'sign',
    text: '',
    translation: '',
    translating: false,
    translateSeq: 0,
    savedPreset: null,
    captureStartedByA11y: false,
    largeText: (() => {
      try { return localStorage.getItem('mocap.a11y.largeText') === '1'; } catch { return false; }
    })(),
    timer: 0,
    translateTimer: 0,
    sign: {
      vocab: loadVocab(SIGN_KEY, 52),
      builtin: true,
      recog: false,
      recording: null,
      live: { handCount: 0, feature: null },
      cand: { label: '', confidence: 0, count: 0, lockLabel: '', source: '', miss: 0 },
      lastEmitAt: 0,
      lastMissingAt: 0,
    },
    lip: {
      vocab: loadVocab(LIP_KEY, 17),
      builtin: true,
      recog: false,
      recording: null,
      live: { face: null, feature: null, mouth: null },
      cand: { label: '', confidence: 0, count: 0, lockLabel: '', source: '', miss: 0 },
      lastEmitAt: 0,
    },
    voice: {
      listening: false,
      starting: false,
      engine: 'local',
      lang: 'zh-CN',
      forTab: 'voice',
      userStopped: false,
      browserRec: null,
      lastHeard: '',
      lastConfidence: null,
      commandLog: [],
      lastCommand: null,
      status: '未开始',
      helpOpen: false,
    },
  };

  // ---------- 构建 DOM ----------
  const helpHtml = VOICE_COMMAND_HELP.map((g) => `<div class="a11y-help-row"><b>${escapeHtml(g.group)}</b><span>${g.items.map((it) => `<code>${escapeHtml(it)}</code>`).join('')}</span></div>`).join('');
  const signGestureChips = Object.values(BUILTIN_SIGN_GESTURES).map((info) =>
    `<button class="a11y-chip" type="button" data-a11y-add-text="${escapeHtml(info.word)}" title="${escapeHtml(info.shape)} → ${escapeHtml(info.word)}">${escapeHtml(info.shape)} → <b>${escapeHtml(info.word)}</b></button>`).join('');
  const lipSyllableChips = BUILTIN_LIP_SYLLABLES.map((item) =>
    `<button class="a11y-chip" type="button" data-a11y-add-text="${escapeHtml(item.word)}" title="${escapeHtml(item.shape)} → ${escapeHtml(item.word)}">${escapeHtml(item.shape)} → <b>${escapeHtml(item.word)}</b></button>`).join('');
  const commonWordChips = BUILTIN_WORDS.map((word) =>
    `<button class="a11y-chip a11y-chip-word" type="button" data-a11y-add-text="${escapeHtml(word)}">${escapeHtml(word)}</button>`).join('');
  const modal = document.createElement('div');
  modal.className = 'a11y-modal hidden';
  modal.id = 'a11yModal';
  modal.innerHTML = `
    <div class="a11y-card" role="dialog" aria-modal="true" aria-labelledby="a11yTitle" tabindex="-1">
      <header class="a11y-head">
        <div>
          <div class="eyebrow">ACCESSIBILITY · LOCAL FIRST</div>
          <h2 id="a11yTitle">无障碍沟通</h2>
          <p>手语 / 口型 / 语音 → 文字 → 翻译；语音还能直接操控电脑。数据尽量留在本机。</p>
        </div>
        <div class="a11y-head-actions">
          <button class="a11y-large-btn" id="a11yLargeToggle" type="button" aria-pressed="false" title="大字模式：放大文字与按钮，适合低视力 / 远距离阅读">大字</button>
          <button class="a11y-close" id="a11yClose" type="button" aria-label="关闭无障碍沟通" title="关闭（Esc）">×</button>
        </div>
      </header>
      <nav class="a11y-tabs" role="tablist" aria-label="无障碍功能">
        <button class="a11y-tab is-active" data-a11y-tab="sign" role="tab" aria-selected="true" type="button">手语</button>
        <button class="a11y-tab" data-a11y-tab="lip" role="tab" aria-selected="false" type="button">口型</button>
        <button class="a11y-tab" data-a11y-tab="voice" role="tab" aria-selected="false" type="button">语音 / 控电脑</button>
        <span class="a11y-tab-note">辅助沟通工具 · 不替代专业手语翻译 / 医疗法律意见</span>
      </nav>
      <div class="a11y-body">
        <div class="a11y-main">
          <section class="a11y-pane is-active" data-a11y-pane="sign" role="tabpanel" aria-label="手语">
            <div class="a11y-panel-head">
              <h3>手语词库</h3>
              <span class="a11y-badge" id="a11ySignCapBadge">摄像头未开启</span>
            </div>
            <details class="a11y-builtin" open>
              <summary>内置手语词库 <span class="a11y-meta">7 个基础手势词 · ${BUILTIN_WORDS.length} 个常用词 · 无需训练</span></summary>
              <label class="a11y-check"><input type="checkbox" id="a11ySignBuiltinRecog" checked /><span>启用内置手势识别（标准手型 → 常用词；你训练的自定义词优先）</span></label>
              <div class="a11y-chips">${signGestureChips}</div>
              <div class="a11y-builtin-words"><b>常用词</b><div class="a11y-chips">${commonWordChips}</div></div>
              <p class="a11y-note">内置手势是 MediaPipe 标准手型与词语的沟通约定（握拳=不、张掌=请、食指=你、剪刀手=二、拇指上=好、拇指下=不好、拇指+食指+小指（我爱你手势）=谢谢）；其他手型按伸出指数兜底：1 指=一、2 指=二、3 指=三、4 指=四、5 指=五。它们不是 CSL / ASL 标准手语；句子级通用手语翻译需接入 Geo-Sign 等模型，见 <code>docs/ACCESSIBILITY.md</code>。点词卡可直接追加到右侧文字。</p>
            </details>
            <p class="a11y-note">自定义手语词（更准、更贴合你或家人）：录入常用词——保持动作约 1 秒，录 5 次；识别时自定义词优先于内置手势。开箱不内置通用 CSL / ASL 词库。</p>
            <div class="a11y-cap-row">
              <button class="btn primary" id="a11ySignCam" type="button">开启手势摄像头</button>
              <button class="btn ghost" id="a11ySignRecog" type="button" aria-pressed="false">开始识别</button>
            </div>
            <div class="a11y-live">
              <span class="a11y-live-dot" id="a11ySignDot"></span>
              <span class="a11y-live-text" id="a11ySignLive">等待摄像头…</span>
              <span class="a11y-candidate" id="a11ySignCand"></span>
            </div>
            <div class="a11y-train-row">
              <input id="a11ySignWord" class="a11y-input" maxlength="24" placeholder="输入一个词 / 短句，例如：你好" autocomplete="off" />
              <button class="btn primary" id="a11ySignRecord" type="button">录入 5 次</button>
              <span class="a11y-progress" id="a11ySignProgress">0 / 5</span>
            </div>
            <div class="a11y-vocab" id="a11ySignVocab"></div>
            <div class="a11y-file-row">
              <button class="btn ghost small" id="a11ySignExport" type="button">导出词库</button>
              <button class="btn ghost small" id="a11ySignImport" type="button">导入词库</button>
              <input type="file" id="a11ySignImportFile" accept="application/json,.json" hidden />
              <span class="a11y-meta" id="a11ySignMeta"></span>
            </div>
          </section>
          <section class="a11y-pane" data-a11y-pane="lip" role="tabpanel" aria-label="口型">
            <div class="a11y-panel-head">
              <h3>口型词库</h3>
              <span class="a11y-badge" id="a11yLipCapBadge">摄像头未开启</span>
            </div>
            <details class="a11y-builtin" open>
              <summary>内置口型词库 <span class="a11y-meta">5 个口型音节 · ${BUILTIN_WORDS.length} 个常用词 · 无需训练</span></summary>
              <label class="a11y-check"><input type="checkbox" id="a11yLipBuiltinRecog" checked /><span>启用内置口型音节识别（大张=啊、圆唇=哦、微张=呃、扁唇=衣、闭唇压唇=呣；自定义口型词优先）</span></label>
              <div class="a11y-chips">${lipSyllableChips}</div>
              <div class="a11y-builtin-words"><b>常用词</b><div class="a11y-chips">${commonWordChips}</div></div>
              <p class="a11y-note">口型音节是嘴型到发音 / 字的辅助，不是通用读唇成句；语音辅助转写时会暂停内置音节识别，避免把说话嘴型当成音节。点词卡可直接追加到右侧文字。</p>
            </details>
            <p class="a11y-note">自定义口型词（更准、可表示具体词）：不出声，保持嘴型约 1 秒，录 5 次；长句优先用“语音辅助转写”；通用无声读唇成句需要数据集和模型。</p>
            <div class="a11y-cap-row">
              <button class="btn primary" id="a11yLipCam" type="button">开启面部摄像头</button>
              <button class="btn ghost" id="a11yLipRecog" type="button" aria-pressed="false">开始识别</button>
              <button class="btn ghost" id="a11yLipSpeak" type="button">语音辅助转写</button>
            </div>
            <div class="a11y-mouth">
              <div class="a11y-meter"><span>张嘴</span><div class="a11y-bar"><i id="a11yMouthOpen"></i></div><b id="a11yMouthOpenVal">0%</b></div>
              <div class="a11y-meter"><span>唇宽</span><div class="a11y-bar"><i id="a11yMouthWidth"></i></div><b id="a11yMouthWidthVal">0%</b></div>
              <div class="a11y-meter"><span>圆唇</span><div class="a11y-bar"><i id="a11yMouthRound"></i></div><b id="a11yMouthRoundVal">0%</b></div>
              <div class="a11y-viseme"><span>口型提示</span><b id="a11yViseme">—</b></div>
            </div>
            <div class="a11y-live">
              <span class="a11y-live-dot" id="a11yLipDot"></span>
              <span class="a11y-live-text" id="a11yLipLive">等待摄像头…</span>
              <span class="a11y-candidate" id="a11yLipCand"></span>
            </div>
            <div class="a11y-train-row">
              <input id="a11yLipWord" class="a11y-input" maxlength="24" placeholder="输入一个词 / 短句，例如：谢谢" autocomplete="off" />
              <button class="btn primary" id="a11yLipRecord" type="button">录入 5 次</button>
              <span class="a11y-progress" id="a11yLipProgress">0 / 5</span>
            </div>
            <div class="a11y-vocab" id="a11yLipVocab"></div>
            <div class="a11y-file-row">
              <button class="btn ghost small" id="a11yLipExport" type="button">导出词库</button>
              <button class="btn ghost small" id="a11yLipImport" type="button">导入词库</button>
              <input type="file" id="a11yLipImportFile" accept="application/json,.json" hidden />
              <span class="a11y-meta" id="a11yLipMeta"></span>
            </div>
          </section>
          <section class="a11y-pane" data-a11y-pane="voice" role="tabpanel" aria-label="语音与语音控电脑">
            <div class="a11y-panel-head">
              <h3>语音转文字 + 语音控电脑</h3>
              <span class="a11y-badge" id="a11yVoiceBadge">未开始</span>
            </div>
            <p class="a11y-note">本地 Windows 语音识别离线运行（需要系统已安装对应语言的语音识别器；本机常见为中文）；也可以切浏览器语音（在线、多语言）。语音既可用于听写，也可执行下方命令；执行前不需要关闭本窗口，命令作用于当前前台窗口 / 系统。</p>
            <div class="a11y-voice-row">
              <label>识别引擎
                <select id="a11yVoiceEngine" class="a11y-input">
                  <option value="local">本地 Windows 语音（离线）</option>
                  <option value="browser">浏览器语音（在线，多语言）</option>
                </select>
              </label>
              <label>语言
                <select id="a11yVoiceLang" class="a11y-input">
                  <option value="zh-CN">中文（普通话）</option>
                  <option value="en-US">English</option>
                </select>
              </label>
              <button class="btn primary" id="a11yVoiceToggle" type="button">开始聆听</button>
            </div>
            <div class="a11y-live">
              <span class="a11y-live-dot" id="a11yVoiceDot"></span>
              <span class="a11y-live-text" id="a11yVoiceLive">未开始：点“开始聆听”，或直接到下方输入命令</span>
            </div>
            <div class="a11y-checks">
              <label class="a11y-check"><input type="checkbox" id="a11yCommandMode" checked /><span>匹配到的命令 → 操控电脑</span></label>
              <label class="a11y-check"><input type="checkbox" id="a11yNonCommand" checked /><span>没匹配命令的语音 → 当作文本并翻译</span></label>
            </div>
            <div class="a11y-cmd-row">
              <input id="a11yCmdInput" class="a11y-input" maxlength="200" placeholder="没有麦克风？输入命令测试，例如：打开记事本 / 搜索 天气 / 输入 你好" autocomplete="off" />
              <button class="btn ghost" id="a11yCmdRun" type="button">执行</button>
            </div>
            <details class="a11y-help" id="a11yHelp">
              <summary>语音命令示例（中文 / English）</summary>
              ${helpHtml}
              <p class="a11y-note">提示：说“打开浏览器”后浏览器会到前台，再说“输入 天气”即可把文字粘贴进去；“关闭窗口 / 锁屏 / 最小化所有窗口”属于系统动作，请确认当前窗口后再说。</p>
            </details>
            <div class="a11y-cmd-log" id="a11yCmdLog" aria-live="polite"></div>
          </section>
        </div>
        <aside class="a11y-output" aria-label="文字与翻译">
          <div class="a11y-out-head">
            <h3>文字与翻译</h3>
            <span class="a11y-meta" id="a11yTextCount">0 字</span>
          </div>
          <textarea id="a11yText" class="a11y-textarea" rows="5" placeholder="手语 / 口型识别结果、语音转写或直接输入的文字会出现在这里…"></textarea>
          <div class="a11y-trans-row">
            <select id="a11yDir" class="a11y-input" aria-label="翻译方向">
              <option value="zh-en">中文 → English</option>
              <option value="en-zh">English → 中文</option>
            </select>
            <label class="a11y-check"><input type="checkbox" id="a11yAuto" checked /><span>自动翻译</span></label>
            <label class="a11y-check"><input type="checkbox" id="a11yOnline" checked /><span>在线翻译</span></label>
          </div>
          <div class="a11y-trans-out">
            <div class="a11y-out-head"><h3>译文</h3><span class="a11y-meta" id="a11yTransState"></span></div>
            <div id="a11yTranslated" class="a11y-translated" lang="en">—</div>
          </div>
          <div class="a11y-out-actions">
            <button class="btn primary" id="a11yTranslate" type="button">翻译</button>
            <button class="btn ghost" id="a11ySpeak" type="button">朗读</button>
            <button class="btn ghost" id="a11yCopy" type="button">复制</button>
            <button class="btn ghost" id="a11yClear" type="button">清空</button>
          </div>
          <p class="a11y-note" id="a11yTransNote">内置短语库可离线翻译常用句；勾选“在线翻译”时，文本会发送到第三方翻译服务（MyMemory）。翻译结果仅供参考，正式场合请使用专业翻译。</p>
        </aside>
      </div>
    </div>`;
  document.body.appendChild(modal);

  const rootEl = modal;
  const $ = (id) => rootEl.querySelector(`#${id}`);
  const el = {
    card: rootEl.querySelector('.a11y-card'),
    close: $('a11yClose'), tabs: Array.from(rootEl.querySelectorAll('[data-a11y-tab]')),
    largeToggle: $('a11yLargeToggle'),
    panes: Array.from(rootEl.querySelectorAll('[data-a11y-pane]')),
    signCam: $('a11ySignCam'), signRecog: $('a11ySignRecog'), signBadge: $('a11ySignCapBadge'), signDot: $('a11ySignDot'),
    signLive: $('a11ySignLive'), signCand: $('a11ySignCand'), signWord: $('a11ySignWord'), signRecord: $('a11ySignRecord'),
    signProgress: $('a11ySignProgress'), signVocab: $('a11ySignVocab'), signMeta: $('a11ySignMeta'),
    signExport: $('a11ySignExport'), signImport: $('a11ySignImport'), signImportFile: $('a11ySignImportFile'),
    signBuiltinRecog: $('a11ySignBuiltinRecog'),
    lipCam: $('a11yLipCam'), lipRecog: $('a11yLipRecog'), lipBadge: $('a11yLipCapBadge'), lipDot: $('a11yLipDot'),
    lipLive: $('a11yLipLive'), lipCand: $('a11yLipCand'), lipWord: $('a11yLipWord'), lipRecord: $('a11yLipRecord'),
    lipProgress: $('a11yLipProgress'), lipVocab: $('a11yLipVocab'), lipMeta: $('a11yLipMeta'), lipSpeak: $('a11yLipSpeak'),
    lipExport: $('a11yLipExport'), lipImport: $('a11yLipImport'), lipImportFile: $('a11yLipImportFile'),
    lipBuiltinRecog: $('a11yLipBuiltinRecog'),
    mouthOpen: $('a11yMouthOpen'), mouthOpenVal: $('a11yMouthOpenVal'), mouthWidth: $('a11yMouthWidth'), mouthWidthVal: $('a11yMouthWidthVal'),
    mouthRound: $('a11yMouthRound'), mouthRoundVal: $('a11yMouthRoundVal'), viseme: $('a11yViseme'),
    voiceBadge: $('a11yVoiceBadge'), voiceEngine: $('a11yVoiceEngine'), voiceLang: $('a11yVoiceLang'), voiceToggle: $('a11yVoiceToggle'),
    voiceDot: $('a11yVoiceDot'), voiceLive: $('a11yVoiceLive'), commandMode: $('a11yCommandMode'), nonCommand: $('a11yNonCommand'),
    cmdInput: $('a11yCmdInput'), cmdRun: $('a11yCmdRun'), cmdLog: $('a11yCmdLog'), help: $('a11yHelp'),
    text: $('a11yText'), textCount: $('a11yTextCount'), dir: $('a11yDir'), auto: $('a11yAuto'), online: $('a11yOnline'),
    translated: $('a11yTranslated'), transState: $('a11yTransState'), translate: $('a11yTranslate'), speak: $('a11ySpeak'),
    copy: $('a11yCopy'), clear: $('a11yClear'), transNote: $('a11yTransNote'),
  };

  const setText = (node, value) => { if (node && node.textContent !== value) node.textContent = value; };
  const setStatus = (text, cls = '') => { host.onStatus?.(text, cls); };
  const isDryRun = () => !!host.isDryRun?.();

  function currentCapture() {
    try { return host.getCapture() || { camera: false, mode: 'idle', mirror: true }; } catch { return { camera: false, mode: 'idle', mirror: true }; }
  }
  function hasModality(mode, need) {
    if (need === 'hand') return mode === 'hand' || mode === 'fusion';
    return mode === 'face' || mode === 'fusion';
  }

  // ---------- 文字 / 翻译 ----------
  function syncTextCount() {
    const n = Array.from(state.text || '').length;
    setText(el.textCount, `${n} 字`);
    if (el.text && el.text.value !== state.text) el.text.value = state.text;
  }
  function appendText(text) {
    const add = String(text == null ? '' : text).trim();
    if (!add) return;
    let t = state.text || '';
    if (t && !/\s$/.test(t) && !/[，。！？,.!?;；:：]$/.test(t)) t += ' ';
    state.text = (t + add).slice(0, 4000);
    syncTextCount();
    scheduleTranslate();
    syncVoiceUI();
  }
  function scheduleTranslate() {
    clearTimeout(state.translateTimer);
    if (!el.auto || !el.auto.checked) return;
    state.translateTimer = setTimeout(() => { void translateNow({ auto: true }); }, 600);
  }
  function setTransNote(text, isError = false) {
    if (!el.transNote) return;
    el.transNote.textContent = text;
    el.transNote.classList.toggle('error', !!isError);
  }
  async function translateNow({ auto = false } = {}) {
    const text = cleanText(state.text);
    const dir = el.dir ? el.dir.value : 'zh-en';
    const from = dir === 'en-zh' ? 'en' : 'zh-CN';
    const to = dir === 'en-zh' ? 'zh-CN' : 'en';
    if (!text) {
      state.translation = '';
      setText(el.translated, '—');
      setText(el.transState, '');
      if (!auto) setStatus('没有需要翻译的文字');
      return;
    }
    const offline = offlineTranslate(text, dir);
    const online = !!(el.online && el.online.checked);
    const seq = ++state.translateSeq;
    if (!online) {
      if (offline) {
        state.translation = offline;
        setText(el.translated, offline);
        setText(el.transState, '离线短语库');
        setTransNote('当前为离线翻译：使用内置常用短语 / 词库。整句翻译请勾选“在线翻译”（文本会发送到第三方翻译服务）。');
        if (!auto) setStatus('已用离线短语库翻译');
      } else {
        state.translation = '';
        setText(el.translated, '—');
        setText(el.transState, '离线未覆盖');
        setTransNote('内置短语库没有覆盖这句；勾选“在线翻译”可翻译整句（文本会发送到第三方翻译服务，需要联网）。', true);
        if (!auto) setStatus('内置短语库未覆盖；可开启在线翻译');
      }
      return;
    }
    state.translating = true;
    setText(el.transState, '翻译中…');
    setTransNote('正在请求在线翻译（文本会发送到 MyMemory 第三方翻译服务）…');
    let onlineResult = '';
    let onlineError = '';
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      const res = await fetch('/translate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, from, to }), signal: ctrl.signal,
      });
      clearTimeout(timer);
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.ok && data.translatedText) onlineResult = String(data.translatedText);
      else onlineError = (data && data.message) || `HTTP ${res.status}`;
    } catch (err) {
      onlineError = (err && err.name === 'AbortError') ? '在线翻译超时' : '在线翻译不可用';
    }
    if (seq !== state.translateSeq) return;
    state.translating = false;
    if (onlineResult) {
      state.translation = cleanText(onlineResult);
      setText(el.translated, state.translation);
      setText(el.transState, '在线翻译 · MyMemory');
      el.translated.setAttribute('lang', dir === 'zh-en' ? 'en' : 'zh-CN');
      setTransNote('已使用在线翻译（文本发送到第三方 MyMemory）。翻译仅供参考；关闭“在线翻译”后只使用本地短语库。');
      if (!auto) setStatus('在线翻译完成');
      return;
    }
    if (offline) {
      state.translation = offline;
      setText(el.translated, offline);
      setText(el.transState, '离线短语库（在线失败）');
      setTransNote(`在线翻译失败（${onlineError || '网络错误'}），已回退到离线短语库。`, true);
      if (!auto) setStatus('在线翻译失败，已回退离线短语库', 'error');
    } else {
      state.translation = '';
      setText(el.translated, '—');
      setText(el.transState, '翻译失败');
      setTransNote(`在线翻译失败：${onlineError || '网络错误'}。可以重试，或关闭在线翻译使用内置短语库。`, true);
      if (!auto) setStatus('翻译失败：在线翻译不可用', 'error');
    }
  }
  function speakNow() {
    const translated = (state.translation || '').trim();
    const source = cleanText(state.text);
    const toSpeak = translated || source;
    if (!toSpeak) { setStatus('没有可朗读的内容'); return; }
    if (typeof speechSynthesis === 'undefined') { setStatus('当前环境不支持朗读（缺少 speechSynthesis）', 'error'); return; }
    const dir = el.dir ? el.dir.value : 'zh-en';
    const lang = translated ? (dir === 'zh-en' ? 'en-US' : 'zh-CN') : (dir === 'zh-en' ? 'zh-CN' : 'en-US');
    try {
      speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(toSpeak);
      utter.lang = lang;
      utter.rate = 0.95;
      const voices = speechSynthesis.getVoices ? speechSynthesis.getVoices() : [];
      const voice = voices.find((v) => v.lang === lang) || voices.find((v) => v.lang && v.lang.startsWith(lang.slice(0, 2)));
      if (voice) utter.voice = voice;
      speechSynthesis.speak(utter);
      setStatus('正在朗读…');
    } catch (err) {
      setStatus('朗读失败：' + ((err && err.message) || '未知错误'), 'error');
    }
  }
  async function copyOutput() {
    const translated = (state.translation || '').trim();
    const payload = translated ? `${state.text}\n${translated}` : state.text;
    if (!payload.trim()) { setStatus('没有可复制的内容'); return; }
    let ok = false;
    try { await navigator.clipboard.writeText(payload); ok = true; } catch {
      try { el.text.focus(); el.text.select(); ok = document.execCommand('copy'); } catch {}
    }
    setStatus(ok ? '已复制文字与译文' : '复制失败，请手动选择文本复制', ok ? 'ok' : 'error');
  }
  function clearOutput() {
    state.text = '';
    state.translation = '';
    if (el.text) el.text.value = '';
    setText(el.translated, '—');
    setText(el.transState, '');
    syncTextCount();
    clearTimeout(state.translateTimer);
    setStatus('已清空文字');
  }

  // ---------- 词库渲染 / 录入 ----------
  function vocabOf(tab) { return tab === 'sign' ? state.sign.vocab : state.lip.vocab; }
  function storageKeyOf(tab) { return tab === 'sign' ? SIGN_KEY : LIP_KEY; }
  function featureLenOf(tab) { return tab === 'sign' ? 52 : 17; }
  function renderVocab(tab) {
    const vocab = vocabOf(tab);
    const wrap = tab === 'sign' ? el.signVocab : el.lipVocab;
    const meta = tab === 'sign' ? el.signMeta : el.lipMeta;
    if (wrap) {
      if (!vocab.length) {
        wrap.innerHTML = `<div class="a11y-empty">还没有词。输入一个词，点“录入 5 次”，然后保持${tab === 'sign' ? '手语动作' : '嘴型'}约 1 秒。</div>`;
      } else {
        wrap.innerHTML = vocab.map((w, i) => `
          <div class="a11y-word">
            <button class="a11y-word-main" type="button" data-a11y-add="${tab}" data-index="${i}" title="点击手动追加到文本">${escapeHtml(w.label)}<small>${w.samples.length} 次样本</small></button>
            <button class="a11y-word-del" type="button" data-a11y-del="${tab}" data-index="${i}" title="删除这个词" aria-label="删除 ${escapeHtml(w.label)}">×</button>
          </div>`).join('');
      }
    }
    if (meta) setText(meta, vocab.length ? `${vocab.length} 个词 · 保存在本机浏览器` : '本地词库为空');
  }
  function saveVocabOf(tab) {
    saveVocab(storageKeyOf(tab), vocabOf(tab));
    renderVocab(tab);
  }
  function addWordSample(tab, label, samples) {
    const vocab = vocabOf(tab);
    const sampleList = samples.map((s) => Array.from(s)).slice(0, 8);
    const existing = vocab.find((w) => w.label === label);
    if (existing) existing.samples = sampleList;
    else vocab.unshift({ label, samples: sampleList });
    if (vocab.length > 40) vocab.length = 40;
    saveVocabOf(tab);
  }
  function handleVocabClick(event) {
    const addBtn = event.target.closest('[data-a11y-add]');
    if (addBtn) {
      const tab = addBtn.dataset.a11yAdd;
      const idx = Number(addBtn.dataset.index);
      const word = vocabOf(tab)[idx];
      if (word) appendText(word.label);
      return;
    }
    const delBtn = event.target.closest('[data-a11y-del]');
    if (delBtn) {
      const tab = delBtn.dataset.a11yDel;
      const idx = Number(delBtn.dataset.index);
      const vocab = vocabOf(tab);
      if (vocab[idx]) {
        const label = vocab[idx].label;
        vocab.splice(idx, 1);
        saveVocabOf(tab);
        setStatus(`已删除词：${label}`);
        if (tab === 'sign') resetCandidate('sign');
        else resetCandidate('lip');
      }
    }
  }
  function resetCandidate(tab) {
    const s = state[tab];
    s.cand = { label: '', confidence: 0, count: 0, lockLabel: '', source: '', miss: 0 };
  }
  function builtinAvailable(tab) {
    return !!state[tab].builtin;
  }
  function builtinLabel(tab) {
    return tab === 'sign'
      ? `${Object.keys(BUILTIN_SIGN_GESTURES).length} 个内置手势词`
      : `${BUILTIN_LIP_SYLLABLES.length} 个内置口型音节`;
  }
  function exportVocab(tab) {
    const vocab = vocabOf(tab);
    if (!vocab.length) { setStatus('词库为空，没有可导出的内容'); return; }
    const payload = { app: 'MOS', type: tab === 'sign' ? 'sign-vocab' : 'lip-vocab', version: 1, exportedAt: new Date().toISOString(), words: vocab };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mos-${tab === 'sign' ? 'sign' : 'lip'}-vocab.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    setStatus(`已导出 ${vocab.length} 个${tab === 'sign' ? '手语' : '口型'}词`);
  }
  async function importVocab(tab, file) {
    if (!file) return;
    try {
      const raw = await file.text();
      const data = JSON.parse(raw);
      const words = Array.isArray(data) ? data : (data && Array.isArray(data.words) ? data.words : null);
      if (!words) throw new Error('JSON 里没有 words 数组');
      const incoming = safeParseVocab(JSON.stringify(words), featureLenOf(tab));
      if (!incoming.length) throw new Error('没有可用的词 / 样本（维度不匹配或字段缺失）');
      const vocab = vocabOf(tab);
      let added = 0;
      let replaced = 0;
      for (const w of incoming) {
        const idx = vocab.findIndex((x) => x.label === w.label);
        if (idx >= 0) { vocab[idx].samples = w.samples; replaced++; } else { vocab.unshift(w); added++; }
        if (vocab.length > 40) vocab.length = 40;
      }
      saveVocabOf(tab);
      resetCandidate(tab);
      setStatus(`已导入：新增 ${added} 个词，覆盖 ${replaced} 个词`);
    } catch (err) {
      setStatus('导入词库失败：' + ((err && err.message) || '文件格式不对'), 'error');
    }
  }
  async function ensureTabCapture(tab) {
    const need = tab === 'sign' ? 'hand' : 'face';
    const before = currentCapture();
    if (before.camera && hasModality(before.mode, need)) return true;
    // 已有追踪结果（例如外部注入 / 测试帧）时不必强制再开摄像头
    const existing = need === 'hand' ? (host.getHands?.() || []) : (host.getFaces?.() || []);
    if (existing.length) return true;
    try {
      if (!before.camera) state.captureStartedByA11y = true;
      await host.ensureCapture(need);
      return true;
    } catch (err) {
      state.captureStartedByA11y = false;
      setStatus(`开启${need === 'hand' ? '手势' : '面部'}摄像头失败：` + ((err && err.message) || '请检查权限 / 摄像头'), 'error');
      renderCaptureState();
      return false;
    }
  }

  function syncLargeText() {
    rootEl.classList.toggle('a11y-large', !!state.largeText);
    if (el.largeToggle) {
      el.largeToggle.setAttribute('aria-pressed', state.largeText ? 'true' : 'false');
      el.largeToggle.classList.toggle('is-on', !!state.largeText);
      el.largeToggle.textContent = state.largeText ? '标准字' : '大字';
      el.largeToggle.title = state.largeText ? '切回标准字号' : '大字模式：放大文字与按钮，适合低视力 / 远距离阅读';
    }
  }
  async function startRecording(tab) {
    if (state[tab].recording) return;
    const input = tab === 'sign' ? el.signWord : el.lipWord;
    const label = (input && input.value || '').trim().slice(0, 24);
    if (!label) { setStatus(`请先输入一个${tab === 'sign' ? '手语' : '口型'}词`); if (input) input.focus(); return; }
    const ok = await ensureTabCapture(tab);
    if (!ok) return;
    state[tab].recog = false;
    resetCandidate(tab);
    state[tab].recording = { label, samples: [], target: tab === 'sign' ? SIGN_SAMPLE_COUNT : LIP_SAMPLE_COUNT, lastAt: 0 };
    renderRecogButtons();
    if (tab === 'sign') { setText(el.signProgress, `0 / ${SIGN_SAMPLE_COUNT}`); setText(el.signLive, `正在录入「${label}」：保持手语动作…`); }
    else { setText(el.lipProgress, `0 / ${LIP_SAMPLE_COUNT}`); setText(el.lipLive, `正在录入「${label}」：保持嘴型（不出声）…`); }
    setStatus(`录入「${label}」：保持${tab === 'sign' ? '手语动作' : '嘴型'}约 1 秒…`, 'busy');
    try { input?.blur(); } catch {}
  }
  function renderRecogButtons() {
    if (el.signRecog) { el.signRecog.setAttribute('aria-pressed', state.sign.recog ? 'true' : 'false'); el.signRecog.classList.toggle('is-on', state.sign.recog); el.signRecog.textContent = state.sign.recog ? '停止识别' : '开始识别'; }
    if (el.lipRecog) { el.lipRecog.setAttribute('aria-pressed', state.lip.recog ? 'true' : 'false'); el.lipRecog.classList.toggle('is-on', state.lip.recog); el.lipRecog.textContent = state.lip.recog ? '停止识别' : '开始识别'; }
    if (el.signRecord) el.signRecord.disabled = !!state.sign.recording;
    if (el.lipRecord) el.lipRecord.disabled = !!state.lip.recording;
  }
  async function toggleRecognition(tab) {
    const s = state[tab];
    if (s.recog) {
      s.recog = false;
      s.recording = null;
      resetCandidate(tab);
      renderRecogButtons();
      setStatus(`${tab === 'sign' ? '手语' : '口型'}识别已停止`);
      return;
    }
    if (!s.vocab.length && !builtinAvailable(tab)) {
      setStatus(`词库为空：请启用内置${tab === 'sign' ? '手势' : '口型'}识别，或先录入至少一个自定义词`);
      return;
    }
    const ok = await ensureTabCapture(tab);
    if (!ok) return;
    s.recog = true;
    s.recording = null;
    resetCandidate(tab);
    renderRecogButtons();
    const parts = [];
    if (s.vocab.length) parts.push(`自定义 ${s.vocab.length} 个词`);
    if (builtinAvailable(tab)) parts.push(builtinLabel(tab));
    parts.push('常用词卡可点选');
    setStatus(`${tab === 'sign' ? '手语' : '口型'}识别中：${parts.join(' · ')}`, 'ok');
  }
  function finishRecording(tab, rec) {
    addWordSample(tab, rec.label, rec.samples);
    state[tab].recording = null;
    renderRecogButtons();
    if (tab === 'sign') {
      setText(el.signProgress, '5 / 5');
      if (el.signWord) el.signWord.value = '';
    } else {
      setText(el.lipProgress, '5 / 5');
      if (el.lipWord) el.lipWord.value = '';
    }
    setStatus(`已录入「${rec.label}」：${rec.samples.length} 次样本；点“开始识别”试试`, 'ok');
  }
  function processTraining(tab, feature, now) {
    const s = state[tab];
    const rec = s.recording;
    if (!rec) return;
    const progressEl = tab === 'sign' ? el.signProgress : el.lipProgress;
    if (!feature) {
      setText(progressEl, `${rec.samples.length} / ${rec.target} · 等待${tab === 'sign' ? '手' : '脸'}`);
      return;
    }
    if (now - rec.lastAt < SAMPLE_INTERVAL_MS) return;
    rec.lastAt = now;
    rec.samples.push(Array.from(feature));
    setText(progressEl, `${rec.samples.length} / ${rec.target}`);
    setText(tab === 'sign' ? el.signLive : el.lipLive, `正在录入「${rec.label}」：${rec.samples.length} / ${rec.target}`);
    if (rec.samples.length >= rec.target) finishRecording(tab, rec);
  }
  function processRecognition(tab, feature, now, hand = null, face = null) {
    const s = state[tab];
    if (!s.recog || s.recording) return;
    const profile = tab === 'sign'
      ? { threshold: SIGN_THRESHOLD, maxDistance: 0.7, stable: SIGN_STABLE_FRAMES }
      : { threshold: LIP_THRESHOLD, maxDistance: 0.55, stable: LIP_STABLE_FRAMES };
    const candEl = tab === 'sign' ? el.signCand : el.lipCand;
    const flat = flattenVocab(s.vocab);
    if (!feature) {
      s.cand = { label: '', confidence: 0, count: 0, lockLabel: '', source: '', miss: 0 };
      setText(candEl, '');
      return;
    }

    // 1) 自定义词库优先（真实训练样本，置信度达标才用）
    let picked = null;
    let res = null;
    if (flat.length) {
      res = classifyVector(flat, feature, { maxDistance: profile.maxDistance });
      if (res && res.confidence >= profile.threshold) {
        picked = { label: res.label, confidence: res.confidence, source: 'custom' };
      }
    }
    // 2) 内置手势 / 口型音节兜底（开箱可用，可在界面关闭）
    if (!picked && builtinAvailable(tab)) {
      if (tab === 'sign') {
        const word = builtinSignWord(hand);
        if (word) picked = { label: word, confidence: 0.9, source: 'builtin' };
      } else if (!(state.voice.listening && state.voice.forTab === 'lip')) {
        // 语音辅助转写进行中：暂停内置口型音节，避免把说话嘴型当成音节
        const syl = builtinLipSyllable(face, feature);
        if (syl) picked = { label: syl.word, confidence: 0.86, source: 'builtin' };
      }
    }

    if (!picked) {
      // 连续两帧没有任何候选：释放锁定，允许稍后重复同一个词（例如闭嘴后再做“啊”）
      s.cand.miss = (s.cand.miss || 0) + 1;
      if (s.cand.miss >= 2) s.cand.lockLabel = '';
      s.cand.label = '';
      s.cand.source = '';
      s.cand.confidence = res ? res.confidence : 0;
      s.cand.count = 0;
      setText(candEl, '');
      return;
    }
    s.cand.miss = 0;
    const confText = picked.source === 'builtin' ? '内置' : `${Math.round(picked.confidence * 100)}%`;

    if (s.cand.lockLabel) {
      if (picked.label !== s.cand.lockLabel) s.cand.lockLabel = '';
      else {
        setText(candEl, `${picked.label} · ${confText}（已输入，换动作 / 移开后再识别）`);
        return;
      }
    }
    if (s.cand.label === picked.label && s.cand.source === picked.source) s.cand.count++;
    else { s.cand.label = picked.label; s.cand.source = picked.source; s.cand.count = 1; }
    s.cand.confidence = picked.confidence;
    setText(candEl, picked.source === 'builtin' ? `内置 · ${picked.label}` : `${picked.label} · ${confText}`);
    if (s.cand.count >= profile.stable && now - s.lastEmitAt >= EMIT_COOLDOWN_MS) {
      appendText(picked.label);
      s.lastEmitAt = now;
      s.cand.count = 0;
      s.cand.lockLabel = picked.label;
      playFeedback(tab);
    }
  }
  function playFeedback(tab) {
    try {
      if (navigator.vibrate) navigator.vibrate(18);
    } catch {}
    // 轻量的视觉反馈：状态栏短暂闪一下
    try {
      const node = tab === 'sign' ? el.signCand : el.lipCand;
      if (node) { node.classList.add('flash'); setTimeout(() => node.classList.remove('flash'), 260); }
    } catch {}
  }

  // ---------- 摄像头状态 / 每帧更新 ----------
  function captureForTab(tab) {
    const cap = currentCapture();
    const need = tab === 'sign' ? 'hand' : 'face';
    const ready = cap.camera && hasModality(cap.mode, need);
    const hasOther = cap.camera && !ready;
    const btn = tab === 'sign' ? el.signCam : el.lipCam;
    const badge = tab === 'sign' ? el.signBadge : el.lipBadge;
    const dot = tab === 'sign' ? el.signDot : el.lipDot;
    if (btn) {
      btn.textContent = ready ? `摄像头已就绪（${tab === 'sign' ? '手' : '脸'}捕捉）`
        : hasOther ? `切换为${tab === 'sign' ? '手势' : '面部'}捕捉`
          : `开启${tab === 'sign' ? '手势' : '面部'}摄像头`;
      btn.classList.toggle('is-ready', ready);
    }
    if (badge) setText(badge, ready ? '摄像头已就绪' : hasOther ? '当前模式缺少所需捕捉' : '摄像头未开启');
    if (dot) dot.classList.toggle('is-on', ready);
    return { cap, need, ready, hasOther };
  }
  function renderCaptureState() {
    if (!state.open) return;
    captureForTab('sign');
    captureForTab('lip');
    if (!state.sign.recog && !state.sign.recording) {
      setText(el.signCand, '');
      const cap = currentCapture();
      if (!cap.camera || !hasModality(cap.mode, 'hand')) {
        setText(el.signLive, cap.camera ? '当前是面部捕捉；点“切换为手势捕捉”或“开始识别”' : '未开启摄像头：点“开启手势摄像头”，内置手势词可直接识别');
        setText(el.signCand, '');
      } else if (!state.sign.vocab.length && !builtinAvailable('sign')) setText(el.signLive, `手势已就绪（${state.sign.live.handCount} 只手）· 请启用内置手势或先录入至少一个自定义词`);
      else if (!state.sign.vocab.length) setText(el.signLive, `手势已就绪（${state.sign.live.handCount} 只手）· 内置手势可用，点“开始识别”`);
      else setText(el.signLive, `手势已就绪（${state.sign.live.handCount} 只手）· 点“开始识别”`);
    }
    if (!state.lip.recog && !state.lip.recording) {
      setText(el.lipCand, '');
      const cap = currentCapture();
      if (!cap.camera || !hasModality(cap.mode, 'face')) {
        setText(el.lipLive, cap.camera ? '当前是手势捕捉；点“切换为面部捕捉”或“开始识别”' : '未开启摄像头：点“开启面部摄像头”，内置口型音节可直接识别');
        setText(el.lipCand, '');
      } else if (!state.lip.vocab.length && !builtinAvailable('lip')) setText(el.lipLive, `面部已就绪（${(state.lip.live.face ? 1 : 0)} 张脸）· 请启用内置口型或先录入至少一个自定义词`);
      else if (!state.lip.vocab.length) setText(el.lipLive, `面部已就绪（${(state.lip.live.face ? 1 : 0)} 张脸）· 内置口型音节可用，点“开始识别”`);
      else setText(el.lipLive, `面部已就绪（${(state.lip.live.face ? 1 : 0)} 张脸）· 点“开始识别”`);
    }
  }
  function updateMouthUI(face, feature, now) {
    const info = describeMouth(face, feature);
    const openPct = Math.round(clamp01(info.open || info.jaw) * 100);
    const widthPct = Math.round(clamp01(feature ? feature[15] : 0) * 100);
    const roundPct = Math.round(clamp01(info.round || info.funnel) * 100);
    if (el.mouthOpen) el.mouthOpen.style.width = `${openPct}%`;
    if (el.mouthWidth) el.mouthWidth.style.width = `${widthPct}%`;
    if (el.mouthRound) el.mouthRound.style.width = `${roundPct}%`;
    setText(el.mouthOpenVal, `${openPct}%`);
    setText(el.mouthWidthVal, `${widthPct}%`);
    setText(el.mouthRoundVal, `${roundPct}%`);
    setText(el.viseme, info.viseme);
  }
  function update(hands = host.getHands?.() || [], faces = host.getFaces?.() || [], now = performance.now()) {
    if (!state.open) return;
    const handList = Array.isArray(hands) ? hands : [];
    const faceList = Array.isArray(faces) ? faces : [];
    if (state.tab === 'sign' || state.sign.recog || state.sign.recording) {
      // 指向手优先；没有指向手时取第一只
      const ordered = handList.slice().sort((a, b) => {
        const pa = a && ((a.fingerStates && a.fingerStates.index) || a.gesture === 'Pointing_Up') ? 1 : 0;
        const pb = b && ((b.fingerStates && b.fingerStates.index) || b.gesture === 'Pointing_Up') ? 1 : 0;
        return pb - pa;
      });
      const feat = ordered.length ? extractSignFeatures(ordered[0]) : null;
      state.sign.live.handCount = handList.length;
      state.sign.live.feature = feat;
      processTraining('sign', feat, now);
      processRecognition('sign', feat, now, ordered[0] || null, null);
      if (state.open && state.tab === 'sign') {
        captureForTab('sign');
        if (state.sign.recording) {
          const rec = state.sign.recording;
          if (!feat) setText(el.signLive, `正在录入「${rec.label}」：没检测到手，请把手放进画面…`);
        } else if (state.sign.recog) {
          if (!feat) setText(el.signLive, '识别中：请把手放进画面做词库里的动作…');
          else {
            const c = state.sign.cand;
            const candText = c.label ? (c.source === 'builtin' ? `内置 ${c.label}` : `${c.label}（${Math.round((c.confidence || 0) * 100)}%）`) : '—';
            setText(el.signLive, `识别中 · 手 ${handList.length} 只 · 候选：${candText}`);
          }
        }
      }
    }
    if (state.tab === 'lip' || state.lip.recog || state.lip.recording) {
      const face = faceList[0] || null;
      const feat = extractMouthFeatures(face);
      state.lip.live.face = face;
      state.lip.live.feature = feat;
      updateMouthUI(face, feat, now);
      processTraining('lip', feat, now);
      processRecognition('lip', feat, now, null, face);
      if (state.open && state.tab === 'lip') {
        captureForTab('lip');
        if (state.lip.recording) {
          const rec = state.lip.recording;
          if (!feat) setText(el.lipLive, `正在录入「${rec.label}」：没检测到脸，请把脸放进画面…`);
        } else if (state.lip.recog) {
          if (!feat) setText(el.lipLive, '识别中：请把脸放进画面并做出词库里的嘴型…');
          else {
            const c = state.lip.cand;
            const candText = c.label ? (c.source === 'builtin' ? `内置 ${c.label}` : `${c.label}（${Math.round((c.confidence || 0) * 100)}%）`) : '—';
            setText(el.lipLive, `识别中 · 候选：${candText}`);
          }
        }
      }
    }
    if (state.open) renderCaptureState();
  }

  // ---------- 语音 ----------
  function setVoiceStatus(text, cls = '') {
    state.voice.status = text;
    setText(el.voiceLive, text);
    if (el.voiceBadge) setText(el.voiceBadge, state.voice.listening ? '正在聆听' : state.voice.starting ? '启动中' : '未开始');
    if (el.voiceDot) {
      el.voiceDot.classList.toggle('is-on', !!state.voice.listening);
      el.voiceDot.classList.toggle('is-busy', !!state.voice.starting);
      el.voiceDot.classList.toggle('is-error', cls === 'error');
    }
    if (el.voiceToggle) {
      el.voiceToggle.textContent = state.voice.listening || state.voice.starting ? '停止聆听' : '开始聆听';
      el.voiceToggle.classList.toggle('is-on', !!state.voice.listening);
    }
    syncVoiceUI();
  }
  function syncVoiceUI() {
    // 文本变化后刷新最简状态；不覆盖聆听状态
    if (!state.open) return;
    if (!state.voice.listening && !state.voice.starting && !state.voice.status) setText(el.voiceLive, '未开始：点“开始聆听”，或直接到下方输入命令');
  }
  function appendCommandLog(entry) {
    state.voice.commandLog.unshift(entry);
    if (state.voice.commandLog.length > 30) state.voice.commandLog.length = 30;
    state.voice.lastCommand = entry;
    renderCommandLog();
  }
  function renderCommandLog() {
    if (!el.cmdLog) return;
    if (!state.voice.commandLog.length) {
      el.cmdLog.innerHTML = '<div class="a11y-empty">还没有命令记录。说“打开记事本”或在上方输入命令试试。</div>';
      return;
    }
    el.cmdLog.innerHTML = state.voice.commandLog.slice(0, 12).map((e) => {
      const cls = e.ok ? 'ok' : (e.kind === 'text' ? '' : 'error');
      const time = new Date(e.at).toLocaleTimeString('zh-CN', { hour12: false });
      return `<div class="a11y-log-row ${cls}"><span class="a11y-log-time">${escapeHtml(time)}</span><span class="a11y-log-text">${escapeHtml(e.heard)}</span><span class="a11y-log-result">${escapeHtml(e.label || '')}${e.note ? ' · ' + escapeHtml(e.note) : ''}</span></div>`;
    }).join('');
  }
  function startBrowserVoice(lang) {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) { setVoiceStatus('当前浏览器不支持 Web Speech 语音识别；请改用“本地 Windows 语音”或输入命令', 'error'); return; }
    if (state.voice.browserRec) { try { state.voice.browserRec.abort(); } catch {} state.voice.browserRec = null; }
    state.voice.userStopped = false;
    state.voice.starting = true;
    state.voice.forTab = state.tab;
    let rec;
    try { rec = new Ctor(); } catch (err) { state.voice.starting = false; setVoiceStatus('浏览器语音初始化失败：' + ((err && err.message) || '未知错误'), 'error'); return; }
    state.voice.browserRec = rec;
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => { state.voice.starting = false; state.voice.listening = true; state.voice.engine = 'browser'; setVoiceStatus(`正在听…（${lang === 'zh-CN' ? '中文' : 'English'} · 浏览器在线语音）`); };
    rec.onresult = (event) => {
      try {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const r = event.results[i];
          if (r && r.isFinal && r[0] && r[0].transcript) handleSpeech(r[0].transcript, 'browser');
        }
      } catch {}
    };
    rec.onerror = (event) => {
      const code = (event && event.error) || 'unknown';
      const map = { 'not-allowed': '麦克风权限被拒绝', 'service-not-allowed': '浏览器语音服务不可用', 'no-speech': '没有听到语音', 'audio-capture': '找不到麦克风', network: '浏览器语音需要联网（可改用本地 Windows 语音）' };
      state.voice.listening = false;
      state.voice.starting = false;
      setVoiceStatus(`浏览器语音：${map[code] || code}`, 'error');
    };
    rec.onend = () => {
      if (state.voice.browserRec === rec) state.voice.browserRec = null;
      state.voice.starting = false;
      if (state.voice.listening && state.voice.engine === 'browser' && !state.voice.userStopped) {
        // 浏览器连续识别在停顿后可能自动结束：不自动重启，避免权限 / 网络错误时死循环
        state.voice.listening = false;
        setVoiceStatus('浏览器语音已停止（可再次点“开始聆听”）');
      }
      state.voice.listening = false;
      syncVoiceUI();
    };
    try { rec.start(); } catch (err) { state.voice.starting = false; state.voice.listening = false; state.voice.browserRec = null; setVoiceStatus('浏览器语音启动失败：' + ((err && err.message) || '未知错误'), 'error'); }
  }
  function startVoice() {
    if (state.voice.listening || state.voice.starting) return;
    const engine = el.voiceEngine ? el.voiceEngine.value : 'local';
    const lang = el.voiceLang ? el.voiceLang.value : 'zh-CN';
    state.voice.engine = engine;
    state.voice.lang = lang;
    state.voice.forTab = state.tab;
    state.voice.userStopped = false;
    if (engine === 'local') {
      if (isDryRun()) { setVoiceStatus('测试模式（bridgeDry=1）：不启动真实语音；可在下方输入命令测试', 'error'); return; }
      if (!host.isBridgeConnected?.()) { setVoiceStatus('本地语音需要本地桥（npm start 会自动启动）；也可以切换到“浏览器语音”或直接用下方输入框', 'error'); return; }
      state.voice.starting = true;
      state.voice.listening = false;
      setVoiceStatus('正在启动本地 Windows 语音识别…');
      const sent = host.sendBridge?.({ type: 'voice', action: 'start', lang });
      if (!sent) { state.voice.starting = false; setVoiceStatus('本地桥未连接，无法启动本地语音', 'error'); return; }
      return;
    }
    state.voice.starting = true;
    setVoiceStatus('正在启动浏览器语音（在线）…');
    startBrowserVoice(lang);
  }
  function stopVoice(reason = '') {
    state.voice.userStopped = true;
    if (state.voice.engine === 'local') {
      if (state.voice.listening || state.voice.starting) host.sendBridge?.({ type: 'voice', action: 'stop' });
    } else if (state.voice.browserRec) {
      try { state.voice.browserRec.stop(); } catch {}
      try { state.voice.browserRec.abort(); } catch {}
      state.voice.browserRec = null;
    }
    state.voice.listening = false;
    state.voice.starting = false;
    setVoiceStatus(reason || '已停止聆听');
  }
  async function handleSpeech(text, source = 'voice') {
    const heard = String(text == null ? '' : text).trim();
    if (!heard) return;
    state.voice.lastHeard = heard;
    const tab = state.tab;
    const isCommandContext = source === 'test'
      ? true
      : (source === 'text'
        ? (state.voice.forTab === 'voice' || tab === 'voice')
        : (state.voice.forTab === 'voice' && tab === 'voice'));
    if (!isCommandContext) {
      // 口型页的语音辅助 / 其他页：只转文字
      appendText(heard);
      appendCommandLog({ at: Date.now(), source, heard, kind: 'text', label: '转文字', ok: true });
      setVoiceStatus(`已转写：${heard.length > 24 ? heard.slice(0, 24) + '…' : heard}`);
      return;
    }
    const commandMode = !!(el.commandMode && el.commandMode.checked);
    if (commandMode) {
      const cmd = parseVoiceCommand(heard);
      if (cmd.kind !== 'none') {
        // 本地 SAPI 对很短的口令置信度可能很低；低置信度不执行系统动作，避免误锁屏 / 误关闭窗口
        if (source === 'local' && state.voice.lastConfidence != null && state.voice.lastConfidence < 0.25) {
          appendCommandLog({ at: Date.now(), source, heard, kind: 'none', label: '置信度低，未执行', ok: false, note: Math.round(state.voice.lastConfidence * 100) + '%' });
          setVoiceStatus(`识别置信度较低（${Math.round(state.voice.lastConfidence * 100)}%），未执行「${cmd.label || heard}」；请再说一遍或用输入框`, 'error');
          return;
        }
        await executeCommand(cmd, heard, source);
        return;
      }
      if (!(el.nonCommand && el.nonCommand.checked)) {
        appendCommandLog({ at: Date.now(), source, heard, kind: 'none', label: '未匹配命令', ok: false });
        setVoiceStatus(`未匹配到命令：${heard}（可说“打开浏览器 / 搜索… / 输入…”）`);
        return;
      }
    }
    appendText(heard);
    appendCommandLog({ at: Date.now(), source, heard, kind: 'text', label: '转文字', ok: true });
    setVoiceStatus(`已转写：${heard.length > 24 ? heard.slice(0, 24) + '…' : heard}`);
  }
  async function executeCommand(cmd, heard, source) {
    if (cmd.kind === 'stop') {
      stopVoice('已停止语音聆听');
      appendCommandLog({ at: Date.now(), source, heard, kind: 'stop', label: '停止语音聆听', ok: true });
      return;
    }
    if (cmd.kind === 'action') {
      const ok = !!host.sendAction?.(cmd.action);
      appendCommandLog({ at: Date.now(), source, heard, kind: 'action', label: cmd.label || cmd.action, ok, note: ok ? '' : '本地桥未连接 / 发送失败' });
      setVoiceStatus(ok ? `已执行：${cmd.label || cmd.action}` : '命令发送失败：本地桥未连接', ok ? 'ok' : 'error');
      return;
    }
    if (cmd.kind === 'system') {
      const payload = { type: 'system', action: cmd.action, dryRun: isDryRun() };
      if (cmd.action === 'launch') payload.target = cmd.target;
      if (cmd.action === 'search') payload.query = cmd.query;
      if (cmd.action === 'type') payload.text = cmd.text;
      if (cmd.action === 'volume') payload.direction = cmd.direction;
      const ok = !!host.sendBridge?.(payload);
      appendCommandLog({ at: Date.now(), source, heard, kind: 'system', label: cmd.label || cmd.action, ok, note: ok ? (isDryRun() ? 'dry-run' : '') : '本地桥未连接 / 发送失败' });
      setVoiceStatus(ok ? `已发送：${cmd.label || cmd.action}${isDryRun() ? '（测试模式，不实际执行）' : ''}` : '命令发送失败：本地桥未连接', ok ? 'ok' : 'error');
    }
  }
  function onVoiceEvent(msg) {
    if (!msg || typeof msg !== 'object') return;
    const event = msg.event || '';
    if (event === 'ready') {
      state.voice.starting = false;
      state.voice.listening = true;
      state.voice.engine = 'local';
      state.voice.forTab = state.tab;
      setVoiceStatus(`正在听…（${msg.lang === 'en-US' ? 'English' : '中文'} · 本地 Windows 语音）`);
    } else if (event === 'result') {
      state.voice.starting = false;
      state.voice.listening = true;
      state.voice.lastConfidence = typeof msg.confidence === 'number' && Number.isFinite(msg.confidence) ? msg.confidence : null;
      void handleSpeech(msg.text, 'local');
    } else if (event === 'error') {
      state.voice.listening = false;
      state.voice.starting = false;
      setVoiceStatus(`本地语音错误：${msg.message || '未知错误'}（可改用浏览器语音或输入命令）`, 'error');
    } else if (event === 'stopped') {
      state.voice.listening = false;
      state.voice.starting = false;
      if (!state.voice.userStopped) setVoiceStatus(`本地语音已停止${msg.reason ? '：' + msg.reason : ''}`);
      else setVoiceStatus('已停止聆听');
    }
  }
  function onBridgeClosed() {
    if (state.voice.listening || state.voice.starting) {
      state.voice.listening = false;
      state.voice.starting = false;
      setVoiceStatus('本地桥已断开，语音聆听已停止', 'error');
    }
  }

  // ---------- 打开 / 关闭 / 切页 ----------
  function setTab(tab) {
    if (!['sign', 'lip', 'voice'].includes(tab)) tab = 'sign';
    if (state.tab !== tab) {
      if (state.sign.recording) state.sign.recording = null;
      if (state.lip.recording) state.lip.recording = null;
      if (tab !== 'sign') { state.sign.recog = false; resetCandidate('sign'); }
      if (tab !== 'lip') { state.lip.recog = false; resetCandidate('lip'); }
      if (state.voice.listening || state.voice.starting) stopVoice('切换功能，已停止聆听');
      state.tab = tab;
    }
    el.tabs.forEach((b) => { const on = b.dataset.a11yTab === tab; b.classList.toggle('is-active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
    el.panes.forEach((p) => p.classList.toggle('is-active', p.dataset.a11yPane === tab));
    if (tab === 'voice' && state.captureStartedByA11y && currentCapture().camera) {
      state.captureStartedByA11y = false;
      try { host.stopCapture?.(); } catch {}
    }
    renderRecogButtons();
    renderCaptureState();
    // 已在捕捉但当前模式缺手 / 脸：切到对应标签时自动补齐（fusion 保留另一种模态）
    if ((tab === 'sign' || tab === 'lip') && currentCapture().camera) {
      const need = tab === 'sign' ? 'hand' : 'face';
      if (!hasModality(currentCapture().mode, need)) void ensureTabCapture(tab);
    }
    if (tab === 'voice') syncVoiceUI();
  }
  function open(tab = 'sign') {
    if (state.open) { setTab(tab); return; }
    state.open = true;
    state.savedPreset = host.getPreset ? host.getPreset() : null;
    if (state.savedPreset && state.savedPreset !== 'off') {
      try { host.setPreset?.('off'); } catch {}
    }
    modal.classList.remove('hidden');
    document.body.classList.add('a11y-open');
    syncTextCount();
    renderVocab('sign');
    renderVocab('lip');
    renderCommandLog();
    renderRecogButtons();
    setTab(tab);
    renderCaptureState();
    state.timer = setInterval(() => { if (state.open) { renderCaptureState(); } }, 500);
    setTimeout(() => { try { el.card.focus({ preventScroll: true }); } catch {} }, 40);
  }
  function close() {
    if (!state.open) return;
    state.open = false;
    state.voice.userStopped = true;
    if (state.voice.listening || state.voice.starting) {
      if (state.voice.engine === 'local') host.sendBridge?.({ type: 'voice', action: 'stop' });
      if (state.voice.browserRec) { try { state.voice.browserRec.abort(); } catch {} state.voice.browserRec = null; }
    }
    state.voice.listening = false;
    state.voice.starting = false;
    state.sign.recog = false;
    state.lip.recog = false;
    state.sign.recording = null;
    state.lip.recording = null;
    clearInterval(state.timer);
    clearTimeout(state.translateTimer);
    try { speechSynthesis?.cancel?.(); } catch {}
    if (state.captureStartedByA11y) {
      state.captureStartedByA11y = false;
      try { host.stopCapture?.(); } catch {}
    }
    modal.classList.add('hidden');
    document.body.classList.remove('a11y-open');
    if (state.savedPreset && state.savedPreset !== 'off') {
      try { if (!host.getPreset || host.getPreset() === 'off') host.setPreset?.(state.savedPreset); } catch {}
    }
    state.savedPreset = null;
    renderRecogButtons();
    setStatus('已关闭无障碍沟通');
  }

  // ---------- 事件绑定 ----------
  document.getElementById('a11yBtn')?.addEventListener('click', () => open('sign'));
  document.getElementById('a11yConsoleBtn')?.addEventListener('click', () => open('sign'));
  el.close?.addEventListener('click', close);
  el.largeToggle?.addEventListener('click', () => {
    state.largeText = !state.largeText;
    try { localStorage.setItem('mocap.a11y.largeText', state.largeText ? '1' : '0'); } catch {}
    syncLargeText();
    setStatus(state.largeText ? '大字模式：已放大文字与按钮' : '已切回标准字号');
  });
  modal.addEventListener('mousedown', (event) => { if (event.target === modal) close(); });
  modal.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-a11y-add-text]');
    if (!chip) return;
    const word = chip.dataset.a11yAddText || '';
    if (!word) return;
    appendText(word);
    setStatus(`已追加：${word}`);
  });
  el.tabs.forEach((b) => b.addEventListener('click', () => setTab(b.dataset.a11yTab)));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }, true);

  // 手语
  el.signCam?.addEventListener('click', async () => {
    if (!(await ensureTabCapture('sign'))) return;
    renderCaptureState();
    setStatus('手势摄像头已就绪', 'ok');
  });
  el.signRecog?.addEventListener('click', () => { void toggleRecognition('sign'); });
  el.signRecord?.addEventListener('click', () => { void startRecording('sign'); });
  el.signWord?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void startRecording('sign'); } });
  el.signVocab?.addEventListener('click', handleVocabClick);
  el.signExport?.addEventListener('click', () => exportVocab('sign'));
  el.signImport?.addEventListener('click', () => el.signImportFile?.click());
  el.signBuiltinRecog?.addEventListener('change', () => {
    state.sign.builtin = !!el.signBuiltinRecog.checked;
    if (state.sign.recog && !state.sign.vocab.length && !state.sign.builtin) {
      state.sign.recog = false;
      resetCandidate('sign');
      renderRecogButtons();
    }
    renderCaptureState();
    setStatus(state.sign.builtin ? '已启用内置手势识别（自定义词优先）' : '已关闭内置手势识别：只用自定义词（点词卡仍可追加）');
  });
  // 口型
  el.lipCam?.addEventListener('click', async () => {
    if (!(await ensureTabCapture('lip'))) return;
    renderCaptureState();
    setStatus('面部摄像头已就绪', 'ok');
  });
  el.lipRecog?.addEventListener('click', () => { void toggleRecognition('lip'); });
  el.lipRecord?.addEventListener('click', () => { void startRecording('lip'); });
  el.lipWord?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void startRecording('lip'); } });
  el.lipVocab?.addEventListener('click', handleVocabClick);
  el.lipExport?.addEventListener('click', () => exportVocab('lip'));
  el.lipImport?.addEventListener('click', () => el.lipImportFile?.click());
  el.lipBuiltinRecog?.addEventListener('change', () => {
    state.lip.builtin = !!el.lipBuiltinRecog.checked;
    if (state.lip.recog && !state.lip.vocab.length && !state.lip.builtin) {
      state.lip.recog = false;
      resetCandidate('lip');
      renderRecogButtons();
    }
    renderCaptureState();
    setStatus(state.lip.builtin ? '已启用内置口型音节识别（自定义词优先）' : '已关闭内置口型音节识别：只用自定义口型词（点词卡仍可追加）');
  });
  el.lipSpeak?.addEventListener('click', () => {
    if (state.voice.listening || state.voice.starting) { stopVoice(); return; }
    state.voice.forTab = 'lip';
    if (el.voiceEngine) el.voiceEngine.value = 'local';
    state.voice.engine = 'local';
    state.voice.lang = 'zh-CN';
    if (el.voiceLang) el.voiceLang.value = 'zh-CN';
    startVoice();
    setStatus('语音辅助转写：说出的句子会加入右侧文字并翻译；口型词库用于不出声时', 'ok');
  });
  // 导入文件
  el.signImportFile?.addEventListener('change', () => { const f = el.signImportFile.files && el.signImportFile.files[0]; el.signImportFile.value = ''; void importVocab('sign', f); });
  el.lipImportFile?.addEventListener('change', () => { const f = el.lipImportFile.files && el.lipImportFile.files[0]; el.lipImportFile.value = ''; void importVocab('lip', f); });
  // 语音
  el.voiceToggle?.addEventListener('click', () => {
    if (state.voice.listening || state.voice.starting) stopVoice('已停止聆听');
    else startVoice();
  });
  el.cmdRun?.addEventListener('click', () => {
    const text = (el.cmdInput && el.cmdInput.value || '').trim();
    if (!text) { setStatus('请输入一条命令，例如：打开记事本'); return; }
    state.voice.forTab = 'voice';
    void handleSpeech(text, 'text');
    if (el.cmdInput) el.cmdInput.value = '';
  });
  el.cmdInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.cmdRun?.click(); } });
  el.voiceEngine?.addEventListener('change', () => {
    if (state.voice.listening || state.voice.starting) stopVoice('切换识别引擎，已停止聆听');
  });
  // 输出 / 翻译
  el.text?.addEventListener('input', () => {
    state.text = el.text.value;
    syncTextCount();
    scheduleTranslate();
  });
  el.dir?.addEventListener('change', () => { state.translation = ''; setText(el.translated, '—'); setText(el.transState, ''); void translateNow(); });
  el.auto?.addEventListener('change', () => { if (el.auto.checked) scheduleTranslate(); });
  el.online?.addEventListener('change', () => {
    setTransNote(el.online.checked
      ? '在线翻译开启：文本会发送到第三方翻译服务（MyMemory）；翻译结果仅供参考。'
      : '在线翻译已关闭：只使用内置短语库 / 词表，不上传文本。');
    if (el.auto && el.auto.checked) scheduleTranslate();
  });
  el.translate?.addEventListener('click', () => { void translateNow(); });
  el.speak?.addEventListener('click', speakNow);
  el.copy?.addEventListener('click', () => { void copyOutput(); });
  el.clear?.addEventListener('click', clearOutput);

  // 初始提示
  if (el.online && el.online.checked) el.online.checked = true;
  setTransNote(el.online && el.online.checked
    ? '在线翻译开启：文本会发送到第三方翻译服务（MyMemory）；关闭后只使用本地短语库。翻译结果仅供参考。'
    : '离线模式：只使用内置短语库 / 词表，不上传文本。');
  syncTextCount();
  syncLargeText();
  renderVocab('sign');
  renderVocab('lip');
  renderCommandLog();
  renderRecogButtons();

  return {
    open, close, setTab,
    isOpen: () => state.open,
    update, onVoiceEvent, onBridgeClosed,
    debug() {
      return {
        isOpen: () => state.open,
        state,
        open, close, setTab,
        tick: (now) => update(host.getHands?.() || [], host.getFaces?.() || [], now == null ? performance.now() : now),
        handleSpeech: (text, source = 'test') => handleSpeech(text, source),
        appendText,
        translateNow: (opts) => translateNow(opts || {}),
        parseVoiceCommand,
        offlineTranslate,
        classifyVector,
        extractSignFeatures,
        extractMouthFeatures,
        builtinSignWord,
        builtinLipSyllable,
        BUILTIN_SIGN_GESTURES,
        BUILTIN_LIP_SYLLABLES,
        BUILTIN_WORDS,
        setBuiltin: (tab, on) => {
          if (tab !== 'sign' && tab !== 'lip') return;
          state[tab].builtin = !!on;
          const box = tab === 'sign' ? el.signBuiltinRecog : el.lipBuiltinRecog;
          if (box) box.checked = !!on;
          renderCaptureState();
        },
        addWord: (tab, label, samples) => addWordSample(tab, label, samples),
        clearVocab: (tab) => { const v = vocabOf(tab); v.length = 0; saveVocabOf(tab); resetCandidate(tab); },
        lastCommand: () => state.voice.lastCommand,
        commandLog: () => state.voice.commandLog,
        voiceStatus: () => state.voice.status,
        setVoiceListeningForTest: (on) => { state.voice.listening = !!on; if (el.voiceBadge) setText(el.voiceBadge, on ? '正在聆听' : '未开始'); },
      };
    },
  };
}
