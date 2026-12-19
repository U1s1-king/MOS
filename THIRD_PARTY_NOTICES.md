# 第三方组件与许可说明

MOS 自己的代码采用 **MIT** 许可，见 [LICENSE](LICENSE)。这份文件用来说明：仓库里随代码一起分发的第三方组件、运行 `npm install` / `pip install` 会装的依赖，以及哪些东西**不包含**在仓库里。第三方组件各自遵守自己的许可，不适用 MOS 的 MIT。

## 随仓库分发的第三方组件

| 组件 | 位置 | 许可 | 需要保留的声明 |
| --- | --- | --- | --- |
| MediaPipe Tasks Vision | `vendor/tasks-vision/`（wasm + bundle） | Apache-2.0 | 保留 `vendor/tasks-vision/LICENSE` 与 `vendor/tasks-vision/NOTICE`；升级时保留原文件 |
| MediaPipe 模型 | `models/face_landmarker.task`、`models/gesture_recognizer.task` | Apache-2.0（按 Google 模型卡） | 同上；模型未修改 |
| Kalidokit | `vendor/kalidokit.js`（Live2D 头部姿态） | MIT；Copyright (c) 2021 yeemachine | 保留 `vendor/kalidokit.LICENSE` 与下方 MIT 文本 |

MediaPipe 模型 SHA-256：
- `face_landmarker.task`: `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`
- `gesture_recognizer.task`: `97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482`

Apache-2.0 全文在 `vendor/tasks-vision/LICENSE`；上游：<https://github.com/google-ai-edge/mediapipe>。

## npm 依赖（不提交，安装时获取）

| 包 | 许可 | 用途 |
| --- | --- | --- |
| `ws` | MIT | 本地桥 / 手机摄像头信令 WebSocket |
| `qrcode` | MIT；Copyright (c) 2012 Ryan Day | 手机摄像头配对二维码 |
| `selfsigned` | MIT；Copyright (c) 2013 José F. Romaniello | 局域网 HTTPS 自签名证书 |
| `pixi.js` / `pixi-live2d-display` | MIT（注：`pixi-live2d-display` 的 `cubism4` 构建含 Live2D Cubism Components，非 MIT） | Live2D 渲染；仅本地构建 Live2D bundle 时使用，生成的 bundle 不提交 |
| `puppeteer-core` | Apache-2.0；Copyright 2017 Google Inc. | 开发 / 测试；不下载浏览器，使用本机 Chrome / Edge |
| `esbuild` | MIT；Copyright (c) 2020 Evan Wallace | 开发；本地打包 Kalidokit / Live2D bundle |

这些包及其完整许可文本在 `node_modules/<包名>/` 中，也可以用 `npm view <包名> license` 查看。

## 可选的本机组件（不随仓库分发）

| 组件 | 许可 | 用途 |
| --- | --- | --- |
| pywebview | BSD-3-Clause | 无边框桌面窗口（`npm run setup:desktop`） |
| Pillow | HPND | 全局指向环悬浮窗绘制（同上，`setup:desktop` 安装） |
| Microsoft Edge WebView2 Runtime | Microsoft 系统组件条款 | Windows 桌面外壳的浏览器内核（系统自带或另行安装） |
| Windows `System.Speech`（SAPI）语音识别 | Windows / .NET Framework 系统组件 | 本地离线语音转文字与语音命令（`scripts/voice_listen.ps1`，经本地桥启动）；不随仓库分发，识别器取决于系统已安装语言包 |
| OpenAI 兼容云端服务（用户自选：OpenAI / 硅基流动 / Groq / 自建网关等） | 各自服务条款 | 可选云端语音识别 / 指令理解 / 手语视觉识别；由用户在无障碍面板填写地址 / Key / 模型（或部署者用环境变量）；仓库不带 Key、不绑定服务商；经本机 `/api/ai/*` 代理转发。音频、指令文本、手语截帧仅在配置并启用后发送 |
| 浏览器 Web Speech API | 浏览器 / 系统组件 | 可选的在线 / 浏览器语音识别回退；音频由浏览器或其语音服务处理 |
| Node.js / Python / Chrome / Edge | 各自许可 | 用户本机环境，不随仓库分发 |

MOS 自己的代码（包括无障碍工作台的 `src/accessibility.js` / `src/accessibility.css`、`src/ai-proxy.js`（云端大模型代理 `/api/ai/*`，仅回环 + 同源）、`scripts/voice_listen.ps1`、`bridge/system.ps1`、`bridge/mouse.ps1`、`scripts/pointer_overlay.py`、`src/services/wake-gesture.js`、`src/live2d.js` 的待机表演 / 表情语义 / 点击互动层、`src/live2d-library.js` 的模型库（文件夹扫描 / 按引用读文件 / 本地 IndexedDB 记忆）、`src/live2d-local.js` 的本机文件夹浏览 API（仅回环 + 同源 + token 限制）、`server.mjs` 的 `/translate` 代理）适用项目 MIT；`voice_listen.ps1` 调用 Windows 系统组件 `System.Speech`；`bridge/system.ps1` 与常驻 `bridge/mouse.ps1` 用 Win32 `keybd_event` 发送白名单媒体 / 音量虚拟键（后者另用 `SetCursorPos` / `mouse_event` 执行系统鼠标移动与点击）；`/translate` 只在用户开启在线翻译时把文本转发给第三方 MyMemory；`/api/ai/*` 只在用户配置并启用云端功能时，把语音音频 / 指令文本 / 手语截帧转发到用户自己填写的 OpenAI 兼容服务。系统唤醒手势与系统级悬停点击完全在本机用 MediaPipe 手部关键点 / 手指状态计算，不调用云端识别。Live2D 待机动作 / 表情 / 命中互动复用项目已集成的 pixi-live2d-display 与模型自带动作、表情、命中区域与音效文件，未新增第三方依赖，也未复制外部项目代码。模型库使用浏览器标准的 File System Access API、`<input webkitdirectory>`、IndexedDB 与 File / Blob，没有引入第三方文件选择器 / 数据库库；目录句柄只保存在本机 IndexedDB（`mos-live2d-library`），模型文件仍从本地磁盘读取、不上传。桌面版默认的“应用内文件夹浏览器”由项目自写的本地 API 提供（`src/live2d-local.js`、`server.mjs` 的 `/api/local/live2d/*`，仅回环 + 同源；扫描 token 限制在所选根目录内），不依赖系统原生文件夹选择器或第三方文件浏览组件；“系统选择器”回退仍由浏览器 File System Access API 提供。内置手势词表使用 MediaPipe GestureRecognizer 的标准手型类别（Apache-2.0 运行库输出的手势名）映射到项目自定义的常用词，另按伸出指数兜底数字 1–5；内置口型音节与常用词卡是项目自身的数据。`docs/ACCESSIBILITY.md` 里的 Geo-Sign、sign.mt、LipNet、VSDLM、AV-HuBERT、Vosk、Argos Translate、Rhasspy / voice2json、Open Interpreter、OpenAdapt、SignSpeak、sherpa-onnx 等参考项目均未随仓库分发或并入代码。

## 不包含在仓库里的东西

- **Live2D**：Cubism Core（`vendor/live2d/`）、Cubism Web Framework 打包（`vendor/live2d4.js` / `vendor/live2d2.js`）、Live2D 示例模型与任何用户模型（`test/assets/live2d/`）都**不在仓库中**，也不适用 MIT。它们受 Live2D 的专有 / 开放软件许可和素材许可约束；请按 [docs/LIVE2D_SETUP.md](docs/LIVE2D_SETUP.md) 在本机准备，并遵守 Live2D 的许可。不要把本机的 `vendor/live2d*` 或模型提交到公开仓库。
- **测试素材**：`test/assets/` 整目录（假摄像头视频、图片、Live2D 示例模型）不在仓库中；来源 / 授权未登记，不要公开再分发。`test/shots/` 是本机截图，不提交。
- **本机运行数据**：`.desktop-profile/`、`.chrome-mocap-profile/`、`.certs/`、`*.log`、`out/`、`node_modules/` 都在 `.gitignore` 中。
- **配对二维码 / token**：手机摄像头配对地址包含一次性 token 和本机局域网地址，属于临时本地信息；不要截图公开正在使用的配对页。
- **无障碍沟通的第三方服务 / 参考项目**：在线翻译默认经本机代理请求 MyMemory（文本会发送到该第三方翻译服务，可在界面关闭）；浏览器语音（Web Speech API）通常由浏览器 / 其语音服务处理音频；本地 Windows 语音不联网。**云端语音 / 指令 / 手语**由用户自行填写 OpenAI 兼容服务地址与 Key，音频 / 文本 / 截帧仅在启用后发往该服务；仓库不带 Key、不预置模型权重。`docs/ACCESSIBILITY.md` 中列出的 Geo-Sign、sign.mt、sign-language-translator、LipNet、VSDLM、AV-HuBERT、Auto-AVSR、Vosk、Argos Translate、Rhasspy / voice2json、Open Interpreter、OpenAdapt、SignSpeak、sherpa-onnx 等只是研究 / 二次开发参考，**均未随仓库分发**，各自遵守其许可与数据条款。

- **Live2D 交互设计参考（未并入代码）**：VTube Studio（商业软件，仅参考待机动作 / 快捷键 / 看向指针 / 触摸反射等交互概念）、live2d-widget（MIT，Idle / TapBody / 随机表情 / 指针跟随思路）、pixi-live2d-display（MIT，项目已通过本地构建的 `vendor/live2d4.js` / `vendor/live2d2.js` 使用其模型 / 动作 / 表情 / 物理 / focus / hitTest 能力）、Inochi2D（开源 2D 虚拟形象引擎，待机 / 物理 / 表情分层思路）。本项目没有复制这些项目的代码或素材；模型自带的动作 / 表情 / 音效版权归模型作者 / Live2D 所有，不随仓库分发。

## 隐私说明

- 摄像头画面与麦克风音频在浏览器 / WebView2 本机处理，不上传；不需要账号。粒子库的手势 / 面部互动复用同一套本机追踪，只把指尖 / 鼻尖 / 张嘴等变成粒子反馈，不显示、不录制、不上传画面。
- MediaPipe 的 `vendor/tasks-vision/NOTICE` 提到其 API 可能向 Google 上报性能 / 使用指标；这是第三方运行库的隐私条款，不是 MOS 上传摄像头画面。
- 手机无线摄像头：局域网内 WebRTC 点对点直连，不使用云服务器、STUN 或 TURN；MOS 不录制、不保存画面；信令只转发 SDP / ICE；配对 token 一次性、默认 5 分钟有效；手机页通过本机自签名 HTTPS 提供。信令中继仅在手机从局域网 IP 连入时，把 `.local` mDNS 候选重写为同一局域网内的真实 IP（不向公网发送）；配对弹窗可切换网卡地址。
- 全局指向环悬浮窗只读取系统光标位置与手型光标状态，不抓屏、不记录输入。
- 系统唤醒手势、系统级悬停点击与系统指针都在本机计算：只读取手部关键点 / 手指状态、系统光标位置与鼠标按键；悬停点击只向当前系统光标位置发送一次系统 click，不读取其他程序内容。离开“系统 / 鼠标 / 影音”预设或关闭页面时，会结束常驻 PowerShell 鼠标助手与 Python 圆环进程；悬浮窗不抓屏、不落盘。
- 无障碍工作台的自定义手语 / 口型词库（特征样本）、大字模式设置与云端接口配置（含 API Key）只保存在本机浏览器 `localStorage`；导出 / 导入由用户主动操作。摄像头画面、麦克风音频与语音识别结果默认不上传；只有在用户配置并启用后，才会把语音 WAV / 当前指令文本 / 手语 6 帧发送到用户填写的 OpenAI 兼容服务；只有用户开启“在线翻译”时，待翻译文本才会发给 MyMemory；浏览器语音由浏览器 / 其语音服务处理。MOS 自身无账号 / 遥测服务器；共享设备建议用服务端环境变量保存 Key，而不是浏览器 localStorage。

## 第三方 MIT 许可文本

以下 MIT 文本适用于上面列出的 MIT 第三方组件（各自版权人见对应条目）：

```text
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Apache-2.0 文本见 `vendor/tasks-vision/LICENSE`；BSD-3-Clause（pywebview）与 HPND（Pillow）文本见各自安装包。
