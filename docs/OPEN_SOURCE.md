# MOS 开源与发布说明

本文件面向 MOS 的维护者与贡献者，说明公开仓库里有什么、刻意不包含什么、
Live2D 等第三方素材如何本地配置、隐私与安全注意事项，以及发布前检查清单。
本文是工程层面的合规梳理，不构成法律意见；涉及 Live2D、MediaPipe 或商业发布时，
请以官方协议原文为准，必要时咨询专业顾问。

审计时间：2026-12-15。部分文件仍在并行重构中；发布前请以最终提交内容为准重新核对。

公开仓库：<https://github.com/U1s1-king/MOS>（仓库名 MOS；MIT）。

## 1. MOS 的定位

MOS 是一个纯本地运行的动态捕捉工作台，公开版本只保留三块功能：

1. **控制台**：摄像头手势 / 面部捕捉 → 空气鼠标、页面控制、系统光标。
2. **Live2D**：把面部与头部姿态映射到 Live2D 模型参数（moc3 / moc2）。
3. **粒子库**：原创 WebGL / Canvas 粒子效果，按需加载，离开页面即销毁释放。

摄像头画面、麦克风与模型推理均在浏览器 / WebView 本机完成；不需要账号，也没有
应用层的上传接口。第三方组件的许可与隐私例外见 `THIRD_PARTY_NOTICES.md`。

## 2. 仓库里有什么

| 路径 | 内容 | 许可 |
| --- | --- | --- |
| `src/` | 控制台、MediaPipe 推理与追踪、Live2D 集成、粒子库、页面服务 | 本项目 MIT |
| `index.html`、`styles.css`、`server.mjs` | 界面、本地静态服务、手机无线摄像头 HTTPS 配对服务（4174 / 信令） | 本项目 MIT |
| `bridge/` | 本地 WebSocket 桥（全局按键 / 系统鼠标 / OSC / 全局指向环转发） | 本项目 MIT |
| `remote/` | 手机端配对页面（HTTPS 4174；WebRTC、前后摄、Wake Lock） | 本项目 MIT |
| `src/remote-camera.js` | PC 端手机摄像头配对 / WebRTC / 重连状态 | 本项目 MIT |
| `scripts/` | 无边框桌面外壳启动脚本、全局指向环悬浮窗 `pointer_overlay.py` | 本项目 MIT |
| `vendor/tasks-vision/` | MediaPipe Tasks Vision（wasm 离线） | Apache-2.0，保留 `LICENSE`、`NOTICE` |
| `models/*.task` | MediaPipe 手势 / 面部模型 | Apache-2.0（按模型卡），见第三方声明 |
| `vendor/kalidokit.js` | Kalidokit 1.1.5 本地打包（Live2D 头部姿态） | MIT，Copyright (c) 2021 yeemachine |
| `test/` | Puppeteer 回归测试脚本 | 本项目 MIT（测试素材除外） |
| `assets/icon.*` | 应用图标 | 需维护者确认归属；如为原创，随项目 MIT |
| `LICENSE`、`THIRD_PARTY_NOTICES.md`、`docs/` | 许可与开源说明 | 本项目 MIT（第三方许可文本归各自权利人） |

## 3. 刻意不包含的内容（以及原因）

| 路径 / 内容 | 原因 | 处理 |
| --- | --- | --- |
| `vendor/live2d/`（`live2dcubismcore.min.js`、`live2d.min.js`） | Live2D Cubism Core 是专有运行库；Cubism 2.1 运行库已停止官方分发，再分发条款不明确 | 不提交；从 Live2D 官方 SDK 获取并放在本机 |
| `vendor/live2d4.js`、`vendor/live2d2.js` | 本地打包产物。`live2d4.js` 含 Cubism Web Framework（Live2D Cubism Components，适用 Live2D Open Software License，不是 MIT），且打包后未保留 Live2D 声明；`live2d2.js` 依赖已停止分发的 Cubism 2.1 运行时 | 不提交；需要时在本机从 npm 重新构建（见 `LIVE2D_SETUP.md`） |
| `test/assets/live2d/` | `haru`、`shizuku` 为 Live2D 官方示例，受 Free Material License / Sample Data Terms 约束；`user/` 为私有或第三方模型 | 已随 `test/assets/` 整目录忽略，不提交；本地自备 |
| `test/assets/*.y4m`、`test/shots/` | 大型测试视频；截图可能包含私有模型、个人桌面或未脱敏内容 | 已忽略，不提交 |
| `test/assets/*.jpg`、`test/assets/clip.mp4` | 测试图片/短视频的来源与授权未在仓库中记录（其中含公众人物肖像与来源不明的手部图片） | 已随 `test/assets/` 整目录忽略；如要单独公开，必须先记录来源与授权 |
| `backend/`、`models/avatar.vrm`、`vendor/mocap-vendor.js` | VRM / three.js / 后端 / OpenSeeFace 等已从最终应用移除；各自许可见旧记录 | 确认工作区中不存在；不要恢复进公开仓库 |
| `.desktop-profile/`、`.chrome-mocap-profile/` | WebView2 / Chrome 用户数据（Cookie、历史、缓存等） | 忽略并清理 |
| `node_modules/`、`out/`、`*.log`、`_osf.json`、`.certs/` | 依赖、运行产物、日志、后端状态、私有证书 | 忽略并清理 |


`docs/LIVE2D_SETUP.md` 给出本地放置 Live2D 运行库、示例模型与自备模型的完整步骤。
Git 忽略这些文件后，本机工作副本仍可继续使用；只是全新 clone 需要按文档补齐。

## 4. 许可分层

- **本项目自有代码**：MIT，见 `LICENSE`。版权人暂写为 "MOS contributors"，维护者可在发布前
  替换为个人或组织名称。
- **随仓库分发的第三方组件**：MediaPipe Tasks Vision（Apache-2.0，保留 `LICENSE` + `NOTICE`）、
  MediaPipe 模型（Apache-2.0，按模型卡）、Kalidokit（MIT，`vendor/kalidokit.js`）。
- **通过 npm 安装的依赖**：pixi.js（MIT）、pixi-live2d-display（MIT）、ws（MIT）、qrcode（MIT）、
  selfsigned（MIT）、puppeteer-core（Apache-2.0，仅开发/测试）、esbuild（MIT，仅本地构建）。
  它们不直接提交，但仍在 `THIRD_PARTY_NOTICES.md` 中列明。
- **可选桌面外壳 / 悬浮环**：pywebview（BSD-3-Clause，用户自行 pip 安装）、Pillow（HPND，
  全局指向环绘制，用户自行 pip 安装）、Microsoft Edge WebView2 Runtime（系统组件，不随仓库
  分发）。均不在仓库中，也不适用 MIT。
- **Live2D**：Cubism Core、Cubism Web Framework、示例模型与用户模型均**不适用 MIT**，且
  **不随本仓库分发**。完整说明见 `THIRD_PARTY_NOTICES.md` 第 3 节与 `LIVE2D_SETUP.md`。

`vendor/kalidokit.js` 无内嵌版权头，已另附 `vendor/kalidokit.LICENSE`（MIT，Copyright (c) 2021
yeemachine），并在 `THIRD_PARTY_NOTICES.md` 中列明。

## 5. 本地可用性与测试素材

- 公开仓库**只包含 Live2D 集成代码**，不包含 Cubism Core、框架打包文件、示例模型或用户模型。
  因此全新 clone 打开 Live2D 页时，模型加载会失败，直到按 `LIVE2D_SETUP.md` 放好本地文件。
  控制台与粒子库不依赖 Live2D，可直接使用。
- Live2D 示例按钮（`示例 moc2` / `示例 moc3`）读取以下本地路径：
  - `test/assets/live2d/haru/haru_greeter_t03.model3.json`
  - `test/assets/live2d/shizuku/shizuku.model.json`
  也可以使用自己的模型文件夹（页面选择目录 / 拖拽）或 `?model=<URL>`。
- 测试素材同样不在仓库中。部分回归测试需要本地 `test/assets/*.y4m` 假摄像头视频、本地
  Live2D 示例模型（Haru / Shizuku）或本地 Chrome/Edge；在干净 clone 上直接跑 `npm test`
  可能因缺少这些素材而失败。如果要在本地跑完整测试，请按测试脚本要求准备素材，或暂时跳过
  依赖本地素材的用例。测试脚本已改用 `path.resolve('test/assets/...')` 与 `CHROME_PATH`
  环境变量；`npm run test:all` 会串行跑全部用例（含 `test/particles.mjs`）。维护者也可以让
  这些用例在素材缺失时自动跳过，并在 README 中说明。

## 6. 隐私与安全

- **本地处理**：相机帧、麦克风输入与模型推理在本机完成；`server.mjs` 默认只监听
  `127.0.0.1`，模型与 wasm 从本地 `models/`、`vendor/` 提供，应用源码中没有外部 CDN 依赖。
- **MediaPipe 指标**：`vendor/tasks-vision/NOTICE` 中的 MediaPipe Tasks Privacy Notice 说明，
  输入数据在设备上处理、不会发给 Google，但 MediaPipe Tasks API 会向 Google 发送性能与使用
  指标，并要求应用开发者按适用法律取得用户同意。维护者应核实当前 vendored 版本的实际行为，
  并在 README / 隐私说明中避免绝对化的“完全零上传”表述，建议写成“摄像头画面不会上传；
  MediaPipe 可能按其隐私声明发送使用指标”。
- **本地桥**：`bridge/server.mjs` 监听 `127.0.0.1:8765`，可注入系统鼠标/键盘事件，并校验
  WebSocket Origin。它只应在本机使用；不要把端口暴露到局域网/公网，也不要让不可信页面访问。
- **桌面外壳**：`scripts/desktop_shell.py` 会为本地页面自动授予摄像头/麦克风权限，并把
  WebView2 配置放在 `.desktop-profile/`；该目录可能包含 Cookie、历史、缓存，必须忽略并清理。
- **静态服务**：`server.mjs` 响应带 `Access-Control-Allow-Origin: *`；请保持默认的
  `127.0.0.1` 绑定。若通过 `HOST` 改为对外监听，等于把项目目录暴露给网络，务必避免。
- **浏览器 profile / 日志**：`.chrome-mocap-profile/`、`.desktop-profile/`、`*.log`、`out/`
  可能包含本地路径、URL、Cookie、历史与缓存；不要打包或提交。
- **测试图片**：`face1.jpg` 等使用公众人物官方肖像，另有来源不明的手部图片；公开发布前
  请确认素材授权，或改用自制 / 明确许可的测试素材。
- **密钥扫描**：本次审计未发现 token、API key、私钥或密码（未命中 `ghp_`、`github_pat_`、
  `sk-`、`BEGIN ... PRIVATE KEY`、`password=` 等模式）。如后续添加 `.certs/` 或 `.env`，
  必须忽略，切勿提交。

## 7. 本次审计发现（2026-12-15）

以下是审计时在“可能被发布”的文件中实际发现的问题。多数已在并行重构中处理；下表标注当前状态，
发布前请再核对。

### 7.1 本地绝对路径与私有信息

| 位置 | 内容 | 建议 |
| --- | --- | --- |
| `README.md` | 已重写：`E:\` 本机路径、私有模型/角色名、旧 VRM / 后端描述与旧截图链接已移除；许可段落已指向 `LICENSE` / `THIRD_PARTY_NOTICES.md` / `docs/`；“零上传”表述已补充 MediaPipe 指标说明（见第 6 节）。`docs/screenshots/` 已补齐 4 张脱敏截图：`01-main.png`、`02-particles.png`、`03-two-hand.png`、`04-onboarding.png`；未包含 Live2D 模型画面（模型素材许可限制，见 LIVE2D_SETUP.md） | 内容已脱敏（无私有模型 / 个人信息）；Live2D 模型截图未包含 |
| `test/auto-map.mjs`、`test/background-mouse.mjs`、`test/camera-pages.mjs`、`test/camera-select.mjs`、`test/features.mjs`、`test/live2d-follow.mjs`、`test/mic.mjs`、`test/multiface.mjs`、`test/output.mjs`、`test/perf.mjs`、`test/real-swipe.mjs` | 审计时存在 `D:/za/GitHub/mocap-particles/test/assets/*.y4m` 绝对路径（11 个文件）；已修复：改用 `path.resolve('test/assets/...')` 与 `process.env.CHROME_PATH` 回退，当前测试文件中已无 `D:/za` | 无需再处理；测试视频仍不提交 |
| `test/*.mjs`、`scripts/launch-global.mjs` | Chrome/Edge 固定安装路径；测试已改为 `process.env.CHROME_PATH || <默认路径>`，可移植性已改善 | 不算隐私泄露；保留环境变量覆盖即可 |
| `_particles-test.html`、`_particles-test.mjs`、`_particles-test-shots/`（仓库根目录） | 审计时存在的粒子库临时测试页、脚本与截图；已加入 `.gitignore`（`/_particles-test*`），并在提交前从工作副本删除 | 已删除；`test/particles.mjs` 才是正式测试 |
| `README.md` 与 `test/shots/`、`test/assets/live2d/user/` | 私有模型名与含私有模型的截图 | 截图与模型都不提交；README 不要引用它们。审计时测试代码中的私有模型引用已被清理，改为使用官方示例 Haru / Shizuku（仍需本地放置） |

### 7.2 运行产物、日志与 profile

- `.desktop-profile/`（约 529 MB）与 `.chrome-mocap-profile/`（约 348 MB）包含浏览器 profile 数据，
  已忽略；建议从工作副本删除后再归档。
- `backend.out.log`（含 `D:\za\...\backend\server.py`、`D:\za\APP\Python\...` 等本机路径）、
  `desktop-shell.log`、`server.out.log`：已命中 `*.log`，建议直接删除。
- `out/`（校准测试 `.avi`）、`_osf.json`（旧后端状态）已忽略 / 已移除；`.gitignore` 仍建议保留
  `_osf.json` 与 `.certs/` 以防再次出现。
- 临时文件 `_t.txt`、`_testall.log` 与粒子测试 harness 已在提交前删除；日志 / profile 同样已从工作副本清理。
- 旧的 `backend/`（约 79 MB，含 OpenSeeFace 源码与 ONNX 模型）已移除；不要重新提交。

### 7.3 依赖与锁文件

- `package-lock.json` 当前与 `package.json` 一致：已不含 three / three-vrm，保留 kalidokit；部分 `resolved` 仍指向 `registry.npmmirror.com`，这不是敏感信息；如需完全中立可删除后以官方 registry 重新生成。
- `package.json` 声明了 `"license": "MIT"`，与 `LICENSE` 一致；请确认它是最终版本。
- `vendor/kalidokit.js` 另附 `vendor/kalidokit.LICENSE`（MIT，Copyright (c) 2021 yeemachine），并在 `THIRD_PARTY_NOTICES.md` 中列明。
- `vendor/tasks-vision/` 的版本号未写入仓库；升级时记录版本并保留 `LICENSE` / `NOTICE`。
- `package-lock.json` 属于应提交文件，不要加入 `.gitignore`。

### 7.4 其他

- `vendor/tasks-vision/NOTICE` 含 MediaPipe 指标说明（见第 6 节），需要在隐私说明中体现。
- `vendor/live2d4.js` 与 `vendor/live2d2.js` 已决定不提交。具体差异：
  - `live2d4.js` 内嵌 Cubism Web Framework（Live2D Cubism Components，Live2D Open Software License）
    与 pixi.js / pixi-live2d-display（MIT），引用全局 `Live2DCubismCore`，不内嵌 Core。
  - `live2d2.js` 只包含 pixi.js / pixi-live2d-display 与 Cubism 2.1 补丁，引用全局 `Live2D`；
    它依赖的 `live2d.min.js` 才是遗留的 Cubism 2.1 运行库。
  两者都不应作为 MIT 代码再分发；按维护者决定全部排除。
- `assets/icon.png` / `icon.ico` 为通用柱状图图标，看起来是项目自制；发布前请维护者确认归属。
- `docs/opensource-mocap.md` 已移除；若日后恢复，需清理其中的私有模型名称与已移除功能的描述。
- `src/particles.js` / `src/particles.css` 为项目原创 WebGL / Canvas 代码，未引入第三方库；已确认无外部 import。
- `test/particles.mjs` 已补齐并通过；`package.json` 新增 `test:all`（含 `test/particles.mjs` 与 `test:cache.mjs`、`test:bridge-*` 等全部用例），粒子模块已能正常渲染。
- README 的“零上传”表述已补充说明：应用不上传摄像头画面与麦克风音频；MediaPipe 等第三方运行库可能按其隐私声明上报性能 / 使用指标。请确认最终措辞与 `THIRD_PARTY_NOTICES.md` 第 5 节一致。
- README 截图：`docs/screenshots/` 已创建 7 张脱敏截图（01-main / 02-particles / 03-two-hand / 04-onboarding / 05-remote-pairing / 06-remote-capture / 07-global-ring）；05 的二维码与地址为脱敏占位（非真实配对 token / IP）；Live2D 模型画面因素材许可不随仓库提供；未复制任何含私有模型的旧截图。

### 7.5 新增功能审计（全局指向环 / 手机无线摄像头）

- **全局指向环**：`scripts/pointer_overlay.py` 为原创 Win32 Layered Window 绘制代码，只读系统光标、
  不接收鼠标事件、不抓屏、不写文件（调试日志仅在 `MOS_OVERLAY_DEBUG=1` 时写 `overlay-debug.log`，
  已命中 `*.log` 忽略）；由本地桥按需拉起，随桥退出结束。测试 `test/global-pointer.mjs` 使用
  `bridgeDry=1` + `overlay=1`，不会在测试机桌面弹出悬浮窗或移动真实光标。真实悬浮窗与 bridge
  转发已单独做截图验证。
- **手机无线摄像头（局域网）**：仅监听局域网 HTTPS 4174（`selfsigned` 生成自签名证书到 `.certs/`，
  已忽略；不提交）；配对 token 为一次性随机值、默认 5 分钟有效；信令只转发 SDP / ICE；媒体走
  WebRTC P2P，不使用云 / STUN / TURN；不录制、不落盘。手机页 `remote/` 无外链资源、无统计脚本。
  测试用假摄像头和第二个 headless 页面模拟手机端；不会写入真实用户媒体。`test/remote-camera.mjs`
  20 项 + `test/remote-ui.mjs` UI 端到端；文档提示用户不要公开发布真实配对二维码 / token。
- **截图脱敏**：`docs/screenshots/05-remote-pairing.png` 使用占位二维码与占位地址（不暴露本机
  真实局域网 IP / token）；`06-remote-capture.png` 只显示“手机无线摄像头（局域网）已连接”状态与
  控制台，无二维码 / IP / 个人画面；`07-global-ring.png` 是系统任务栏区域的小裁切，只含圆环与
  任务栏图标，无桌面文件 / 个人信息。
- **公开仓库不要提交**：`.certs/`、`overlay-*.log`、任何真实配对二维码或含局域网 IP 的截图；
  `.gitignore` 已覆盖 `.certs/`、`*.log`、`test/shots/`。
- **Kalidokit / Live2D**：无新增私有模型；Live2D 映射改动仅在 `src/live2d.js` 与测试中，不改变
  仓库排除策略（`vendor/live2d*`、`test/assets/live2d/` 仍忽略）。

### 7.6 Live2D 自动映射改造审计

- 改动仅在 `src/live2d.js` 与 Live2D 测试（`auto-map` / `live2d-follow` / `live2d` / `mic` / `perf`）；不新增第三方依赖，不改 Live2D 运行时 / 模型的分发策略（`vendor/live2d*`、`test/assets/live2d/` 仍忽略）。
- 映射在运行时读取模型自身参数目录与范围（moc3 core 参数 ID / min / max / default；moc2 参数枚举 + 标准 `PARAM_*` 探测；cdi3 名称；模型 Groups），自动生成 20 个语义角色映射；有界参数优先，避开无范围 / 空参数；所有目标值按模型范围适配并在 One-Euro 后再限幅。
- 处理了动作（含 idle）覆盖面部参数的问题：映射在 `afterMotionUpdate` 之后、保存参数之前写入，并在跟随期间接管自动眨眼 / 呼吸 / focus；表情保留在映射之后叠加；人脸丢失后平滑回中并在 900ms 后释放给待机动作。
- 验证：Haru（无 cdi3，42 参数）、Shizuku（moc2，58 参数）均 20/20 角色适配，读回误差 < 1e-6，8 秒跟随 `followed:true`；本机另有 cdi3 / moc2 私有模型（不随仓库）验证 20/20，不在测试中引用私有模型名或资源。
- 限制：不覆盖肩 / 手臂、eye form / tear / sweat 等模型专属参数；moc2 非标准参数若既无 cdi3 也不在标准名探测表内不会自动发现；播放动作时已映射角色会被动作覆盖，未映射的身体 / 手臂仍播放。

## 8. 推荐 `.gitignore`

维护者已在 2026-12-15 更新 `.gitignore`，当前内容已包含以下全部条目（包括 `test/assets/` 整目录、
`vendor/.live2d-entry/` 与 `/_particles-test*`）。发布前仍需：确认 `.gitignore` 未被回退；删除
`_particles-test*` 临时文件（已删除）；`docs/screenshots/` 的 7 张脱敏截图已创建。当前版本如下：

```gitignore
# dependencies
node_modules/

# local runtime / profiles / logs
.desktop-profile/
.chrome-mocap-profile/
.certs/
*.log
out/
_osf.json

# test artifacts and local media (not shipped; see docs/OPEN_SOURCE.md)
test/shots/
test/assets/

# Live2D proprietary runtime + frameworks are supplied locally (see docs/LIVE2D_SETUP.md)
vendor/live2d/
vendor/live2d2.js
vendor/live2d4.js
vendor/.live2d-entry/

# temporary particle-dev harness (not part of the app)
/_particles-test*

# python / editor / OS
__pycache__/
*.pyc
.vscode/
.DS_Store
Thumbs.db
```

说明：

- `test/assets/` 整目录已被忽略（包括 live2d、y4m、jpg、mp4）；`docs/screenshots/` 不受忽略，
  用于公开的脱敏 README 截图。如要公开发布某张测试图，请改为放到 `docs/` 等未被忽略的路径，
  并在 `THIRD_PARTY_NOTICES.md` 中记录来源。
- `vendor/.live2d-entry/` 是 `LIVE2D_SETUP.md` 中本地构建脚本的临时入口目录。
- `.certs/` 用于可能出现的本地 HTTPS 证书；私钥绝不能提交。
- 如旧 `backend/` 仍留在本机且不希望被误提交，可额外加 `backend/`；最终公开仓库不应包含它。
- `_particles-test*` 建议直接删除而不是忽略；如确需保留，请整合进 `test/` 并把截图目录加入忽略。

## 9. 发布前检查清单

1. **确认 `.gitignore`**：现有版本已覆盖 Live2D、测试素材、日志、profile、临时构建目录与粒子
   测试 harness；确认 `git check-ignore` 能命中这些敏感路径，且没有被回退。
2. **清理本机产物**：删除 `.desktop-profile/`、`.chrome-mocap-profile/`、`out/`、`*.log`、
   `_osf.json`、`.certs/`、`_particles-test*`；`node_modules/` 不提交（保留在本机即可）。
3. **确认移除项**：`backend/`、`models/avatar.vrm`、`vendor/mocap-vendor.js`、
   `docs/opensource-mocap.md` 等不在工作区或未暂存；`vendor/live2d*`、`test/assets/live2d/`
   留在本机但被忽略。
4. **完成 README**：README 已重写，`E:\` 路径、私有模型名与旧功能描述已移除，“零上传”已补充
   MediaPipe 指标说明；`docs/screenshots/` 已补齐 7 张脱敏截图（01-main / 02-particles /
   03-two-hand / 04-onboarding / 05-remote-pairing / 06-remote-capture / 07-global-ring，不含私有模型 /
   个人信息，配对二维码与地址为占位；Live2D 模型画面按素材许可未包含），并已核对措辞与
   `THIRD_PARTY_NOTICES.md` 第 5 节一致。
5. **收尾测试**：私有模型引用与 `D:/...` 路径已清理（`path.resolve('test/assets/...')`），Chrome
   路径已改为 `CHROME_PATH` 回退；仍需确认依赖本地视频 / Live2D 示例模型的用例在素材缺失时会
   跳过或给出清晰报错，并在 README 中说明 `npm test` / `npm run test:all` 的前置条件。
6. **核对依赖与声明**：`package-lock.json` 与 `package.json` 一致；`vendor/tasks-vision/LICENSE`
   与 `NOTICE` 在位；Kalidokit 的 MIT 声明已包含（或已加头）；`THIRD_PARTY_NOTICES.md` 内容与
   实际文件一致。
7. **初始化并检查 Git**：
   ```powershell
   git init
   git add -A
   git status --short
   git ls-files
   git status --ignored --short
   ```
   确认 `git ls-files` 中没有 `vendor/live2d*`、`test/assets/live2d/`、`*.y4m`、`test/shots/`、
   `*.log`、`out/`、`node_modules/`、profile、`_osf.json`、`.certs/`、`_particles-test*`。
8. **敏感字符串与体积检查**：
   ```powershell
   git grep -n -I -E 'D:/za|E:\\|BaiduNetdisk|C:/Users|ghp_|github_pat_|sk-[A-Za-z0-9]{12,}|BEGIN [A-Z ]*PRIVATE KEY'
   git ls-files | ForEach-Object { $f = Get-Item $_; [PSCustomObject]@{ Size = $f.Length; Path = $_ } } |
     Sort-Object Size -Descending | Select-Object -First 15
   ```
   前一条应无输出（或仅有公共文档中的示例）；后一条用于发现意外的大文件。
9. **本地验证**：在全新 clone 上 `npm install`、`npm start`；验证控制台与粒子库可打开；按
   `LIVE2D_SETUP.md` 放好本地 Live2D 文件后再验证 Live2D 页。确认缺少 Live2D 文件时页面给出
   清晰错误而不是静默失败。
10. **需要维护者确认的许可事项**：见第 10 节；确认后再公开发布。

## 10. 需要维护者确认的事项

- **Live2D 许可定位**：MOS 可以加载任意模型，可能落入 Live2D 的 "Expandable Application" 定义。
  该类应用即使对个人 / 小规模企业也需要事先申请与特别出版许可。请确认公开仓库、演示页面、
  宣传截图或未来打包发布是否涉及 Live2D 的出版 / 扩张应用规则；不确定时直接询问 Live2D。
- **Live2D 截图的公开性**：即使模型文件不提交，README / 社交平台上的效果截图仍可能使用
  Live2D 示例或私有模型；使用官方示例时需遵守示例数据条款与版权声明要求，私有模型需取得作者许可。
- **测试素材来源**：`face1.jpg`、`fusion.jpg`、`hand2.jpg`、`twofaces.jpg`、`clip.mp4` 的授权与
  肖像权/商标问题；现已随 `test/assets/` 排除。如未来单独公开或用于 README 截图，需先确认授权与
  来源记录。
- **应用图标**：确认 `assets/icon.*` 为原创或已获授权。
- **版权人字符串**：`LICENSE` 中的 "MOS contributors" 是否满足维护者预期；商业主体可改为正式名称。
- **MediaPipe 指标说明**：确认 vendored 版本是否发送指标，并在 README / 隐私说明中准确披露。
- **`package-lock.json` 的 registry**：是否用官方 npm 源重新生成，避免绑定镜像站。

## 11. 相关文档与链接

- `LICENSE`、`THIRD_PARTY_NOTICES.md`
- `docs/LIVE2D_SETUP.md`
- Live2D Cubism SDK for Web：<https://www.live2d.com/en/sdk/download/web/>
- Live2D 示例数据：<https://www.live2d.com/en/learn/sample/>
- Live2D 许可协议：
  - Proprietary Software：<https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html>
  - Open Software：<https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html>
  - Free Material：<https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html>
  - Sample Data Terms：<https://www.live2d.com/en/learn/sample/model-terms/>
  - Expandable Applications：<https://www.live2d.com/en/sdk/license/expandable/>
- MediaPipe：<https://github.com/google-ai-edge/mediapipe>
- pixi-live2d-display：<https://github.com/guansss/pixi-live2d-display>
- Kalidokit：<https://github.com/yeemachine/kalidokit>
