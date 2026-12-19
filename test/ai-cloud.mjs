// 云端大模型代理 + 无障碍云端口语 / 指令理解 / 手语识别回归。
// 用本机 mock OpenAI 兼容服务验证（不调用真实云端、不需要 API Key）：
//   1) /api/ai/* 代理：/models、/audio/transcriptions（WAV / 方言字段分支 / 鉴权 / 错误）、
//      /chat/completions（JSON 模式 + 不支持 response_format 的自动降级）、/vision（多图）、
//      地址校验 / 同源校验 / 无 CORS；
//   2) 浏览器：填写接口 → 测试连接 → 云端指令理解（自然语言 → 白名单动作，dry-run）→
//      云端手语识别（假摄像头 6 帧 → mock 视觉模型 → 写入文字）；错误配置回退。
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.MOS_BASE || 'http://127.0.0.1:4173';
const Y4M = path.resolve('test/assets/fusion.y4m');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 用 Windows SAPI 中文 TTS 生成一段“打开微信”WAV，并补 1.5 秒静音（给 VAD 断句用），
// 通过 Chrome 的 fake audio capture 喂给页面，验证云端语音识别 → 命令的完整链路。
function makeFakeAudioWav() {
  try {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mos-cloud-asr-'));
    const script = path.join(tmp, 'gen.ps1');
    const wav = path.join(tmp, 'speech.wav');
    const phraseB64 = Buffer.from('打开微信', 'utf8').toString('base64');
    fs.writeFileSync(script, [
      'param([string]$OutPath, [string]$TextB64)',
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -AssemblyName System.Speech',
      '$text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TextB64))',
      '$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      "$name = ''",
      "foreach ($v in $synth.GetInstalledVoices()) { if ($v.VoiceInfo.Culture.Name -eq 'zh-CN') { $name = $v.VoiceInfo.Name; break } }",
      "if (-not $name) { throw 'No zh-CN TTS voice installed' }",
      '$synth.SelectVoice($name)',
      '$synth.SetOutputToWaveFile($OutPath)',
      '$synth.Speak($text)',
      '$synth.SetOutputToNull()',
      '$synth.Dispose()',
    ].join('\r\n'), 'ascii');
    const r = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-OutPath', wav, '-TextB64', phraseB64], { encoding: 'utf8', timeout: 20000 });
    if (r.status !== 0 || !fs.existsSync(wav)) return '';
    // 在 data 块末尾补 1.5 秒静音（16-bit PCM），并更新 RIFF / data 长度。
    const b = fs.readFileSync(wav);
    if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return '';
    let off = 12;
    let fmt = null;
    let dataOff = -1;
    let dataLen = 0;
    while (off + 8 <= b.length) {
      const id = b.toString('ascii', off, off + 4);
      const len = b.readUInt32LE(off + 4);
      if (id === 'fmt ') {
        fmt = { format: b.readUInt16LE(off + 8), channels: b.readUInt16LE(off + 10), rate: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
      } else if (id === 'data') {
        dataOff = off + 8;
        dataLen = len;
        break;
      }
      off += 8 + len + (len % 2);
    }
    if (!fmt || fmt.format !== 1 || fmt.bits !== 16 || dataOff < 0) return '';
    const silence = Buffer.alloc(Math.round(fmt.rate * 1.5) * fmt.channels * 2);
    const head = Buffer.from(b.subarray(0, dataOff + dataLen));
    head.writeUInt32LE(36 + dataLen + silence.length, 4);
    head.writeUInt32LE(dataLen + silence.length, dataOff - 4);
    const out = Buffer.concat([head, silence]);
    fs.writeFileSync(wav, out);
    return wav;
  } catch {
    return '';
  }
}
const fakeAudioWav = makeFakeAudioWav();

// ---------- mock OpenAI 兼容上游 ----------
const records = [];
const mock = http.createServer(async (req, res) => {
  let raw = Buffer.alloc(0);
  for await (const c of req) raw = Buffer.concat([raw, c]);
  const url = req.url || '';
  const rec = { url, auth: req.headers.authorization || '', raw: raw.toString('latin1'), json: null };
  records.push(rec);
  const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (url === '/v1/models') {
    if (!rec.auth || rec.auth === 'Bearer bad-key') return send(401, { error: { message: 'invalid api key' } });
    return send(200, { data: [{ id: 'mock-asr' }, { id: 'mock-chat' }, { id: 'mock-vision' }] });
  }
  if (url === '/v1/audio/transcriptions') {
    const field = (name) => {
      const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp(`name="${esc}"\\r\\n\\r\\n([^\\r\\n]*)`).exec(rec.raw);
      return m ? m[1] : null;
    };
    const model = field('model') || '';
    rec.asr = {
      model,
      filename: (/filename="([^"]+)"/.exec(rec.raw) || [])[1] || '',
      language: field('language'),
      languages: field('languages[]'),
      responseFormat: field('response_format'),
      hasFile: /name="file"/.test(rec.raw),
      size: raw.length,
    };
    if (model === 'mock-401') return send(401, { error: { message: 'invalid api key (mock)' } });
    if (model === 'mock-500') return send(500, { error: { message: 'upstream down' } });
    return send(200, { text: '打开微信' });
  }
  if (url === '/v1/chat/completions') {
    let body;
    try { body = JSON.parse(raw.toString('utf8')); } catch { return send(400, { error: { message: 'bad json' } }); }
    rec.json = body;
    const model = String(body.model || '');
    if (model === 'mock-json-fallback' && body.response_format) {
      rec.fallback = true;
      return send(400, { error: { message: 'response_format is not supported by this model' } });
    }
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const user = messages[messages.length - 1] || {};
    if (Array.isArray(user.content)) {
      const imgs = user.content.filter((p) => p && p.type === 'image_url').length;
      rec.vision = { images: imgs, model, hasText: user.content.some((p) => p && p.type === 'text' && p.text) };
      return send(200, { choices: [{ message: { content: '{"mode":"sign","glosses":["你好"],"text":"你好","confidence":0.82}' }, finish_reason: 'stop' }] });
    }
    const text = String(user.content || '');
    const system = String((messages[0] && messages[0].content) || '');
    rec.planner = { model, text, isPlanner: /语音指令规划器/.test(system), responseFormat: body.response_format || null };
    if (/语音指令规划器/.test(system)) {
      if (text.includes('天气')) return send(200, { choices: [{ message: { content: '{"kind":"text","text":"今天天气怎么样"}' } }] });
      if (text.includes('那个东西')) return send(200, { choices: [{ message: { content: '{"kind":"none","ask":"要打开哪个应用？"}' } }] });
      if (text.includes('微信')) return send(200, { choices: [{ message: { content: '{"kind":"launchApp","app":"微信"}' } }] });
      if (text.includes('关闭当前窗口')) return send(200, { choices: [{ message: { content: '{"kind":"key","action":"closeWindow"}' } }] });
      return send(200, { choices: [{ message: { content: '{"kind":"launchApp","app":"微信"}' } }] });
    }
    return send(200, { choices: [{ message: { content: '{"kind":"text","text":"测试"}' } }] });
  }
  return send(404, { error: { message: 'not found ' + url } });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const mockPort = mock.address().port;
const mockBase = `http://127.0.0.1:${mockPort}/v1`;
const cfg = { baseUrl: mockBase, apiKey: 'sk-mock-e2e', asrModel: 'mock-asr', chatModel: 'mock-chat', visionModel: 'mock-vision' };
console.log('mock upstream on', mockBase);

async function post(p, body, headers = {}) {
  const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body || {}) });
  return { status: r.status, data: await r.json(), headers: r.headers };
}

const failures = [];
const check = (cond, msg) => { if (!cond) { failures.push(msg); console.error('FAIL: ' + msg); } };

try {
  /* ================= 1) 代理接口（Node → 本机 server → mock 上游） ================= */
  const st = await (await fetch(BASE + '/api/ai/status')).json();
  check(st.ok === true && st.loopbackOnly === true, 'status should report loopback-only');
  check(st.env && typeof st.env.hasApiKey === 'boolean', 'status should expose env presence, not the key');

  let r = await post('/api/ai/models', { config: cfg });
  check(r.data.ok === true && r.data.models.includes('mock-chat'), `/models: ${JSON.stringify(r.data)}`);

  r = await post('/api/ai/asr', { config: { ...cfg, asrModel: 'mock-gpt-transcribe' }, audio: { base64: Buffer.from('RIFF....WAVEfmt ').toString('base64'), mime: 'audio/wav', filename: 'speech.wav' }, language: 'zh-CN' });
  check(r.data.ok === true && r.data.text === '打开微信', `ASR gpt: ${JSON.stringify(r.data)}`);
  let asr = records.filter((x) => x.asr && x.asr.model === 'mock-gpt-transcribe').pop();
  check(asr && asr.asr.hasFile && asr.asr.filename === 'speech.wav', 'ASR should upload file with filename');
  check(asr && asr.asr.languages === 'zh' && asr.asr.language == null, `gpt-transcribe should use languages[]: ${JSON.stringify(asr && asr.asr)}`);
  check(asr && asr.auth === 'Bearer sk-mock-e2e', 'ASR should forward Authorization');

  r = await post('/api/ai/asr', { config: { ...cfg, asrModel: 'FunAudioLLM/SenseVoiceSmall' }, audio: { base64: Buffer.from('RIFF....WAVEfmt ').toString('base64'), mime: 'audio/wav', filename: 'speech.wav' }, language: 'zh-CN' });
  check(r.data.ok === true, `ASR silicon: ${JSON.stringify(r.data)}`);
  asr = records.filter((x) => x.asr && x.asr.model === 'FunAudioLLM/SenseVoiceSmall').pop();
  check(asr && asr.asr.language == null && asr.asr.responseFormat == null && asr.asr.languages == null, `SenseVoice should send only file+model: ${JSON.stringify(asr && asr.asr)}`);

  r = await post('/api/ai/asr', { config: { ...cfg, asrModel: 'mock-401' }, audio: { base64: 'AAAA', mime: 'audio/wav', filename: 'a.wav' } });
  check(r.data.ok === false && /401/.test(r.data.error), `ASR 401 should surface error: ${JSON.stringify(r.data)}`);
  r = await post('/api/ai/asr', { config: { ...cfg, asrModel: 'mock-500' }, audio: { base64: 'AAAA', mime: 'audio/wav', filename: 'a.wav' } });
  check(r.data.ok === false && /500/.test(r.data.error), `ASR 500 should surface error: ${JSON.stringify(r.data)}`);

  r = await post('/api/ai/chat', { config: cfg, messages: [{ role: 'system', content: '你是 MOS 无障碍助手的语音指令规划器。' }, { role: 'user', content: '帮我把微信打开' }], json: true, maxTokens: 200 });
  check(r.data.ok === true && r.data.content.includes('launchApp'), `chat planner: ${JSON.stringify(r.data)}`);
  let chatRec = records.filter((x) => x.json && x.json.model === 'mock-chat' && x.planner && x.planner.isPlanner).pop();
  check(chatRec && chatRec.json.response_format && chatRec.json.response_format.type === 'json_object', 'planner should request json_object');
  check(chatRec && chatRec.json.temperature === 0, 'planner temperature should be 0');

  const before = records.filter((x) => x.json && x.json.model === 'mock-json-fallback').length;
  r = await post('/api/ai/chat', { config: { ...cfg, chatModel: 'mock-json-fallback' }, messages: [{ role: 'user', content: 'hi' }], json: true });
  const fbRecs = records.filter((x) => x.json && x.json.model === 'mock-json-fallback');
  check(r.data.ok === true && fbRecs.length - before === 2 && fbRecs.some((x) => x.fallback) && !fbRecs[fbRecs.length - 1].json.response_format, `chat should retry without response_format: ${JSON.stringify(r.data)}`);

  r = await post('/api/ai/vision', { config: cfg, system: '你是手语识别助手', prompt: '画面来自摄像头连续 6 帧', images: ['data:image/jpeg;base64,AAAA', 'data:image/png;base64,BBBB'], maxTokens: 180 });
  check(r.data.ok === true && r.data.content.includes('你好'), `vision: ${JSON.stringify(r.data)}`);
  const visRec = records.filter((x) => x.vision).pop();
  check(visRec && visRec.vision.images === 2 && visRec.vision.model === 'mock-vision' && visRec.vision.hasText, `vision should send 2 image parts to vision model: ${JSON.stringify(visRec && visRec.vision)}`);

  // 校验 / 安全
  r = await post('/api/ai/asr', { config: { ...cfg, baseUrl: 'http://example.com/v1' }, audio: { base64: 'AAAA', mime: 'audio/wav' } });
  check(r.data.ok === false && /https/.test(r.data.error), `external http should be rejected: ${JSON.stringify(r.data)}`);
  r = await post('/api/ai/asr', { config: { baseUrl: '', apiKey: '' }, audio: { base64: 'AAAA', mime: 'audio/wav' } });
  check(r.data.ok === false && /API 地址/.test(r.data.error), `missing baseUrl should fail clearly: ${JSON.stringify(r.data)}`);
  r = await post('/api/ai/chat', { config: cfg, messages: [{ role: 'user', content: 'x' }] }, { 'Sec-Fetch-Site': 'cross-site' });
  check(r.status === 403 && r.data.ok === false, `cross-site request must be rejected: ${r.status} ${JSON.stringify(r.data)}`);
  r = await post('/api/ai/chat', { config: cfg, messages: [] });
  check(r.data.ok === false, 'empty messages should be rejected');
  const rawAi = await fetch(BASE + '/api/ai/status');
  check(!rawAi.headers.get('access-control-allow-origin'), 'AI API must not return CORS headers');

  console.log('proxy checks done; failures=', failures.length);

  /* ================= 2) 浏览器端：配置 / 云端指令 / 云端手语 ================= */
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`, ...(fakeAudioWav ? [`--use-file-for-fake-audio-capture=${fakeAudioWav}`] : [])],
    defaultViewport: { width: 1600, height: 1000 },
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text().slice(0, 200)); });
  await page.goto(BASE + '/?autostart=1&bridge=1&bridgeDry=1&preset=mouse', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.__ready === true');
  await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 15000 });
  await sleep(300);
  await page.evaluate(() => document.getElementById('a11yBtn').click());
  await page.waitForFunction('window.__demo.accessibility && window.__demo.accessibility.isOpen() === true', { timeout: 5000 });
  await sleep(300);
  await page.evaluate(() => document.querySelector('[data-a11y-tab="voice"]').click());
  await sleep(250);

  // 填接口（含预设选择）并保存 / 测试连接
  const preset = await page.evaluate(() => {
    const sel = document.getElementById('a11yCloudPreset');
    sel.value = 'siliconflow';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return { base: document.getElementById('a11yCloudBase').value, asr: document.getElementById('a11yCloudAsrModel').value };
  });
  check(preset.base === 'https://api.siliconflow.cn/v1' && preset.asr === 'FunAudioLLM/SenseVoiceSmall', `cloud preset should fill fields: ${JSON.stringify(preset)}`);

  await page.evaluate((c) => {
    const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('a11yCloudBase', c.baseUrl);
    set('a11yCloudKey', c.apiKey);
    set('a11yCloudAsrModel', c.asrModel);
    set('a11yCloudChatModel', c.chatModel);
    set('a11yCloudVisionModel', c.visionModel);
    document.getElementById('a11yCloudSave').click();
    document.getElementById('a11yCloudTest').click();
  }, cfg);
  await page.waitForFunction(() => /连接成功|连接失败/.test(document.getElementById('a11yCloudTestResult').textContent), { timeout: 15000 });
  const cloudUi = await page.evaluate(() => ({
    result: document.getElementById('a11yCloudTestResult').textContent,
    badge: document.getElementById('a11yCloudBadge').textContent,
    saved: JSON.parse(localStorage.getItem('mocap.a11y.cloudAI.v1') || '{}'),
    engineOptions: Array.from(document.querySelectorAll('#a11yVoiceEngine option')).map((o) => o.value),
    engine: document.getElementById('a11yVoiceEngine').value,
    cloudCmd: document.getElementById('a11yCloudCommand')?.checked,
  }));
  check(/连接成功/.test(cloudUi.result), `test connection should succeed: ${cloudUi.result}`);
  check(cloudUi.badge === '已配置', `cloud badge should be 已配置: ${cloudUi.badge}`);
  check(cloudUi.saved.baseUrl === cfg.baseUrl && cloudUi.saved.apiKey === cfg.apiKey, 'config should be saved locally');
  check(cloudUi.engineOptions.includes('cloud'), 'engine select should offer cloud');
  check(cloudUi.engine === 'cloud', `saving cloud config should switch engine to cloud: ${cloudUi.engine}`);
  check(cloudUi.cloudCmd === true, 'cloud command fallback should default on');

  // 云端自然语言指令：本地规则匹配不到 → mock 规划器 → 白名单动作（dry-run）
  async function runCmd(text) {
    await page.evaluate((t) => {
      document.getElementById('a11yCmdInput').value = t;
      document.getElementById('a11yCmdRun').click();
    }, text);
    await page.waitForFunction((t) => { const c = window.__demo.accessibility.lastCommand(); return c && c.heard === t; }, { timeout: 15000 }, text);
    await sleep(300);
    return page.evaluate(() => { const c = window.__demo.accessibility.lastCommand(); return c ? { heard: c.heard, kind: c.kind, label: c.label, ok: c.ok, note: c.note } : null; });
  }
  let cmd = await runCmd('我有点冷，帮我把那个聊天软件打开');
  check(cmd && cmd.kind === 'system' && cmd.label === '打开 微信' && cmd.ok === true, `cloud planner should resolve launchApp: ${JSON.stringify(cmd)}`);
  check(cmd && /云端理解/.test(cmd.note || '') && /dry-run/.test(cmd.note || ''), `cloud planner note should show cloud + dry-run: ${JSON.stringify(cmd)}`);
  const plannerRec = records.filter((x) => x.planner && x.planner.isPlanner && x.planner.text.includes('聊天软件')).pop();
  check(plannerRec && plannerRec.json.messages[0].content.includes('不可信数据'), 'planner should mark transcript as untrusted data');

  cmd = await runCmd('今天天气怎么样');
  const textAfter = await page.evaluate(() => document.getElementById('a11yText').value);
  check(cmd && cmd.label === '云端判定为转写' && textAfter.includes('今天天气怎么样'), `cloud planner text fallback: ${JSON.stringify(cmd)} text=${textAfter}`);

  cmd = await runCmd('那个东西');
  check(cmd && cmd.label === '云端需要澄清' && cmd.ok === false && /要打开哪个应用/.test(cmd.note || ''), `cloud planner clarification: ${JSON.stringify(cmd)}`);

  // 云端手语识别：假摄像头 6 帧 → mock 视觉模型 → 写入文字
  await page.evaluate(() => document.querySelector('[data-a11y-tab="sign"]').click());
  await sleep(250);
  await page.evaluate(() => document.getElementById('a11ySignCloudBtn').click());
  await page.waitForFunction(() => /已识别|失败|请先填写|不确定/.test(document.getElementById('a11ySignCloudState').textContent) || document.getElementById('a11yText').value.includes('你好'), { timeout: 60000 });
  await sleep(500);
  const signRes = await page.evaluate(() => ({
    text: document.getElementById('a11yText').value,
    state: document.getElementById('a11ySignCloudState').textContent,
    last: window.__demo.accessibility.lastCommand(),
    log: window.__demo.accessibility.commandLog().slice(0, 3),
  }));
  check(signRes.text.includes('你好'), `cloud sign should append 你好: ${JSON.stringify(signRes)}`);
  check(/已识别/.test(signRes.state), `cloud sign state should show recognized: ${signRes.state}`);
  const signLog = signRes.log.find((e) => e.source === 'cloud-sign');
  check(signLog && signLog.ok === true && /6 帧/.test(signLog.note || ''), `cloud sign log should note 6 frames: ${JSON.stringify(signRes.log)}`);
  const visionRec = records.filter((x) => x.vision).pop();
  check(visionRec && visionRec.vision.images === 6, `cloud sign should send 6 frames: ${JSON.stringify(visionRec && visionRec.vision)}`);

  // 云端口语 → 命令：用假音频“打开微信”驱动真实录音 / VAD / WAV / 代理 / mock ASR → 白名单动作（dry-run）
  if (fakeAudioWav) {
    await page.evaluate(() => {
      document.querySelector('[data-a11y-tab="voice"]').click();
      const sel = document.getElementById('a11yVoiceEngine');
      sel.value = 'cloud';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await sleep(300);
    const beforeAsr = records.filter((x) => x.asr).length;
    await page.evaluate(() => document.getElementById('a11yVoiceToggle').click());
    await page.waitForFunction(() => {
      const c = window.__demo.accessibility.commandLog().find((e) => e.source === 'cloud');
      return !!c;
    }, { timeout: 30000 }).catch(() => {});
    await sleep(400);
    const asrRes = await page.evaluate(() => ({
      listening: window.__demo.accessibility.state.voice.listening,
      last: window.__demo.accessibility.lastCommand(),
      cloudLog: window.__demo.accessibility.commandLog().filter((e) => e.source === 'cloud').slice(0, 3),
      status: document.getElementById('a11yVoiceLive').textContent,
    }));
    await page.evaluate(() => { const b = document.getElementById('a11yVoiceToggle'); if (b.textContent.includes('停止')) b.click(); });
    await sleep(500);
    check(records.filter((x) => x.asr).length > beforeAsr, 'cloud ASR should upload recorded WAV to proxy');
    const asrRec = records.filter((x) => x.asr).pop();
    check(asrRec && /RIFF/.test(Buffer.from(asrRec.raw, 'latin1').toString('latin1')), 'cloud ASR should upload a RIFF/WAV recording');
    check(asrRes.cloudLog.length > 0 && asrRes.cloudLog[0].kind === 'system' && asrRes.cloudLog[0].label === '打开 微信' && asrRes.cloudLog[0].ok === true, `cloud ASR → command: ${JSON.stringify(asrRes)}`);
    console.log('cloud ASR e2e:', JSON.stringify({ status: asrRes.status, last: asrRes.last, uploaded: asrRec && asrRec.asr && asrRec.asr.filename }));
  } else {
    console.log('cloud ASR e2e skipped: no zh-CN TTS voice / fake audio WAV');
  }

  // 清除配置：徽标回到未配置，云端手语按钮给出明确提示（不发送请求）
  await page.evaluate(() => {
    document.querySelector('[data-a11y-tab="voice"]').click();
    document.getElementById('a11yCloudClear').click();
  });
  await sleep(300);
  const cleared = await page.evaluate(() => ({
    badge: document.getElementById('a11yCloudBadge').textContent,
    saved: localStorage.getItem('mocap.a11y.cloudAI.v1'),
  }));
  check(cleared.badge === '未配置' && cleared.saved == null, `clear should reset config: ${JSON.stringify(cleared)}`);
  await page.evaluate(() => document.querySelector('[data-a11y-tab="sign"]').click());
  await sleep(200);
  await page.evaluate(() => document.getElementById('a11ySignCloudBtn').click());
  await sleep(500);
  const noCfg = await page.evaluate(() => document.getElementById('a11ySignCloudState').textContent);
  check(/请先填写/.test(noCfg), `cloud sign without config should ask to configure: ${noCfg}`);

  check(errors.length === 0, `page errors: ${JSON.stringify(errors.slice(0, 5))}`);
  await page.screenshot({ path: 'test/shots/99-a11y-cloud.png' });
  await browser.close();
  console.log(JSON.stringify({
    ok: failures.length === 0,
    proxy: { asrRequests: records.filter((x) => x.asr).length, plannerRequests: records.filter((x) => x.planner && x.planner.isPlanner).length, visionRequests: records.filter((x) => x.vision).length },
    browser: { cloudBadge: cloudUi.badge, test: cloudUi.result, cmd, sign: signRes.state, signText: signRes.text.slice(0, 40), cleared: cleared.badge, errors: errors.slice(0, 3) },
    failures,
  }, null, 1));
} finally {
  mock.close();
  if (fakeAudioWav) { try { fs.rmSync(path.dirname(fakeAudioWav), { recursive: true, force: true }); } catch {} }
}
if (failures.length) process.exit(1);
