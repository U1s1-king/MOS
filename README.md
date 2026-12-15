# MOS · Motion Studio

**MOS** 是一个本地运行的动态捕捉工作台：用摄像头捕捉手和脸，默认作为**空气鼠标**控制整台电脑；也可以驱动 **Live2D** 模型，或者打开独立的**粒子库**玩内置粒子效果。界面只保留三个页面：**控制台 / Live2D / 粒子库**。摄像头画面与麦克风音频都在本机处理、不上传；MediaPipe 等第三方运行库可能按其隐私声明上报性能 / 使用指标，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

开源仓库：[U1s1-king/MOS](https://github.com/U1s1-king/MOS)（MIT；Live2D 运行时与模型不随仓库分发，见下）。

- 手势 / 面部 / 手势+面部三种捕捉模式，按模式独立 Worker，切换即释放旧模型。
- 默认空气鼠标：食指移动系统鼠标、捏合单击 / 拖动、快速两次双击；左右手都能指向并接管。
- 窗口最小化、被其他程序盖住或切到其他标签页时，只要手还在摄像头画面内，检测与空气鼠标仍可后台继续。
- Live2D：本地加载 moc2 / moc3 模型，ARKit 52 表情自动映射，支持麦克风口型、VMC/OSC、OBS 透明输出。
- 粒子库：6 种内置 WebGL 粒子效果，**独立模块按需加载，离开页面立即停止并释放**，不拖累控制台和 Live2D。
- 无边框 Windows 桌面外壳（WebView2），窗口按钮、拖动、最大化 / 还原、应用图标都已集成；同时支持浏览器运行。
- 无 emoji，本机推理；摄像头画面与麦克风音频不上传（第三方运行库的指标上报说明见第三方声明）。

| 控制台 | 粒子库 |
| --- | --- |
| ![MOS 控制台](docs/screenshots/01-main.png) | ![粒子库](docs/screenshots/02-particles.png) |

| 双手指向（两个独立光标） | 首次引导与摄像头选择 |
| --- | --- |
| ![双手指向](docs/screenshots/03-two-hand.png) | ![引导页](docs/screenshots/04-onboarding.png) |

> 截图在仓库的 `docs/screenshots/` 下；日常运行截图写入 `test/shots/`（不提交）。Live2D 模型受其素材许可约束，仓库不附模型截图；Live2D 页面与本地模型加载方式见 [docs/LIVE2D_SETUP.md](docs/LIVE2D_SETUP.md)。

## 特性速览

- **三个页面**：控制台（实时指标 / 使用提示）、Live2D、粒子库。旧的面部、双手、数字人（VRM）、翻页演示、离线、开源项目页已移除。
- **空气鼠标**：食指尖驱动系统鼠标；捏合点击 / 拖动 / 双击；支持两只手接管；支持窗口后台运行。
- **指向模式**：应用内虚拟光标，最多两只手各一个光标；适合纯应用内点击；不控制系统鼠标。
- **Live2D**：文件夹选择 / 拖入、示例 moc2 / moc3、动作组、表情、自动参数映射、跟随稳定性、麦克风口型、VMC / OSC、OBS 透明。
- **粒子库**：樱花 / 星河 / 极光 / 烟花 / 余烬 / 深海；密度、速度、配色、暂停、鼠标 / 触摸互动；独立的 WebGL 模块。
- **桌面外壳**：无边框 WebView2 + pywebview，隐藏控制台启动（VBS），关闭时清理自己启动的服务。
- **摄像头**：页面内请求权限、枚举设备、下拉选择、切换与失败回退、持久化。

## 快速开始

环境要求：Windows 10/11、Node.js 18+、Python 3.10+（桌面外壳与 pywebview）。WebView2 Runtime 通常系统自带。

```bash
cd MOS
npm install
npm run setup:desktop     # 仅首次：安装 Python 的 pywebview；不需要桌面外壳可跳过
start-global.bat          # 双击或命令行：无边框桌面窗口（等价 npm run global）
```

只跑网页：

```bash
npm start                 # http://127.0.0.1:4173/，并自动拉起本地桥 8765
```

其他常用命令：

| 命令 | 作用 |
| --- | --- |
| `npm run desktop` | 带控制台的桌面外壳（调试日志） |
| `npm run global` | 通过 VBS 隐藏控制台启动无边框桌面窗口 |
| `npm run global:chrome` | Chrome 备用方案（系统标题栏，无边框窗口按钮隐藏） |
| `npm run bridge` | 单独启动本地桥（按键 / 系统鼠标 / VMC / OSC） |
| `npm run setup:desktop` | 安装 pywebview |
| `npm run test` | 核心自动化测试（见“测试”） |
| `npm run test:all` | 完整自动化测试（含 Live2D、粒子库、桥与缓存） |

**Live2D 运行时与模型不随仓库分发。** 新克隆的仓库需要按 [docs/LIVE2D_SETUP.md](docs/LIVE2D_SETUP.md) 在本地放入 Live2D Cubism Core、Live2D 框架 bundle 和模型；本地工作目录已有这些文件时，Live2D 页面可直接使用。仓库不包含任何私有 / 用户模型。

## 三个页面

### 控制台

实时显示当前驱动、推理后端、手势、捏合值、脸数、张嘴、手数；下方是空气鼠标、双手、后台、Live2D、粒子库的操作提示。无摄像头也可以进入控制台并查看提示。

### Live2D

- 进入页面自动确保面部捕捉：手势模式会升级为“手势+面部”，面部模式保持；没有摄像头时只播放待机动作。
- 选择模型文件夹 / 拖入文件夹（`.model3.json` 或 `.model.json`），或使用示例 moc2 / moc3（需要本地示例模型，见 setup 文档）。
- ARKit 52 表情 + 头部姿态自动映射到模型可用参数（从 cdi3 / Groups / 表情列表发现，不逐模型硬编码）；支持表情按钮、动作组、头 / 眼 / 嘴 / 眉 / 视线 / 身体摆动 / 呼吸 / 脸颊。
- 麦克风口型（音量驱动嘴型）、VMC / OSC 表情输出、OBS 透明输出均在右侧“输出与交互”中开关。
- Live2D 引擎离开页面后停止 ticker 与待机定时器，再次进入恢复；模型文件夹 Blob URL 在切换 / 销毁时回收。

### 粒子库

粒子库是一个**独立页面 + 独立模块**：只有进入页面时才 `import('./particles.js')`；离开页面、切到 OBS 透明模式或关闭窗口时立即 `destroy()`，停止 rAF、移除监听 / Observer、释放 WebGL buffer / program / 纹理并清空 DOM。

内置效果（`PARTICLE_EFFECTS`）：

| id | 名称 | 交互 |
| --- | --- | --- |
| `sakura` | 樱花 | 指针拂过卷起花瓣 |
| `galaxy` | 星河 | 指针形成引力井；点击荡开涟漪 |
| `aurora` | 极光 | 指针与点击扰动光带 |
| `fireworks` | 烟花 | 自动升空 + 点击任意位置绽放 |
| `embers` | 余烬 | 篝火火星，点击四散 |
| `bubbles` | 深海 | 气泡上浮，指尖晃动水光 |

- 控制：效果切换、密度（低 / 中 / 高，约 1200 / 3000 / 6000 粒子）、速度、配色（樱粉 / 星紫 / 极光 / 余烬 / 深海 / 月白）、暂停、FPS / 粒子数。
- 交互：普通鼠标移动 / 点击 / 触摸；空气鼠标移动系统光标时同样能直接扰动粒子。
- 性能：WebGL 渲染；粒子上限固定；DPR 上限 1.5；页面隐藏自动暂停；不使用外部贴图或第三方库；离开即销毁。
- OBS 透明模式下不加载粒子库。

## 交互与快捷键

| 动作 | 效果 |
| --- | --- |
| 默认：食指移动 / 捏合 | 系统鼠标移动 / 单击 / 按住拖动 / 双击；左右手都能接管 |
| 标准 / 左右手 / 仅翻页 | 1 指 / 手掌翻页、2 指切换浏览器标签、3 指切换程序（可选预设） |
| 头部左右扭 | 默认只驱动模型；打开“头部翻页”开关 + 翻页预设才切页 |
| 右侧“捕捉模式” | 手势 / 面部 / 手势+面部；切换即卸载旧 Worker |
| 右侧“停止捕捉” | 停止摄像头并卸载 Worker |
| 键盘 ← → / 数字键 1–3 | 切换控制台 / Live2D / 粒子库 |
| 键盘 H / F / S / R | 隐藏界面 / 全屏 / 截图 / 刷新当前页 |

**预设手势**（右侧）：

| 预设 | 映射 |
| --- | --- |
| 鼠标（默认，全电脑） | 食指驱动系统鼠标；左右手都能指向并接管；捏合=单击、捏住移动=拖动、快速两次=双击；可切换握拳左键；需要本地桥；滑动与头部翻页暂停 |
| 标准 · 方向翻页 | 1 指 / 手掌按方向翻页；2 指切标签页；3 指切程序；头部翻页需打开开关 |
| 左右手分工 | 左手=上一，右手=下一；2 指 / 3 指分别切标签 / 程序；头部翻页需打开开关 |
| 仅翻页 | 只保留 1 指 / 手掌翻页；2 指 / 3 指不触发；头部翻页需打开开关 |
| 指向（本应用内） | 两只手各一个应用内光标；悬停 0.8 秒或捏合点击；只点应用内控件，不控制系统鼠标 / 窗口外程序 |
| 关闭 | 只检测，不产生手势动作 |

**“鼠标”与“指向”的区别**：`鼠标` 控制整台电脑的系统鼠标，可最小化 / 后台运行、双击桌面图标、玩游戏；`指向` 只在 MOS 窗口内有效，是应用内双光标玩法。要脱离页面操控电脑，请用 `鼠标`。

### 单击 / 双击

- 正常按下 / 松开立即生效；只有 20ms 内的快速回弹（捏合值抖动）会被忽略，避免一次捏合出多次点击。
- 按下后约 13px 内的小抖动不发送拖动 `move`；超过死区才进入拖动。
- 双击：第一次点击后 560ms 内第二次按下、且手漂移不超过约 60px 时，先吸附回第一次点击位置再按下，保证落在 Windows 的双击矩形内；吸附本身不会被当成拖动。
- 真实系统验证：单击只产生一次按下 / 松开；手漂移后再次捏合，测试窗口收到 `DOUBLE` 且松开回到第一次点击位置；间隔 1 秒以上的两次单击保持为两次单击。
- 限制：仍受 Windows“双击速度”（默认约 500ms）约束；第二次按下太慢会被识别为两次单击。可调慢系统双击速度或捏合更快。`指向` 预设只做应用内单击，不做系统双击。

### 两只手

- **鼠标预设**：系统只有一个光标；两只手都能指向并接管。当前控制手保持稳定，另一只手明显移动（约 4px/帧）或捏合时接管；捏合时把系统光标带到该手食指尖位置再按下。
- **指向预设**：两只手各一个独立光标，各自悬停、停留、捏合点击，可同时指向两个不同按钮。
- Windows 本身没有“两个系统鼠标光标”；要两个独立光标请用应用内 `指向`。

### 后台运行

- 检测输入用主线程 `MediaStreamTrackProcessor` 轨道泵直接读摄像头轨道，再把帧交给 Worker 推理，不依赖页面 rAF。
- WebView2 窗口最小化 / 被其他程序覆盖、Chrome 切到其他标签页时，页面即使进入 `hidden`，检测与鼠标移动仍继续；状态显示“后台检测中”。
- **前提**：手必须保持在摄像头画面内。手离开画面无法定位，光标停在最后位置并松开按键；把手放回即可继续。窗口 / 页面可以隐藏，手不能离开摄像头视野。
- 实测：WebView2 最小化后检测结果持续增长；最小化状态下空气鼠标真实发送 down/up，前台 Tk 测试窗口收到点击；Chrome 标签页隐藏时结果与 mouse-move 持续增加（`test/background-mouse.mjs`）。
- 游戏建议无边框窗口 / 窗口化全屏；独占全屏、管理员权限、raw input 或反作弊可能拦截合成鼠标事件，可尝试以管理员身份运行桌面外壳。

### 摄像头

- 右侧“摄像头”区块和首次引导页都有下拉框 + “请求 / 检测摄像头”按钮；点击后请求权限并枚举设备。
- 选择保存在 `localStorage`（`mocap.cameraId`）；设备不可用时回退默认摄像头并提示；捕捉中切换失败会尝试恢复原摄像头。
- 桌面外壳自动授权摄像头；普通 Chrome 首次会弹浏览器授权。
- 错误覆盖：未授权、无摄像头、被其他程序占用、设备不可用。
- **手机摄像头**：目前可通过系统虚拟摄像头（DroidCam / Iriun / Camo / 小米互联等）作为普通摄像头出现在下拉框中，现有模式全部可用。应用内置的“手机无线摄像头（局域网）”尚未包含在本版本中，属于后续计划。

## 无边框桌面外壳

- `start-global.bat` / `npm run global` 通过 `scripts/desktop_shell.vbs` 隐藏控制台启动 `scripts/desktop_shell.py`（WebView2 + pywebview），并自动启动静态服务与本地桥；关闭窗口时清理自己启动的子进程。
- 顶部栏是应用 UI：品牌、页面标题、摄像头芯片、状态、面板开关、最小化 / 最大化—还原 / 关闭按钮；带 `.pywebview-drag-region` 的品牌 / 标题 / 空白区可拖动窗口，双击空白区最大化 / 还原。
- 任务栏 / Alt+Tab 图标使用 `assets/icon.ico`（`SetCurrentProcessExplicitAppUserModelID` + `WM_SETICON`）。
- 为什么不用 Electron：本机 Electron 45 / 33 连最小窗口都崩溃（`-2147483645` / `-1073741819`），已移除；WebView2 + pywebview 稳定。`pythonw` 启动会导致 WebView2 推理卡住，所以用 VBS 隐藏控制台启动 `python.exe`。
- Chrome 备用：`npm run global:chrome`（系统标题栏；窗口控制按钮隐藏）。
- 外壳是源码运行（不是 exe 安装包）；如需要独立 exe / 安装器，可继续加 PyInstaller 打包。

## 技术结构

```
MOS/
├─ index.html / styles.css        三页面、无边框标题栏、底部 Dock、右侧面板、引导
├─ src/
│  ├─ main.js                     主控：摄像头、轨道泵、空气鼠标、预设、Live2D、粒子库生命周期
│  ├─ tracking.js                 HandTracker / FaceTracker / 捏合与手指几何
│  ├─ vision-worker.js            推理 Worker（手势 / 多脸；输入由主线程泵送 ImageBitmap）
│  ├─ live2d.js                   Live2D moc2/moc3 舞台、自动参数映射、VMC / 麦克风驱动
│  ├─ particles.js / particles.css 独立粒子库模块（懒加载，离开即销毁）
│  ├─ pages.js                    页面注册表（控制台 / Live2D / 粒子库）
│  └─ services/
│     ├─ feature-services.js      hand / face / fusion 模式元数据
│     ├─ vision-service.js        单功能 Worker 服务（load / unload / configure / detect）
│     └─ gesture-presets.js       6 种预设手势
├─ bridge/                        本地 WebSocket 桥（按键 / 系统鼠标 / VMC / OSC）
├─ scripts/                       无边框桌面外壳、VBS 启动器、Chrome 备用启动器
├─ models/                        MediaPipe 手势 / 面部模型（Apache-2.0）
├─ vendor/tasks-vision/           MediaPipe Tasks Vision 离线 wasm + bundle
├─ vendor/kalidokit.js            Kalidokit（MIT）小打包，仅 Live2D 头部姿态使用
├─ assets/                        应用图标
├─ docs/                          setup / 许可 / 开源说明 / 截图
└─ test/                          Puppeteer 自动化、假摄像头视频（本地）、Live2D 例模型（本地）
```

- **按模式独立 Worker**：手势 / 面部各一个模型；手势+面部在同一个 Worker 内加载两个模型；切换或停止即 `unload()` 并终止旧 Worker。
- **轨道泵**：主线程 `MediaStreamTrackProcessor` → 缩放 → Worker 推理；不支持时回退 rAF 抓帧。
- **空气鼠标**：本地桥 `bridge/mouse.ps1`（持久 PowerShell，DPI aware）执行 `SetCursorPos` / `mouse_event`；主线程做手势、单击 / 双击吸附、双手接管；断线 / 切换 / 停止时兜底松开左键。
- **Live2D**：Cubism Core / framework 由本地提供；`live2d.js` 用 pixi-live2d-display 加载，自定义 One-Euro 平滑与自动映射；Kalidokit 只负责头部姿态解算。
- **粒子库**：主控只保留 `ensureParticleLibrary()` / `destroyParticleLibrary()` 与 `window.__demo.particles` 状态；模块内部全部自包含。

## 测试

前提：`npm start`（静态服务 4173，自动拉起桥 8765）。部分测试需要本地测试素材（`test/assets/*.y4m` 假摄像头视频、`test/assets/live2d/` 官方示例模型）；这些文件因体积 / 许可不随仓库分发，缺失时相关测试会失败。素材清单、前置条件与每个用例的说明见 [test/README.md](test/README.md)。完整列表：

```bash
node test/no-emoji.mjs            # 全仓库无 emoji
node test/app.mjs                 # 启动 / 页面切换 / 数字键 / 三页截图
node test/sidebar.mjs             # 标题栏、底部 3 页 Dock、面板开合、移动端
node test/control.mjs             # 合成手势：1 指翻页、2 指标签、3 指程序、手掌/四指分离
node test/gesture-presets.mjs     # 左右手分工、头部翻页开关、关闭预设、左右手反向
node test/interaction-defaults.mjs # 默认空气鼠标、头部默认不切页、旧 preset 迁移
node test/click-quality.mjs       # 抖动过滤、死区、拖动、双击吸附
node test/two-hand.mjs            # 指向双光标 + 鼠标左右手接管
node test/background-mouse.mjs    # 标签页隐藏时检测与鼠标继续
node test/pointer.mjs             # 应用内指向点击 / 停留 / 双光标
node test/mouse-os.mjs            # 系统鼠标预设（dry-run）
node test/real-swipe.mjs          # 真实 MediaPipe 动态手视频翻页
node test/camera-select.mjs       # 授权、枚举、选择持久化、切换回退
node test/particles.mjs           # 粒子库：懒加载、6 效果、切换、隐藏暂停、离开销毁
node test/features.mjs            # 三种模式 features / 卸载 / Live2D 自动升级
node test/camera-pages.mjs        # 假摄像头：手势 / 面部 Worker 与底图隐藏
node test/multiface.mjs           # 同框两张脸
node test/live2d.mjs              # Live2D moc3 + moc2 示例
node test/live2d-follow.mjs       # Live2D 8 秒跟随稳定性
node test/auto-map.mjs            # Live2D 自动映射、moc2 标准参数
node test/mic.mjs                 # 麦克风口型
node test/perf.mjs                # Live2D ticker 暂停 / Blob URL 回收
node test/output.mjs              # 本地桥 + VMC / OSC 首包
node test/cache.mjs               # 静态缓存 / ETag
node test/bridge-auto.mjs         # 页面默认连接本地桥
node test/bridge-gestures.mjs     # 手势 → 桥 → ack 端到端（dry-run）
```

## 开源与许可

- 本项目**代码**采用 MIT 许可，见 [LICENSE](LICENSE)。
- 第三方组件与资产的许可声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，开源仓库包含 / 排除的内容见 [docs/OPEN_SOURCE.md](docs/OPEN_SOURCE.md)。
- **不随仓库分发**：Live2D Cubism Core、Live2D 框架 bundle（`vendor/live2d*`）、Live2D 模型（含官方示例与用户模型）、测试视频（`.y4m` / `.mp4`）、用户 profile / 日志。Live2D 是 Live2D 公司的专有 / 开放软件许可资产，使用前请确认自己的 Live2D 许可；本地放置方式见 [docs/LIVE2D_SETUP.md](docs/LIVE2D_SETUP.md)。
- 测试素材、`test/shots/`、`node_modules/`、`.desktop-profile/` 等已在 `.gitignore` 中排除；克隆后 `npm install` 即可运行控制台、空气鼠标、粒子库与 Live2D（Live2D 需按 setup 文档补本地运行时与模型）。
- 欢迎提 Issue / PR；请勿提交私人模型、摄像头录像或任何密钥。

## 已知限制

- **手离开摄像头画面**无法追踪（光标停住、按键松开）；这是单摄像头方案的物理限制；后台运行的前提是手仍在画面内。
- **双击**受 Windows 双击速度约束；约 560ms / 60px 内做吸附，超过系统双击时间仍会变成两次单击。
- **两只手**在系统鼠标里是“都能接管”而非两个系统光标；真正的双光标只在应用内 `指向`。
- **游戏兼容性**：独占全屏 / raw input / 反作弊 / 管理员权限可能拦截合成鼠标；优先窗口化或无边框全屏，必要时以管理员身份运行桌面外壳。
- **Live2D**：需要本地 Cubism Core / 框架 / 模型；不同模型的表情范围与参数命名有差异，自动映射覆盖 20 个常用语义参数，不覆盖自定义参数；部分 moc2 依赖标准 `PARAM_*` 名。
- **粒子库**：WebGL 不可用时显示降级提示；高密度 + 高分屏下仍可能占用较多 GPU；离开页面会自动释放资源。
- **手机摄像头**：当前仅支持系统虚拟摄像头；内置局域网手机摄像头未包含在本版本。
- **无边框外壳**：仅 Windows；当前从源码运行，不含 exe 安装包；Chrome 备用方案无自定义窗口按钮。
- **Live2D / 媒体素材**：本仓库不附带官方模型与用户模型；测试中 Live2D 相关项需按 setup 文档准备素材。

## 致谢与参考

- MediaPipe Tasks Vision（Apache-2.0）：手势 / 面部 / 表情。
- pixi.js、pixi-live2d-display（MIT）：Live2D 渲染。
- Kalidokit（MIT）：Live2D 头部姿态解算。
- Live2D Cubism Core / Cubism Framework：Live2D 公司的专有 / 开放软件许可；本地使用时请遵守其许可。
- pywebview（BSD-3-Clause）+ Microsoft WebView2 Runtime：无边框桌面外壳。
- 界面风格参考 [U1s1-king/king.github.io](https://github.com/U1s1-king/king.github.io) 的粉白配色、衬线标题与圆角卡片，未复制其代码。
- 感谢所有开源动捕 / 虚拟形象项目的探索；MOS 的页面已精简为控制台、Live2D 与粒子库。
