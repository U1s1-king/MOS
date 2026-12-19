// 云端大模型代理（OpenAI 兼容接口）：语音识别 / 文本对话 / 视觉识图。
// 只给本地 server.mjs 用；浏览器把用户在无障碍面板里填写（或服务端环境变量提供）的
// Base URL / API Key / 模型名发过来，这里转发到对应云端接口，不落盘、不写日志、不暴露 Key。
// 仅允许回环地址 + 同源页面访问；响应不带 CORS 头。
import { normalizeRemoteAddress } from './net-util.js';

const MAX_AUDIO_BYTES = 12 * 1024 * 1024;
const MAX_CHAT_BYTES = 6 * 1024 * 1024;
const MAX_MESSAGES = 24;
const MAX_MESSAGE_CHARS = 60000;
const MAX_IMAGES = 6;
const MAX_IMAGE_CHARS = 6 * 1024 * 1024;
const TIMEOUT_ASR_MS = 60000;
const TIMEOUT_CHAT_MS = 45000;
const TIMEOUT_MODELS_MS = 15000;

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  try {
    res.writeHead(status, headers);
    res.end(res.req && res.req.method === 'HEAD' ? undefined : body);
  } catch {}
}

function isLoopback(req) {
  const addr = normalizeRemoteAddress(req.socket && req.socket.remoteAddress);
  return addr === '127.0.0.1' || addr === '::1' || addr === 'localhost';
}

function isLocalHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost')
    || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h);
}

function cleanBaseUrl(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  s = s.replace(/\/+$/, '');
  s = s.replace(/\/(?:chat\/completions|audio\/transcriptions|models)$/i, '').replace(/\/+$/, '');
  let u;
  try { u = new URL(s); } catch { throw new Error('API 地址格式不正确（应类似 https://api.openai.com/v1）'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('API 地址只支持 https（本机 / 局域网可用 http）');
  if (u.username || u.password) throw new Error('API 地址里不要包含用户名或密码');
  if (u.protocol === 'http:' && !isLocalHost(u.hostname)) throw new Error('云端 API 地址必须使用 https（本机 / 局域网地址可用 http）');
  const path = u.pathname.replace(/\/+$/, '');
  return `${u.origin}${path}`;
}

function cleanModel(raw, fallback) {
  const s = String(raw == null ? '' : raw).trim();
  const v = s || String(fallback || '').trim();
  if (!v) return '';
  return v.slice(0, 120);
}

function authHeaders(apiKey, extra = {}) {
  const h = { Accept: 'application/json', ...extra };
  if (apiKey) h.Authorization = `Bearer ${apiKey}`;
  return h;
}

function trimErrText(text) {
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, 400);
}

function upstreamError(status, bodyText) {
  let msg = '';
  try {
    const data = JSON.parse(bodyText);
    msg = (data && data.error && (data.error.message || (typeof data.error === 'string' ? data.error : ''))) || data.message || data.msg || '';
  } catch {}
  if (!msg) msg = trimErrText(bodyText);
  if (!msg) msg = `HTTP ${status}`;
  return msg.slice(0, 300);
}

async function readJsonBody(req, maxBytes) {
  let raw = '';
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new Error('too_large');
    raw += chunk;
  }
  if (!raw) return {};
  return JSON.parse(raw);
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  if (timer.unref) timer.unref();
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function networkError(err) {
  if (err && err.name === 'AbortError') return '云端接口超时（请检查网络 / 代理，或换更快的模型）';
  const msg = String((err && err.message) || err || '');
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(msg)) return '无法解析云端 API 域名（请检查 Base URL / 网络）';
  if (/ECONNREFUSED/i.test(msg)) return '无法连接云端 API（连接被拒绝；本机服务请确认已启动）';
  if (/certificate|SSL|TLS/i.test(msg)) return 'HTTPS 证书校验失败（请检查网络代理 / 证书）';
  return `云端请求失败：${msg.slice(0, 200)}`;
}

function extractContent(data) {
  const msg = data && data.choices && data.choices[0] && data.choices[0].message;
  if (!msg) return '';
  if (typeof msg.content === 'string') return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content.map((part) => (part && (part.text || part.content || '')) || '').join('');
  }
  return '';
}

function extractText(data) {
  if (!data || typeof data !== 'object') return '';
  if (typeof data.text === 'string') return data.text;
  if (typeof data.result === 'string') return data.result;
  if (typeof data.transcript === 'string') return data.transcript;
  if (Array.isArray(data.segments)) {
    return data.segments.map((s) => (s && (s.text || s.segment || '')) || '').join('');
  }
  return extractContent(data);
}

function dataUrlInfo(url) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(url || ''));
  if (!m) return null;
  return { mime: m[1].toLowerCase(), base64: m[2] };
}

export function createAiProxy({ env = process.env } = {}) {
  // 允许测试注入 env；默认用进程环境
  const envRef = { base: String(env.MOS_AI_BASE_URL || env.OPENAI_BASE_URL || '').trim(), key: String(env.MOS_AI_API_KEY || env.OPENAI_API_KEY || '').trim(), models: {
    asrModel: String(env.MOS_AI_ASR_MODEL || 'gpt-transcribe').trim(),
    chatModel: String(env.MOS_AI_CHAT_MODEL || 'gpt-4o-mini').trim(),
    visionModel: String(env.MOS_AI_VISION_MODEL || env.MOS_AI_CHAT_MODEL || 'gpt-4o-mini').trim(),
  } };

  function cfgFor(input, need) {
    const cfg = input && typeof input === 'object' ? input : {};
    const baseUrl = cleanBaseUrl(cfg.baseUrl) || cleanBaseUrl(envRef.base);
    const apiKey = String(cfg.apiKey == null ? '' : cfg.apiKey).trim().slice(0, 4096) || envRef.key;
    const fb = envRef.models;
    const models = {
      asrModel: cleanModel(cfg.asrModel, fb.asrModel),
      chatModel: cleanModel(cfg.chatModel, fb.chatModel),
      visionModel: cleanModel(cfg.visionModel, fb.visionModel || cfg.chatModel || fb.chatModel),
    };
    if (!baseUrl) throw new Error('还没有填写云端 API 地址（Base URL）');
    const needModel = need === 'asr' ? models.asrModel : need === 'vision' ? models.visionModel : need === 'chat' ? models.chatModel : '';
    if (need && needModel === '') throw new Error(need === 'asr' ? '还没有填写语音识别模型名' : need === 'vision' ? '还没有填写视觉模型名' : '还没有填写对话模型名');
    return { baseUrl, apiKey, ...models };
  }

  function status() {
    return {
      ok: true,
      loopbackOnly: true,
      env: {
        baseUrl: envRef.base ? cleanBaseUrl(envRef.base) : '',
        hasApiKey: !!envRef.key,
        asrModel: envRef.models.asrModel,
        chatModel: envRef.models.chatModel,
        visionModel: envRef.models.visionModel,
      },
    };
  }

  async function handleAsr(req, res) {
    let body;
    try { body = await readJsonBody(req, Math.ceil(MAX_AUDIO_BYTES * 4 / 3) + 65536); } catch (err) {
      sendJson(res, err.message === 'too_large' ? 413 : 400, { ok: false, error: err.message === 'too_large' ? '录音太长（上限约 12MB）' : '请求格式错误' });
      return;
    }
    let cfg;
    try { cfg = cfgFor(body.config, 'asr'); } catch (err) { sendJson(res, 200, { ok: false, error: err.message }); return; }
    const b64 = String((body.audio && body.audio.base64) || '').trim();
    if (!b64) { sendJson(res, 200, { ok: false, error: '没有音频数据' }); return; }
    let bytes;
    try { bytes = Buffer.from(b64, 'base64'); } catch { sendJson(res, 200, { ok: false, error: '音频数据无法解码' }); return; }
    if (!bytes.length) { sendJson(res, 200, { ok: false, error: '音频为空' }); return; }
    if (bytes.length > MAX_AUDIO_BYTES) { sendJson(res, 200, { ok: false, error: '录音太长（上限约 12MB）' }); return; }
    const mime = String((body.audio && body.audio.mime) || 'audio/webm').slice(0, 80);
    const filename = String((body.audio && body.audio.filename) || 'audio.webm').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40) || 'audio.webm';
    const lang = String(body.language || '').trim().slice(0, 12);
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: mime }), filename);
    form.append('model', cfg.asrModel);
    const langCode = lang === 'zh-CN' ? 'zh' : lang === 'en-US' ? 'en' : lang;
    const baseLower = cfg.baseUrl.toLowerCase();
    const modelLower = cfg.asrModel.toLowerCase();
    // SiliconFlow / SenseVoice 的转写接口只要求 file + model；其余 OpenAI 兼容接口按模型选择字段：
    // gpt-transcribe 用 languages[]；whisper / Groq 用 language。
    const siliconLike = baseLower.includes('siliconflow') || modelLower.includes('sensevoice') || modelLower.includes('telespeech');
    if (!siliconLike) {
      form.append('response_format', 'json');
      if (langCode) {
        if (/gpt.*transcribe/i.test(cfg.asrModel)) form.append('languages[]', langCode);
        else form.append('language', langCode);
      }
    }
    let resp;
    try {
      resp = await fetchWithTimeout(`${cfg.baseUrl}/audio/transcriptions`, { method: 'POST', headers: authHeaders(cfg.apiKey), body: form }, TIMEOUT_ASR_MS);
    } catch (err) { sendJson(res, 200, { ok: false, error: `语音识别请求失败：${networkError(err)}` }); return; }
    const textBody = await resp.text();
    if (!resp.ok) {
      console.warn(`[ai] ASR upstream ${resp.status}`);
      sendJson(res, 200, { ok: false, error: `云端语音识别返回 ${resp.status}：${upstreamError(resp.status, textBody)}`, upstreamStatus: resp.status });
      return;
    }
    let data;
    try { data = JSON.parse(textBody); } catch { sendJson(res, 200, { ok: false, error: '云端语音识别返回了非 JSON 内容' }); return; }
    const text = String(extractText(data) || '').trim();
    if (!text) { sendJson(res, 200, { ok: false, error: '云端没有识别出文字（可能是静音或模型不支持该语言）' }); return; }
    sendJson(res, 200, { ok: true, text, model: cfg.asrModel });
  }

  async function chatCompletion(cfg, messages, { json = false, maxTokens = 512, temperature = 0, timeoutMs = TIMEOUT_CHAT_MS } = {}) {
    const payload = {
      model: cfg.model,
      messages,
      temperature,
      max_tokens: Math.max(16, Math.min(Number(maxTokens) || 512, 2048)),
    };
    if (json) payload.response_format = { type: 'json_object' };
    const doFetch = async (p) => {
      const resp = await fetchWithTimeout(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: authHeaders(cfg.apiKey, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(p),
      }, timeoutMs);
      const textBody = await resp.text();
      return { resp, textBody };
    };
    let { resp, textBody } = await doFetch(payload);
    // 部分 OpenAI 兼容服务不支持 response_format：遇到 400/422 时退回普通对话，再让调用方从文本里解析 JSON
    if (!resp.ok && json && (resp.status === 400 || resp.status === 422)) {
      delete payload.response_format;
      ({ resp, textBody } = await doFetch(payload));
    }
    if (!resp.ok) {
      console.warn(`[ai] chat upstream ${resp.status}`);
      return { ok: false, error: `云端模型返回 ${resp.status}：${upstreamError(resp.status, textBody)}`, upstreamStatus: resp.status };
    }
    let data;
    try { data = JSON.parse(textBody); } catch { return { ok: false, error: '云端模型返回了非 JSON 内容' }; }
    const content = extractContent(data);
    if (content == null || content === '') return { ok: false, error: '云端模型返回了空内容' };
    return { ok: true, content, model: cfg.model, finishReason: data.choices && data.choices[0] && data.choices[0].finish_reason };
  }

  async function handleChat(req, res) {
    let body;
    try { body = await readJsonBody(req, MAX_CHAT_BYTES); } catch (err) {
      sendJson(res, err.message === 'too_large' ? 413 : 400, { ok: false, error: err.message === 'too_large' ? '请求过大' : '请求格式错误' });
      return;
    }
    let cfg;
    try { cfg = cfgFor(body.config, 'chat'); } catch (err) { sendJson(res, 200, { ok: false, error: err.message }); return; }
    const messages = Array.isArray(body.messages) ? body.messages.filter((m) => m && typeof m === 'object' && ['system', 'user', 'assistant'].includes(m.role) && (typeof m.content === 'string' || Array.isArray(m.content))) : [];
    if (!messages.length || messages.length > MAX_MESSAGES) { sendJson(res, 200, { ok: false, error: '消息列表无效' }); return; }
    let total = 0;
    for (const m of messages) {
      const s = typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
      total += s.length;
      if (total > MAX_MESSAGE_CHARS) { sendJson(res, 200, { ok: false, error: '消息内容过长' }); return; }
    }
    let result;
    try { result = await chatCompletion({ ...cfg, model: cfg.chatModel }, messages, { json: !!body.json, maxTokens: body.maxTokens, temperature: body.temperature }); }
    catch (err) { sendJson(res, 200, { ok: false, error: networkError(err) }); return; }
    sendJson(res, 200, result);
  }

  async function handleVision(req, res) {
    let body;
    try { body = await readJsonBody(req, MAX_CHAT_BYTES + MAX_IMAGES * Math.ceil(MAX_IMAGE_CHARS * 4 / 3) + 131072); } catch (err) {
      sendJson(res, err.message === 'too_large' ? 413 : 400, { ok: false, error: err.message === 'too_large' ? '图片过大' : '请求格式错误' });
      return;
    }
    let cfg;
    try { cfg = cfgFor(body.config, 'vision'); } catch (err) { sendJson(res, 200, { ok: false, error: err.message }); return; }
    const images = Array.isArray(body.images) ? body.images.slice(0, MAX_IMAGES) : [];
    if (!images.length) { sendJson(res, 200, { ok: false, error: '没有可发送的摄像头画面' }); return; }
    for (const img of images) {
      const info = dataUrlInfo(img);
      if (!info) { sendJson(res, 200, { ok: false, error: '摄像头画面格式无效（仅支持 JPEG / PNG / WebP）' }); return; }
      if (info.base64.length > MAX_IMAGE_CHARS) { sendJson(res, 200, { ok: false, error: '单张画面过大' }); return; }
    }
    const prompt = String(body.prompt || '').slice(0, 8000) || '请识别画面中的手语并输出文字。';
    const system = String(body.system || '').slice(0, 8000);
    const content = [{ type: 'text', text: prompt }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))];
    const messages = [];
    if (system) messages.push({ role: 'system', content: system });
    messages.push({ role: 'user', content });
    let result;
    try { result = await chatCompletion({ ...cfg, model: cfg.visionModel }, messages, { json: !!body.json, maxTokens: body.maxTokens || 512, temperature: body.temperature || 0, timeoutMs: 60000 }); }
    catch (err) { sendJson(res, 200, { ok: false, error: networkError(err) }); return; }
    sendJson(res, 200, result);
  }

  async function handleModels(req, res) {
    let body;
    try { body = await readJsonBody(req, 65536); } catch { sendJson(res, 400, { ok: false, error: '请求格式错误' }); return; }
    let cfg;
    try { cfg = cfgFor(body.config); } catch (err) { sendJson(res, 200, { ok: false, error: err.message }); return; }
    let resp;
    try {
      resp = await fetchWithTimeout(`${cfg.baseUrl}/models`, { method: 'GET', headers: authHeaders(cfg.apiKey) }, TIMEOUT_MODELS_MS);
    } catch (err) { sendJson(res, 200, { ok: false, error: networkError(err) }); return; }
    const textBody = await resp.text();
    if (!resp.ok) {
      sendJson(res, 200, { ok: false, error: `/models 返回 ${resp.status}：${upstreamError(resp.status, textBody)}（部分服务不提供 /models，可直接保存后使用）`, upstreamStatus: resp.status });
      return;
    }
    let data;
    try { data = JSON.parse(textBody); } catch { sendJson(res, 200, { ok: false, error: '云端 /models 返回了非 JSON 内容' }); return; }
    const ids = Array.isArray(data.data) ? data.data.map((m) => (m && (m.id || m.name)) || '').filter(Boolean) : [];
    sendJson(res, 200, { ok: true, models: ids.slice(0, 80), baseUrl: cfg.baseUrl, hasApiKey: !!cfg.apiKey });
  }

  async function handle(req, res, url) {
    if (!isLoopback(req)) { sendJson(res, 403, { ok: false, error: '仅允许本机访问' }); return; }
    const crossSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (crossSite === 'cross-site') { sendJson(res, 403, { ok: false, error: '仅允许同源页面访问' }); return; }
    const sub = url.pathname.slice('/api/ai/'.length);
    try {
      if (sub === 'status') {
        if (req.method !== 'GET' && req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
        sendJson(res, 200, status());
        return;
      }
      if (sub === 'asr') { if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; } return handleAsr(req, res); }
      if (sub === 'chat') { if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; } return handleChat(req, res); }
      if (sub === 'vision') { if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; } return handleVision(req, res); }
      if (sub === 'models') { if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; } return handleModels(req, res); }
      sendJson(res, 404, { ok: false, error: 'not_found' });
    } catch (err) {
      console.warn('[ai] request failed:', String((err && err.message) || err).slice(0, 160));
      sendJson(res, 200, { ok: false, error: `云端接口处理失败：${String((err && err.message) || err).slice(0, 200)}` });
    }
  }

  return { handle, status };
}

// 给测试用：导出纯函数
export const _aiTest = { cleanBaseUrl, isLocalHost, dataUrlInfo, extractText, extractContent };
