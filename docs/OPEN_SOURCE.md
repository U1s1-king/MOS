# MOS 开源说明

这是给使用者、贡献者和想二次分发的人看的说明。用大白话讲清楚：**MOS 的代码用什么许可、仓库里有什么、没有什么、哪些东西不能跟着仓库一起发**。涉及 Live2D、MediaPipe 等第三方时，以它们自己的协议为准；这里只是帮你快速理清，不构成法律意见。

## 1. 许可：MOS 自己的代码是 MIT

[LICENSE](../LICENSE) 是标准 MIT 许可，版权人写的是 `U1s1-king`（仓库维护者；如果以后换成组织或真实姓名，直接改这一行即可）。

用大白话说，你可以：

- 使用、复制、修改、合并、发布、分发、再许可、出售 MOS 的代码；
- 用在个人项目、公司内部、商业产品里，也可以闭源分发修改后的版本；
- 不需要给 MOS 交钱，也不需要把修改贡献回来。

你需要做的：

- 在副本或衍生物里保留版权声明和 MIT 许可文本；
- 不要用作者的名义为你的产品背书。

MIT 不带任何担保：软件按“现状”提供，出问题作者不承担责任。

**注意**：MIT 只覆盖 MOS 自己写的代码和文档，不覆盖第三方组件，也不覆盖 Live2D 的运行时、模型和素材。下面分开说。

## 2. 仓库里有什么

| 路径 | 内容 | 许可 |
| --- | --- | --- |
| `src/`、`index.html`、`styles.css` | 控制台、MediaPipe 手势 / 面部追踪、Live2D 集成（模型库 + 自动映射 + 待机表演 / 点击互动 / 表情语义）、粒子库（含手势 / 面部互动与页面内互动开关）、全局指向状态、无障碍沟通工作台 | MIT |
| `src/live2d-library.js` | Live2D 模型库：总文件夹递归扫描、多模型元数据、按模型引用收集文件、目录句柄 / 本机路径记忆 | MIT |
| `src/live2d-local.js` | 本机文件夹浏览器后端：列目录、扫描模型、按 token 读取模型引用文件（仅回环 + 同源） | MIT |
| `server.mjs` | 本地静态服务 + 手机无线摄像头配对 / HTTPS / 信令 | MIT |
| `bridge/` | 本地 WebSocket 桥：全局按键、系统鼠标、VMC / OSC、全局指向环转发、语音命令白名单系统动作 | MIT |
| `remote/` | 手机端配对页面（WebRTC、前后摄、Wake Lock） | MIT |
| `src/remote-camera.js` | 电脑端手机摄像头配对 / WebRTC / 重连逻辑 | MIT |
| `scripts/` | 无边框桌面外壳、VBS 启动器、Chrome 备用启动器、全局指向环悬浮窗 `pointer_overlay.py`、本地语音识别 sidecar `voice_listen.ps1` | MIT |
| `vendor/tasks-vision/` | MediaPipe Tasks Vision 离线 wasm + bundle | Apache-2.0，保留 `LICENSE`、`NOTICE` |
| `models/*.task` | MediaPipe 手势 / 面部模型 | Apache-2.0（按模型卡） |
| `vendor/kalidokit.js` + `kalidokit.LICENSE` | Kalidokit 本地打包（Live2D 头部姿态） | MIT |
| `test/` | Puppeteer 回归测试脚本 | MIT（测试素材除外） |
| `docs/`、`docs/screenshots/` | 说明文档（含 `ACCESSIBILITY.md`）与脱敏截图 | MIT（第三方素材除外） |

更细的第三方组件、版权人和依赖清单见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。

Live2D 的“待机表演 / 点击互动”层（`src/live2d.js` 内的待机导演、表情语义分类、`hitTest` 命中 → 动作映射、抚摸 / 拖动 / 快捷按钮）是项目自写实现，没有新增第三方依赖；交互设计参考了 VTube Studio（待机动作 / 快捷键 / 看向指针 / 触摸反射）、live2d-widget（Idle / TapBody / 随机表情）、pixi-live2d-display（`tap` / `focus` / `expression` / `hitAreas` 接口）与 Inochi2D 等公开项目的做法，未复制其代码；参考链接见 [LIVE2D_SETUP.md](LIVE2D_SETUP.md) 第 5.1 节。

模型库（`src/live2d-library.js`）同样为项目自写，使用浏览器标准的 File System Access API、`<input webkitdirectory>`、IndexedDB 与 File / Blob；没有引入第三方文件选择器或数据库库。目录句柄只保存在本机浏览器 IndexedDB（`mos-live2d-library`），模型内容仍从本地磁盘读取，不上传；不选文件夹时不会读取任何本地目录。

桌面版默认的“应用内文件夹浏览器”使用项目自己的本地 API（`src/live2d-local.js` + `server.mjs` 的 `/api/local/live2d/*`）：仅允许回环地址与同源页面访问，响应不带 CORS 头；列目录只返回子文件夹；扫描时签发随机 token，文件读取只允许该 token 对应根目录内的文件，并拒绝 `..` / 符号链接逃逸。文件夹路径记在本机 `localStorage`（`mocap.live2d.localRoots`），模型文件仍从本地磁盘读取、不上传。

摄像头画面与麦克风音频都在本机浏览器 / WebView2 内处理，不上传、不录制。粒子库的手势 / 面部互动复用同一套本机追踪：只把指尖、鼻尖、张嘴 / 微笑等坐标和数值变成粒子反馈，不显示摄像头画面；离开粒子页会停止输入并释放 WebGL 资源。第三方运行库（如 MediaPipe）的指标上报说明见 `THIRD_PARTY_NOTICES.md`。

## 3. 仓库里刻意不放的东西

| 内容 | 为什么不在仓库里 | 怎么用 |
| --- | --- | --- |
| Live2D Cubism Core（`vendor/live2d/`） | Live2D 的专有运行库，有单独的再分发条款；不适合塞进 MIT 仓库 | 从 Live2D 官方 SDK 获取，放本机，见 [LIVE2D_SETUP.md](LIVE2D_SETUP.md) |
| Live2D 框架打包（`vendor/live2d4.js`、`vendor/live2d2.js`） | 本地构建产物；其中含 Cubism Web Framework（Live2D Open Software License），不是 MIT；打包后也可能丢失声明 | 按 `LIVE2D_SETUP.md` 在本机重新构建，生成物不提交 |
| Live2D 示例模型 / 用户模型（`test/assets/live2d/`） | 官方示例受 Live2D 素材许可约束；用户模型是别人的版权作品 | 自备模型，或把模型放到本地对应目录；不要提交、也不要公开截图 |
| 测试视频 / 图片（`test/assets/` 整目录） | 体积大；部分素材来源 / 授权没有登记，不适合公开再分发 | 自己准备假摄像头视频和 Live2D 示例；见 [test/README.md](../test/README.md) |
| `.certs/`、`.desktop-profile/`、`.chrome-mocap-profile/`、`*.log`、`out/` | 本机证书、浏览器 profile、日志、缓存，可能含个人信息 | 已被 `.gitignore` 忽略；不要提交 |
| 配对二维码 / token | 临时本地凭证，含局域网地址 | 不要截图公开正在使用的配对页 |

> 克隆后直接 `npm install` 就可以使用控制台、双手应用内指向、系统指向 / 全局指向环、空气鼠标、影音控制、手机无线摄像头、粒子库。Live2D 页面需要按 [LIVE2D_SETUP.md](LIVE2D_SETUP.md) 在本机补齐运行时和模型；完整测试还需要本地测试素材（`test/README.md`）。这不是 bug，是仓库不携带第三方素材的设计。

## 4. 手机无线摄像头（局域网）的隐私与安全

- 只监听局域网：电脑端 `http://127.0.0.1:4173`，手机页 `https://<电脑局域网 IP>:4174`；
- 首次运行用 `selfsigned` 生成自签名证书到 `.certs/`（已忽略，不提交）；Windows 防火墙首次可能询问，请允许“专用网络”；
- 配对用一次性 token，默认 5 分钟有效；只允许单手机；
- 信令只转发 SDP / ICE；视频走 WebRTC 点对点，不使用云服务器、STUN、TURN；
- 信令中继会把手机 / 电脑的 `.local` mDNS 候选地址重写为同一局域网内的真实 IP（仅当手机从局域网 IP 连入），以便跨设备建立 P2P；不向公网发送候选或媒体；
- MOS 不录制、不落盘手机画面；停止配对或关闭手机页即断开；
- 手机页目前以 Android Chrome 为主，iOS Safari 14.3+ 对自签名 WSS 可能有限制（必要时先在手机上信任证书）；
- 不要把 4174 端口映射到公网，也不要在公共 Wi-Fi 上忽略证书警告。

## 4.1 无障碍沟通的隐私与边界

- 工作台默认带**本地轻量能力**：内置 7 个基础手势词（MediaPipe 标准手型到常用词的沟通约定，另按伸出指数兜底数字 一–五）、5 个口型音节、40 个常用词卡（点选），以及手语 / 口型自定义词库（特征 + kNN，存在浏览器 `localStorage`，可导出 / 导入）、本地短语翻译、Windows 自带语音识别（`System.Speech`，离线；识别器取决于系统语言包）；支持大字模式。
- **云端能力为显式选择**：用户在无障碍工作台填写 OpenAI 兼容 Base URL / Key / 模型（或部署者用服务端环境变量）后，语音音频、当前指令文本、手语截帧才会经本机 `/api/ai/*` 代理发送到用户选择的第三方服务。仓库不包含 Key / 模型权重；代理仅回环 + 同源、不带 CORS、不写日志；上游地址要求 https（本机 / 局域网可 http）。不配置时回退本地 SAPI / 浏览器语音 / 内置手势。
- 摄像头 / 麦克风 / 词库特征默认本机处理，不上传；本地语音不联网。**在线翻译**默认开启，会把待翻译文本经本机代理发送到 MyMemory；可在界面关闭。浏览器语音（Web Speech）通常联网。云端语音 / 指令 / 手语 / 在线翻译各自独立，可只开需要的。
- 语音 / 影音命令只执行**白名单动作**（内置应用 / 开始菜单应用 / 固定站点 / Bing 搜索 / 资源管理器找文件 / 剪贴板粘贴文字 / 白名单按键 / 截图 / 锁屏 / 最小化 / 音量 / 媒体播放控制），不执行任意 shell、不删除文件、不打开任意 URL；动作作用于当前前台窗口，请先确认窗口；输入文字会覆盖剪贴板。云端规划器只输出动作 JSON，前后端双重校验；`dryRun` 可只验证不执行。
- 通用 CSL / ASL 句子级手语翻译与通用无声读唇模型**不随仓库分发**：它们需要训练数据、较大权重，多为非商业 / 研究许可（Geo-Sign、sign.mt、LipNet、VSDLM、AV-HuBERT、Auto-AVSR 等，见 [ACCESSIBILITY.md](ACCESSIBILITY.md)）。云端手语识别使用用户自填的通用视觉模型，是实验辅助，准确率有限。内置手势 / 口型音节只是基础约定；自定义词只认录过的词；这是辅助沟通工具，不是认证的手语 / 医疗 / 法律翻译；高风险场景请使用合格翻译员。

## 5. 全局指向环

- 默认“指向”预设是**双手应用内指向 + 悬停单击**（圆环中心 = 食指尖；边缘扩展中心 1:1、靠边加速），不移动系统光标、不启动悬浮窗；只有切到“系统”或“鼠标”预设时才使用系统鼠标与全局圆环；
- “系统”预设下支持**任意软件 / 桌面悬停约 1.6 秒自动单击**（应用内可点元素 0.8 秒；圆环显示进度弧）；悬停点击是“光标位置稳定计时 + 系统 click”，不读取其他程序内部控件；移动超过约 7px 会重新计时；
- **系统唤醒手势**：一只手掌张开 + 另手食指下指点向掌心，稳定约 0.32 秒即切到“系统”预设并按需开启全局指向环；为几何 / 手型启发式，不是训练模型；可在右侧关闭；无障碍工作台打开时暂停；
- 由本地桥按需拉起 `scripts/pointer_overlay.py`，用 Win32 Layered Window 画一个置顶、点击穿透、不抢焦点的圆环；
- 需要本机 Python + Pillow（`npm run setup:desktop` 安装）；不装时应用内指向仍可用；
- 悬浮窗只读取系统光标位置与手型光标状态，不抓屏、不记录输入；随本地桥结束退出；
- 页面隐藏 / 最小化后圆环仍显示，系统级悬停点击与捏合点击继续生效；OBS 透明模式下自动隐藏；
- **内存 / 延迟**：影音 / 音量经常驻 PowerShell 鼠标助手发送（不再每次启动 `system.ps1`，实测动作热路径约 16ms vs 旧路径约 540ms）；页面离开“系统 / 鼠标 / 影音”预设、关闭圆环、关闭页面或桥最后一个客户端断开时，助手与 Python 圆环会被结束释放（实测约 96MB → 0）；助手 180 秒 / 圆环 25 秒空闲也会自动退出。助手仍只执行白名单鼠标 / 媒体 / 音量操作，不执行 shell。

## 6. 贡献 / 二次发布时注意

- 不要把 `vendor/live2d*`、`test/assets/`、`.certs/`、用户模型、token、本机路径或私密截图提交进公开仓库；
- 测试 / 文档里不要写私有模型名；截图前先脱敏（二维码、地址、桌面信息）；
- 修改第三方组件或升级版本时，保留它们的 `LICENSE` / `NOTICE` / 版权声明，并在 `THIRD_PARTY_NOTICES.md` 里更新；
- 如果要公开发布 MOS 的打包版、在线演示或带 Live2D 模型的画面，请先确认 Live2D 的许可要求（尤其是 Cubism Core 的再分发、以及“Expandable Application”相关条款）；
- MediaPipe 的 `vendor/tasks-vision/NOTICE` 提到其 API 可能上报性能 / 使用指标；写隐私说明时不要把它说成“绝对零上传”（视频和音频确实不上传，但第三方运行库可能有自己的指标上报）。

## 7. 常见问题

**Q：MOS 代码能商用吗？**  
A：MIT 允许商用、修改、闭源分发；保留版权和许可文本即可。第三方组件和 Live2D 素材按它们各自的许可来。

**Q：为什么 MIT 不包含 Live2D 运行时和模型？**  
A：它们不是 MOS 的代码，也不是 MIT 许可；Live2D 有自己的 SDK、框架和素材协议。仓库只包含集成代码，运行时和模型由你在本机按 Live2D 的规则准备。

**Q：为什么新 clone 跑不了 Live2D / 完整测试？**  
A：因为 Live2D 运行时 / 模型和测试视频没有随仓库分发。按 [LIVE2D_SETUP.md](LIVE2D_SETUP.md) 和 [test/README.md](../test/README.md) 在本机补齐即可；控制台、空气鼠标、粒子库、手机摄像头、无障碍沟通（手语 / 口型词库 + 本地语音 + 短语翻译）不依赖这些素材。

**Q：我能把仓库里的 MediaPipe 模型拿去商用吗？**  
A：模型按 Apache-2.0 提供（见 Google 模型卡与 `vendor/tasks-vision/LICENSE`）；请保留 `LICENSE` / `NOTICE`，并自行核对 Google 当前模型卡的使用范围。MOS 不额外授予你 MediaPipe 的权利。

**Q：怎么改版权人 / 许可？**  
A：如果只是把 `U1s1-king` 换成你的组织或真实姓名，直接改 [LICENSE](../LICENSE) 第一行即可；如果要换许可，需同时确认所有第三方组件和 Live2D 素材的兼容性。

## 8. 相关文件

- [LICENSE](../LICENSE)：MOS 代码的 MIT 许可
- [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)：第三方组件、依赖、隐私说明
- [LIVE2D_SETUP.md](LIVE2D_SETUP.md)：Live2D 运行时与模型的本机配置
- [ACCESSIBILITY.md](ACCESSIBILITY.md)：无障碍沟通用法、语音命令、开源源码参考与边界
- [test/README.md](../test/README.md)：测试素材与前置条件
- [README.md](../README.md)：功能、用法、技术结构
