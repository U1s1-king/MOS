# MOS · Motion Studio

**MOS** 是一个本地运行的动态捕捉工作台：用摄像头捕捉手和脸，默认作为**空气鼠标**控制整台电脑；也可以驱动 **Live2D** 模型，或者打开独立的**粒子库**玩内置粒子效果。界面只保留三个页面：**控制台 / Live2D / 粒子库**。摄像头可以用电脑本地摄像头，也可以用**手机无线摄像头（局域网）**——手机和电脑在同一 Wi-Fi 下扫码，通过 WebRTC 点对点把画面送到 MOS，不经过云端。摄像头画面与麦克风音频都在本机处理、不上传；MediaPipe 等第三方运行库可能按其隐私声明上报性能 / 使用指标，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

开源仓库：[U1s1-king/MOS](https://github.com/U1s1-king/MOS)（MIT；Live2D 运行时与模型不随仓库分发，见下）。

- 手势 / 面部 / 手势+面部三种捕捉模式，按模式独立 Worker，切换即释放旧模型。
- 默认空气鼠标：食指移动系统鼠标、捏合单击 / 拖动、快速两次双击；左右手都能指向并接管。
- **全局指向环**：系统级、点击穿透的屏幕悬浮圆环；鼠标 / 指向在整块屏幕跟随系统光标，显示移动、悬停、按压、点击涟漪。页面隐藏 / 最小化后仍然可见，可继续操作其他程序；在应用内指向按钮还有悬停高亮 + 停留 0.8 秒点击。
- 窗口最小化、被其他程序盖住或切到其他标签页时，只要手还在摄像头画面内，检测与空气鼠标仍可后台继续。
- **手机无线摄像头（局域网）**：单手机、局域网、WebRTC、二维码配对；支持前后摄像头切换、自签名 HTTPS、断线提示；画面复用现有手势 / 面部 / 后台管线。
- **无障碍沟通**：顶栏“无障碍”按钮打开工作台——手语 / 口型自定义词库（录 5 次即可识别，可导入导出）、语音转文字（本机 Windows 语音离线识别 / 浏览器语音）、中文 ↔ English 翻译（离线短语库 + 可选在线翻译）、**语音操控电脑**（打开应用、搜索、输入文字、编辑按键、锁屏、音量等白名单命令）。
- Live2D：本地加载 moc2 / moc3 模型，自动发现模型参数与范围并生成映射，ARKit 52 表情 + 头部姿态驱动；支持麦克风口型、VMC/OSC、OBS 透明输出。
- 粒子库：6 种内置 WebGL 粒子效果，支持**鼠标 / 触摸**，也能开启**手势 / 面部捕捉互动**（双手指尖、捏合爆发、张嘴冲击波、微笑 / 眨眼、面部柔光）；独立模块按需加载，离开页面立即停止并释放，不拖累控制台和 Live2D。
- 无边框 Windows 桌面外壳（WebView2），窗口按钮、拖动、最大化 / 还原、应用图标都已集成；同时支持浏览器运行。
- 无 emoji，本机推理；摄像头画面与麦克风音频不上传（第三方运行库的指标上报说明见第三方声明）。

| 控制台 | 粒子库 |
| --- | --- |
| ![MOS 控制台](docs/screenshots/01-main.png) | ![粒子库](docs/screenshots/02-particles.png) |

| 双手指向（两个独立光标） | 首次引导与摄像头选择 |
| --- | --- |
| ![双手指向](docs/screenshots/03-two-hand.png) | ![引导页](docs/screenshots/04-onboarding.png) |

| 手机无线摄像头（局域网）配对 | 手机摄像头捕捉（WebRTC 局域网） |
| --- | --- |
| ![手机摄像头配对](docs/screenshots/05-remote-pairing.png) | ![手机摄像头捕捉](docs/screenshots/06-remote-capture.png) |

| 粒子库：手 / 脸互动 | 粒子库：页面内开启互动捕捉 |
| --- | --- |
| ![粒子互动](docs/screenshots/08-particles-interaction.png) | ![粒子捕捉互动](docs/screenshots/09-particles-capture.png) |

| 无障碍沟通：手语词库 | 无障碍沟通：口型 + 语音辅助 |
| --- | --- |
| ![无障碍手语](docs/screenshots/10-a11y-sign.png) | ![无障碍口型](docs/screenshots/11-a11y-lip.png) |

![无障碍沟通：语音转写、命令与语音控电脑](docs/screenshots/12-a11y-voice.png)

![全局指向环：页面外 / 任务栏上仍跟随系统光标](docs/screenshots/07-global-ring.png)

> 截图在仓库的 `docs/screenshots/` 下（配对截图的二维码与地址为脱敏占位）；日常运行截图写入 `test/shots/`（不提交）。Live2D 模型受其素材许可约束，仓库不附模型截图；Live2D 页面与本地模型加载方式见 [docs/LIVE2D_SETUP.md](docs/LIVE2D_SETUP.md)。

## 特性速览

- **三个页面**：控制台（实时指标 / 使用提示）、Live2D、粒子库。旧的面部、双手、数字人（VRM）、翻页演示、离线、开源项目页已移除。
- **空气鼠标**：食指尖驱动系统鼠标；捏合点击 / 拖动 / 双击；支持两只手接管；支持窗口后台运行。
- **指向模式**：有本地桥 + 全局指向环时是系统级指向（系统光标 + 屏幕圆环 + 捏合点击 + 应用内悬停 / 停留点击）；无桥 / 关闭圆环时回退为应用内双光标。
- **全局指向环**：独立 Python 悬浮窗（Win32 Layered + 点击穿透），由本地桥按页面状态驱动；页面隐藏 / 最小化仍显示；OBS 透明模式下自动隐藏；可在右侧“显示”中关闭。
- **手机无线摄像头（局域网）**：相机下拉可选；二维码弹窗配对；单手机 WebRTC 直连；手机端前后摄切换；电脑端自动接入现有捕捉 / 后台 / Live2D 流程。
- **Live2D**：模型文件夹 / 拖入、示例 moc2 / moc3、动作组、表情、按模型参数与范围自动生成映射、跟随稳定性、麦克风口型、VMC / OSC、OBS 透明。
- **粒子库**：樱花 / 星河 / 极光 / 烟花 / 余烬 / 深海；密度、速度、配色、暂停；鼠标 / 触摸 + 手势 / 面部捕捉互动（最多两只手、捏合爆发、张嘴冲击波、面部柔光、微笑 / 眨眼）；页面内一键开启 / 停止互动；独立的 WebGL 模块。
- **无障碍沟通**：手语 / 口型自定义词库 + kNN 识别；离线 / 浏览器语音转写；中文 ↔ English 翻译（离线短语库 + 在线翻译默认开启、可关闭）；语音控电脑命令（白名单，不执行任意脚本）。详见 [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md)。
- **桌面外壳**：无边框 WebView2 + pywebview，隐藏控制台启动（VBS），关闭时清理自己启动的服务。
- **摄像头**：本地摄像头（权限 / 枚举 / 下拉选择 / 切换回退 / 持久化）+ 手机无线摄像头（局域网 WebRTC / 二维码）。

## 快速开始

环境要求：Windows 10/11、Node.js 18+、Python 3.10+（桌面外壳 / pywebview / 全局指向环；`setup:desktop` 会同时安装 pywebview 与 Pillow）。WebView2 Runtime 通常系统自带。手机无线摄像头还需要手机与电脑在同一局域网。

```bash
cd MOS
npm install
npm run setup:desktop     # 仅首次：安装 Python 的 pywebview + Pillow（全局指向环）；不需要可跳过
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
| `npm run setup:desktop` | 安装 pywebview + Pillow（悬浮圆环绘制） |
| `npm run test` | 核心自动化测试（见“测试”） |
| `npm run test:all` | 完整自动化测试（含 Live2D、粒子库、桥与缓存） |
| `npm run test:overlay` | 全局指向 / 系统级指向测试（dry-run，不弹窗） |
| `npm run test:remote` | 手机无线摄像头（模拟手机端 WebRTC + UI 端到端） |
| `npm run test:accessibility` | 无障碍工作台：词库 kNN、翻译、语音命令 dry-run、摄像头与预设恢复 |
| `npm run test:voice` | 本地 SAPI 语音 sidecar（TTS WAV 离线测试）+ 桥语音 / 系统动作 dry-run |

**Live2D 运行时与模型不随仓库分发。** 新克隆的仓库需要按 [docs/LIVE2D_SETUP.md](docs/LIVE2D_SETUP.md) 在本地放入 Live2D Cubism Core、Live2D 框架 bundle 和模型；本地工作目录已有这些文件时，Live2D 页面可直接使用。仓库不包含任何私有 / 用户模型。

**无障碍沟通**无需额外模型下载：本地语音识别用 Windows 自带的 `System.Speech`（识别器取决于系统语言包，本机为中文 zh-CN；英文需安装 en-US 语音识别），手语 / 口型词库用本机 kNN，翻译离线用内置短语库；在线翻译需联网并会在开启时把文本发给第三方（可关闭）。

## 三个页面

### 控制台

实时显示当前驱动、推理后端、手势、捏合值、脸数、张嘴、手数；下方是空气鼠标、双手、后台、Live2D、粒子库的操作提示。无摄像头也可以进入控制台并查看提示。

### Live2D

- 进入页面自动确保面部捕捉：手势模式会升级为“手势+面部”，面部模式保持；没有摄像头时只播放待机动作。
- 选择模型文件夹 / 拖入文件夹（`.model3.json` 或 `.model.json`），或使用示例 moc2 / moc3（需要本地示例模型，见 setup 文档）。
- **自动生成映射**：每次加载模型都读取模型自己的参数目录与范围，自动为 20 个语义角色（头部角度 X/Y/Z、左右眼开合、嘴张 / 嘴形、左右眉 Y / 眉形、左右眼笑、眼球 X/Y、身体 X/Y/Z、呼吸、脸颊）挑选最合适的参数并适配范围，不逐模型硬编码：
  - moc3 读取 core 参数 ID / 最小值 / 最大值 / 默认值；moc2 枚举模型参数并探测标准 `PARAM_*`（含 `PARAM_EYE_*_SMILE` 等动作引用型参数）；`cdi3` 名称（中 / 日 / 英关键词）、模型 `Groups`（EyeBlink / LipSync 优先）、别名（`ParamTere`、`PARAM_BODY_X`、`PARAM_MOUTH_FORM_01` 等）共同参与匹配，有界参数优先，自动避开无范围旧参数 / 空参数。
  - 按角色适配：角度 / 身体角度在 ±1 归一化模型上按名义 ±30° / ±10° 映射，否则按度限幅；eyeOpen 闭眼=0、睁眼=模型默认值；嘴张 / 眼笑 / 脸红 / 呼吸以范围内 0 点为锚；嘴形 / 眉 / 视线双向映射到 min/max；目标先适配再限幅，One-Euro 后再次限幅。
  - 状态栏会显示“自动映射 20 个参数（模型参数 42 / 58）”；`window.__demo.live2d.instance.mappingDebug` 提供 `fit`、`targets`、`values`、`skipped`、`available` 等诊断。
- **捕捉与跟随**：ARKit 52 表情 + 头部姿态；Kalidokit 使用 landmarks 副本（不污染追踪 / 转头翻页路径）；镜像预览时自动处理 yaw / roll 方向，俯仰向上为正，角度限幅 ±44° / 34° / 34°，身体摆动取头部 0.35 / 0.3 倍。映射值在模型动作更新之后、保存参数之前写入，跟随期间接管自动眨眼 / 呼吸 / focus，避免 Haru 等待机动作把角度 / 嘴型覆盖；表情仍叠加在映射之后；人脸丢失时平滑回中，900ms 后释放给待机动作。麦克风模式只接管嘴型。
- 支持表情按钮、动作组、头 / 眼 / 嘴 / 眉 / 视线 / 身体摆动 / 呼吸 / 脸颊；动作组中未映射的手臂 / 身体仍可正常播放。
- 麦克风口型（音量驱动嘴型）、VMC / OSC 表情输出、OBS 透明输出均在右侧“输出与交互”中开关。
- Live2D 引擎离开页面后停止 ticker 与待机定时器，再次进入恢复；模型文件夹 Blob URL 在切换 / 销毁时回收。
- 验证：`test/auto-map.mjs` 断言 Haru（无 cdi3，42 参数）与 Shizuku（moc2，58 参数）20/20 角色适配、范围正确、读回误差 < 1e-6、嘴形 / 脸红 / 身体 / 眼笑选对参数；`test/live2d-follow.mjs` 对两个模型各做 8 秒真实跟随，`followed:true`。本机另有 cdi3（moc3）与 moc2 私有模型（不随仓库）验证 20/20 适配；详见 `docs/LIVE2D_SETUP.md`。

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
- 鼠标 / 触摸：移动扰动、点击爆发；空气鼠标移动系统光标时同样能直接扰动粒子。
- 性能：WebGL 渲染；粒子上限固定；DPR 上限 1.5；页面隐藏自动暂停；不使用外部贴图或第三方库；离开即销毁。
- OBS 透明模式下不加载粒子库。

#### 手势 / 面部互动

粒子库不再只认鼠标：进入粒子页后，右上角有 **“开启互动 · 手势 / 面部 / 手势+面部”** 控件（也可以直接点右侧捕捉模式）：

- **手部**（最多两只手，指向手优先）：
  - 食指指尖 → 粒子指针；第二只手（虚线小环）成为第二个吸引子，两只手可以同时拨动粒子；
  - 捏合（拇指 + 食指）→ 在指尖位置触发爆发 / 冲击波；
  - 与右侧“预设手势”互不影响：粒子输入始终生效；把预设切到“关闭”就只玩粒子、不移动系统鼠标。
- **面部**：
  - 鼻尖位置（叠加头部左右偏移）→ 柔光吸引点，画面会出现一圈面部光环；转头时光点跟着移动；
  - 张嘴（> 0.35 触发，回落到 0.22 以下复位；约 220ms 限频）→ 在面部位置触发爆发 / 冲击波；持续张嘴会继续爆发（樱花花瓣、极光光点、烟花火花、余烬、微气泡等）；
  - 微笑 → 暖金色闪光 / 光晕；眨眼 → 光环变暗并轻微脉冲；
  - 6 种效果（樱花 / 星河 / 极光 / 烟花 / 余烬 / 深海）都会响应手和脸的爆发与吸引：樱花被吹散、星河荡开引力涟漪、极光光带增强、烟花在脸前炸开、余烬火星四散、深海气泡与涟漪扩散。
- **互动控件**：
  - 未开启：显示“开启互动”和 手势 / 面部 / 手势+面部 三个按钮；点击会请求摄像头并按对应模式开始捕捉（当前摄像头是手机无线摄像头时也可以）；
  - 已开启：显示当前模式、实时“手 N / 脸 N”计数和“停止互动”；停止后清空手 / 脸指针、光环和爆发触发状态；
  - 不显示摄像头画面，只显示粒子与光环 / 圆环；离开粒子页会连同互动状态一起销毁，回来重新按需加载。
- 方向跟随右侧“镜像画面”开关：镜像时手 / 脸在画面里往左，粒子指针也往左。
- 注意：如果右侧预设保持“鼠标 / 指向”，手在玩粒子的同时也会移动系统光标 / 全局圆环；只想玩粒子就把预设切到“关闭”。手机无线摄像头也可以作为粒子互动输入源。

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
| 鼠标（默认，全电脑） | 食指驱动系统鼠标；左右手都能指向并接管；捏合=单击、捏住移动=拖动、快速两次=双击；可切换握拳左键；需要本地桥；开启“全局指向环”时屏幕跟随圆环（按压 / 点击有动画）；滑动与头部翻页暂停 |
| 标准 · 方向翻页 | 1 指 / 手掌按方向翻页；2 指切标签页；3 指切程序；头部翻页需打开开关 |
| 左右手分工 | 左手=上一，右手=下一；2 指 / 3 指分别切标签 / 程序；头部翻页需打开开关 |
| 仅翻页 | 只保留 1 指 / 手掌翻页；2 指 / 3 指不触发；头部翻页需打开开关 |
| 指向（系统级 + 悬浮圆环） | 有本地桥 + 全局指向环：食指尖驱动系统鼠标，屏幕显示圆环；捏合 = 点击；应用内悬停高亮、停留 0.8 秒点击；页面隐藏 / 最小化后仍可控制其他程序。无本地桥 / 关闭圆环时回退为应用内双光标 |
| 关闭 | 只检测，不产生手势动作 |

**“鼠标”与“指向”的区别**：两者在连接本地桥时都会驱动系统鼠标并显示全局圆环，页面隐藏 / 最小化后都可用。`鼠标` 面向“代替鼠标”：支持按住拖动、双击、双击吸附，适合日常操作 / 游戏；`指向` 面向“隔空点按”：以捏合点击为主，圆环更醒目，应用内按钮有悬停高亮和停留 0.8 秒自动点击，不做双击 / 拖动。没有本地桥或关闭“全局指向环”时，`指向` 自动回退成旧的**应用内双光标**（两只手各一个光标，只点应用内控件）。

### 全局指向环（屏幕悬浮）

“指向”的圆环不再只画在 MOS 页面里。桌面外壳 / 本地桥会在需要时拉起 `scripts/pointer_overlay.py`：一个 **Win32 置顶、逐像素透明、点击穿透、不抢焦点、不出现在任务栏** 的小悬浮窗，实时跟随系统光标，绘制：

- 移动：圆环随光标移动，带轻微拖尾与速度响应；
- 悬停：在应用内指向按钮时圆环外圈转动、加亮；页面隐藏 / 失焦时不做应用内 hover；
- 按压：捏合 / 按下时圆环收紧并填充；
- 点击：松开（或停留点击）时扩散涟漪。

页面通过本地桥 WS 发送状态（`{type:'overlay', action:'state', visible, pressed, hover, moving, style, clickSeq}`），桥转 UDP 给悬浮窗；隐藏时发 `hide`。因此**页面隐藏 / 窗口最小化 / 被其他程序盖住时圆环仍然显示**，配合系统鼠标 / 点击继续控制其他程序。`test/global-pointer.mjs` 用 dry-run 验证页面状态、悬停、按压、点击、停留点击、隐藏页继续发送与回退；`scripts/pointer_overlay.py` 用 Win32 Layered Window 绘制，需要 Python + Pillow（`npm run setup:desktop` 会安装）。

开关：右侧“显示 → 全局指向环（屏幕悬浮，页面隐藏也可见）”，默认开；关闭后 `指向` 回退应用内双光标，`鼠标` 不显示圆环。OBS 透明模式下自动隐藏。悬浮窗只负责**画面反馈**；外部应用没有统一的“可点击元素”接口：对系统手型光标（浏览器链接、常见按钮等）会识别为 hover 并显示旋转高亮弧，其他区域使用移动 / 按压 / 点击动画；应用内的悬停高亮与停留 0.8 秒点击保持完整。

### 单击 / 双击

- 正常按下 / 松开立即生效；只有 20ms 内的快速回弹（捏合值抖动）会被忽略，避免一次捏合出多次点击。
- 按下后约 13px 内的小抖动不发送拖动 `move`；超过死区才进入拖动。
- 双击：第一次点击后 560ms 内第二次按下、且手漂移不超过约 60px 时，先吸附回第一次点击位置再按下，保证落在 Windows 的双击矩形内；吸附本身不会被当成拖动。
- 真实系统验证：单击只产生一次按下 / 松开；手漂移后再次捏合，测试窗口收到 `DOUBLE` 且松开回到第一次点击位置；间隔 1 秒以上的两次单击保持为两次单击。
- 限制：仍受 Windows“双击速度”（默认约 500ms）约束；第二次按下太慢会被识别为两次单击。可调慢系统双击速度或捏合更快。`指向` 预设只做单击 / 停留点击，不做系统双击。

### 两只手

- **鼠标预设**：系统只有一个光标；两只手都能指向并接管。当前控制手保持稳定，另一只手明显移动（约 4px/帧）或捏合时接管；捏合时把系统光标带到该手食指尖位置再按下。
- **指向预设（系统级）**：同样只有一个系统光标；两只手都能指向并接管，谁移动 / 捏合谁接管当前光标。
- **回退模式（无本地桥 / 关闭全局指向环）**：`指向` 使用两只手各一个应用内光标，各自悬停、停留、捏合点击，可同时指向两个不同按钮。
- Windows 本身没有“两个系统鼠标光标”；需要两个独立光标请关闭“全局指向环”后使用应用内双光标回退。

### 后台运行

- 检测输入用主线程 `MediaStreamTrackProcessor` 轨道泵直接读摄像头轨道，再把帧交给 Worker 推理，不依赖页面 rAF。
- WebView2 窗口最小化 / 被其他程序覆盖、Chrome 切到其他标签页时，页面即使进入 `hidden`，检测与鼠标移动仍继续；状态显示“后台检测中”。
- **全局指向环在页面隐藏时继续显示**（鼠标 / 指向均可）；`指向` 在失焦 / 隐藏时不做应用内悬停高亮与停留点击，只保留系统光标移动 + 捏合点击 + 圆环移动 / 按压 / 点击动画。
- **前提**：手必须保持在摄像头画面内。手离开画面无法定位，光标停在最后位置并松开按键；把手放回即可继续。窗口 / 页面可以隐藏，手不能离开摄像头视野。
- 实测：WebView2 最小化后检测结果持续增长；最小化状态下空气鼠标真实发送 down/up，前台 Tk 测试窗口收到点击；Chrome 标签页隐藏时结果与 mouse-move 持续增加（`test/background-mouse.mjs`）。
- 游戏建议无边框窗口 / 窗口化全屏；独占全屏、管理员权限、raw input 或反作弊可能拦截合成鼠标事件，可尝试以管理员身份运行桌面外壳。

### 摄像头

- 右侧“摄像头”区块和首次引导页都有下拉框 + “请求 / 检测摄像头”按钮；点击后请求权限并枚举设备。
- 选择保存在 `localStorage`（`mocap.cameraId`）；设备不可用时回退默认摄像头并提示；捕捉中切换失败会尝试恢复原摄像头。
- 桌面外壳自动授权摄像头；普通 Chrome 首次会弹浏览器授权。
- 错误覆盖：未授权、无摄像头、被其他程序占用、设备不可用。
- **手机摄像头**：下拉框中直接提供**手机无线摄像头（局域网）**（应用内置，见下一节）；也可以继续使用系统虚拟摄像头（DroidCam / Iriun / Camo / 小米互联等）作为普通本地摄像头。

## 手机无线摄像头（局域网）

内置的局域网手机摄像头：**单手机 + 局域网 + WebRTC 点对点 + 二维码配对**，不需要装 App、不需要云服务 / STUN / TURN，也不会上传画面。

1. 右侧“摄像头”下拉选择 **手机无线摄像头（局域网）**（首次引导页的摄像头下拉同样可选）。
2. 自动弹出配对窗口，显示二维码与手机访问地址（`https://<电脑局域网 IP>:4174/remote?t=<一次性 token>`）。
3. 手机与电脑连接同一 Wi-Fi，扫码；首次会提示自签名证书不受信任，按提示选择“高级 → 继续访问”。然后允许使用摄像头。
4. 手机页显示预览并建立 WebRTC；电脑端提示“已连接”。点击“开启手势捕捉 / 开启面部捕捉 / 手势+面部”，手机画面接入现有轨道泵、Worker 推理、空气鼠标 / Live2D；也可以直接点手机页的“切换到前置 / 后置”。
5. 停止捕捉、取消配对或关闭手机页面会断开连接并停止捕捉；错误会保留在配对窗口里，可点“重新生成二维码”重试。配对窗口关闭后，可点摄像头区域的“显示配对二维码”重新打开。

细节与排障：

- **端口**：电脑静态页 `http://127.0.0.1:4173`；手机页 HTTPS `0.0.0.0:4174`（可用环境变量 `REMOTE_CAMERA_PORT` 修改；`REMOTE_CAMERA_BIND` 改绑定地址；`REMOTE_CAMERA_DISABLE=1` 关闭手机配对服务）。手机必须能访问电脑的局域网 IP（首次运行 Windows 防火墙请允许 Node.js 访问“专用网络”，或放行对应 TCP 端口）。
- **证书**：首次自动生成自签名证书，SAN 覆盖所有本机局域网 IPv4 + localhost + 主机名，保存在 `.certs/`（已 gitignore）；IP 变化会自动重建。证书只用于局域网加密，不要忽略公共 Wi-Fi 的证书警告。
- **配对安全**：一次性随机 token、短时有效（默认 5 分钟）、单手机会话、只监听局域网；信令只转发 SDP / ICE，媒体走 WebRTC P2P；不录制、不落盘、不上传。
- **断线与重连**：手机切后台 / 锁屏 / 离开 Wi-Fi 会断开；当前版本断开后停止捕捉并显示错误弹窗，需重新生成二维码（重新配对）；不会静默在后台重连。手机端支持 Wake Lock 尽量保持屏幕常亮。
- **浏览器**：以 Android Chrome 为主；iOS 需 Safari 14.3+，自签名证书下 WSS 可能被拦截，必要时先在手机上安装并信任证书，或改用 Android。手机页只支持局域网访问，不要暴露到公网。
- **路由器**：开启“AP 隔离 / 访客网络”时手机与电脑无法互访；改用同一主 Wi-Fi。
- **与本地摄像头切换**：捕捉中切回本地摄像头会停止手机轨道并打开本地设备；切手机失败会尽量恢复原摄像头；原摄像头就是手机时失败会停止捕捉并显示配对错误。
- **测试**：`test/remote-camera.mjs` 覆盖服务 / HTTPS / 二维码 / 配对 / WebRTC / 前后摄 / 单次 token / 断线 / 超时 / 降级（20 项）；`test/remote-ui.mjs` 覆盖真实 UI 流程（选择 → 弹窗 → 手机页 → 开始捕捉 → 手机断开 → 取消）。

## 无障碍沟通（手语 / 口型 / 语音 / 语音控电脑）

入口：**顶栏“无障碍”按钮**，或控制台页的“无障碍沟通：手语 · 口型 · 语音”卡片；`Esc` 或右上角关闭。打开工作台时会临时把预设切到“关闭”，避免手语 / 口型动作移动系统鼠标；关闭后恢复原预设。

完整说明、开源源码参考与扩展方式见 [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md)。

### 手语

- 开箱**不内置通用 CSL / ASL 词库**（没有真实手语者数据，不能拿规则假装通用翻译）；这里做的是**可训练的自定义手语词库**：
  1. 在“手语”标签输入一个词 / 短句，点“开启手势摄像头”（或直接“录入 5 次”会请求摄像头）；
  2. 保持该手语动作约 1 秒，系统自动采集 5 次手部特征（21 个关键点归一化 + 手指伸直 + 指尖距离，共 52 维）；
  3. 点“开始识别”，做动作后会稳定识别并写入右侧文字；同一个动作不会连续重复，换动作或手移开后可再次识别；也可直接点词库里的词手动追加；
  4. 可导出 / 导入词库 JSON（给同一个家庭 / 社群共用），词库存本机 `localStorage`。
- 识别是本地 kNN（无需联网、无模型下载）；适合“自己定义常用词”的辅助沟通；**句子级 CSL / ASL 翻译**需要训练数据集和模型，开源参考（Geo-Sign、sign.mt、sign-language-translator、WLASL / How2Sign / Uni-Sign 等）和接入建议见文档。

### 口型

- 通用“无声读唇成句”是研究级难题，不能靠嘴部几何可靠读任意句子；这里提供两条现实路径：
  - **自定义口型词库**：不出声，做出嘴型并保持约 1 秒，录 5 次（ARKit 嘴部 blendshape + 嘴部几何，共 17 维）；点“开始识别”后会基于嘴型识别词；实时显示“张嘴 / 唇宽 / 圆唇”和口型提示（闭唇 / 微张 / 大张 / 圆唇 / 扁唇）；
  - **语音辅助转写**：能发声时点“语音辅助转写”，说出的句子用语音识别转文字（比读唇准确得多）；口型指标同时显示。
- 通用 LipNet / VSDLM / AV-HuBERT 等开源模型需要特定数据集 / 大权重，未随仓库分发；参考与接入路径见文档。

### 语音转文字 + 语音控电脑

- **引擎**：
  - **本地 Windows 语音（离线）**：经本地桥启动 `scripts/voice_listen.ps1`，使用 Windows 自带的 `System.Speech` 语音识别（不联网、不下载模型）；需要系统已安装对应语言的语音识别器（当前开发机为 `zh-CN`；英文需要 Windows 安装 en-US 语音识别）。没有麦克风 / 想测试时，直接用下方“输入命令测试”输入框。
  - **浏览器语音（在线）**：Chrome / WebView2 的 Web Speech API，多语言但依赖浏览器在线服务；本地不可用时自动提示。
- **听写**：未匹配命令的语音会追加到右侧文字并（如开启）自动翻译；命令模式下也可关闭“非命令当文本”。
- **语音命令**（中文 / English，作用于当前前台窗口与系统）：
  - 打开应用：`打开浏览器` / `打开记事本` / `打开计算器` / `打开文件资源管理器` / `打开设置` / `打开相机` / `打开终端` / `打开画图` / `打开 VS Code`，或 `open notepad` 等；
  - 文字：`搜索 今天的天气`、`输入 你好世界`（用剪贴板粘贴到当前窗口）、`type hello`、`search weather`；
  - 按键：`回车 / 确认 / 发送`、`退格 / 删除`、`复制 / 粘贴 / 剪切 / 全选 / 撤销 / 保存`、`关闭窗口`、`切换窗口 / 下一个窗口 / 上一个窗口`、`下一个标签页 / 上一个标签页`；
  - 系统：`最小化所有窗口 / 显示桌面`、`锁屏`、`音量增大 / 音量减小 / 静音`、`停止语音`。
- **安全边界**：命令只能在白名单内执行（启动指定应用、打开 Bing 搜索、剪贴板粘贴文字、按键、锁屏、最小化、音量）；**不执行任意 shell / 脚本，不删除文件**；本地桥只监听 127.0.0.1；测试可传 `dryRun` 只验证不执行。语音识别与翻译不会修改系统设置。说“输入 / 搜索”前请确认当前前台窗口 / 内容。
- **低置信度保护**：本地 SAPI 对很短的口令可能识别不准；置信度低于约 25% 的命令**不会执行**（界面会提示重说或用输入框），避免误锁屏 / 误关闭窗口。
- 工作台保持打开、把 MOS 窗口最小化后，**本地 Windows 语音**仍能继续（本地桥与 PowerShell 识别器独立运行）；浏览器语音在隐藏页的行为取决于浏览器；关闭工作台或停止聆听会结束识别。

### 文字与翻译

- 右侧“文字与翻译”是共享输出：手语 / 口型 / 语音转写 / 手动输入都会汇入；可编辑、清空、复制、朗读（浏览器 TTS）。
- 方向：中文 → English / English → 中文；**内置短语库**（99 条常用无障碍沟通句 + 词表）可完全离线翻译，整句未覆盖时返回提示；
- **在线翻译**默认开启（可在右侧关闭）：经本机 `/translate` 代理请求 MyMemory；文本会发送到第三方翻译服务，需要联网；结果仅参考；关闭后只使用本地短语库 / 词表，不上传文本。
- 翻译服务只用于文本翻译；摄像头 / 麦克风媒体不会上传。正式医疗 / 法律 / 警务场景请使用专业翻译或持证手语翻译员。

## 无边框桌面外壳

- `start-global.bat` / `npm run global` 通过 `scripts/desktop_shell.vbs` 隐藏控制台启动 `scripts/desktop_shell.py`（WebView2 + pywebview），并自动启动静态服务与本地桥；关闭窗口时清理自己启动的子进程。
- 顶部栏是应用 UI：品牌、页面标题、摄像头芯片、状态、面板开关、最小化 / 最大化—还原 / 关闭按钮；带 `.pywebview-drag-region` 的品牌 / 标题 / 空白区可拖动窗口，双击空白区最大化 / 还原。
- 任务栏 / Alt+Tab 图标使用 `assets/icon.ico`（`SetCurrentProcessExplicitAppUserModelID` + `WM_SETICON`）。
- 全局指向环由本地桥按需拉起 `scripts/pointer_overlay.py`（Win32 Layered + UpdateLayeredWindow，Python + Pillow）；它只画圆环、不接收鼠标事件、不抢焦点，关闭窗口时桥会一起结束它。Python / Pillow 不可用时应用内指向仍可用，右侧会提示全局指向环需要本地桥与 Python 悬浮层。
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
│  ├─ remote-camera.js            手机无线摄像头 PC 端：配对 / 信令 / WebRTC / 重连状态
│  ├─ accessibility.js / .css     无障碍沟通：手语 / 口型词库、语音转写、翻译、语音控电脑
│  ├─ particles.js / particles.css 独立粒子库模块（懒加载，离开即销毁）
│  ├─ pages.js                    页面注册表（控制台 / Live2D / 粒子库）
│  └─ services/
│     ├─ feature-services.js      hand / face / fusion 模式元数据
│     ├─ vision-service.js        单功能 Worker 服务（load / unload / configure / detect）
│     └─ gesture-presets.js       6 种预设手势
├─ bridge/                        本地 WebSocket 桥（按键 / 系统鼠标 / VMC / OSC / 语音命令系统动作）
├─ remote/                        手机端配对页面（HTTPS 4174；WebRTC、前后摄、Wake Lock）
├─ scripts/                      无边框桌面外壳、VBS 启动器、Chrome 备用启动器、全局指向环悬浮窗、本地语音识别 sidecar
├─ models/                        MediaPipe 手势 / 面部模型（Apache-2.0）
├─ vendor/tasks-vision/           MediaPipe Tasks Vision 离线 wasm + bundle
├─ vendor/kalidokit.js            Kalidokit（MIT）小打包，仅 Live2D 头部姿态使用
├─ assets/                        应用图标
├─ docs/                          setup / 许可 / 开源说明 / 无障碍说明 / 截图
└─ test/                          Puppeteer 自动化、假摄像头视频（本地）、Live2D 例模型（本地）
```

- **按模式独立 Worker**：手势 / 面部各一个模型；手势+面部在同一个 Worker 内加载两个模型；切换或停止即 `unload()` 并终止旧 Worker。
- **轨道泵**：主线程 `MediaStreamTrackProcessor` → 缩放 → Worker 推理；不支持时回退 rAF 抓帧。
- **空气鼠标**：本地桥 `bridge/mouse.ps1`（持久 PowerShell，DPI aware）执行 `SetCursorPos` / `mouse_event`；主线程做手势、单击 / 双击吸附、双手接管；断线 / 切换 / 停止时兜底松开左键。
- **Live2D**：Cubism Core / framework 由本地提供；`live2d.js` 用 pixi-live2d-display 加载，自定义 One-Euro 平滑与自动映射；Kalidokit 只负责头部姿态解算。
- **粒子库**：主控只保留 `ensureParticleLibrary()` / `destroyParticleLibrary()` 与 `window.__demo.particles` 状态；模块内部全部自包含。
- **全局指向环**：页面 → 本地桥 WS（overlay 状态）→ UDP 8769 → Python 悬浮窗；Android/Chrome 无关，Windows 下由桥拉起；`test/global-pointer.mjs` 用 dry-run 验证状态机。
- **手机摄像头**：`server.mjs` 提供 `POST /remote-pair`、`GET /remote-info`、`GET /remote-qr` 与 WS `/remote-ws`（HTTP 4173 PC + HTTPS 4174 手机）；`remote/` 手机页作为 offerer，PC `src/remote-camera.js` 作为 answerer；PC 拿到 `MediaStream` 后走原有 `video.srcObject` + 轨道泵 + Worker。证书自动生成到 `.certs/`，`selfsigned` + `qrcode` 为仅有的新增依赖。
- **无障碍沟通**：`src/accessibility.js` 是独立工作台模块；手部 / 口部特征做成 52 / 17 维本地 kNN；语音经本地桥 `{type:'voice'}` 启动 `scripts/voice_listen.ps1`（Windows `System.Speech`，离线）或走浏览器 Web Speech；语音命令经 `{type:'system'}` 在 `bridge/system.ps1` 白名单执行（启动应用 / 搜索 / 剪贴板输入 / 锁屏 / 最小化 / 音量）或映射到按键动作；翻译经本机 `POST /translate` 代理（MyMemory，可选）或内置短语库。详情 [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md)。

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
node test/global-pointer.mjs      # 系统级指向 + 全局指向环状态：悬停 / 按压 / 点击 / 停留 / 隐藏页 / 回退
node test/mouse-os.mjs            # 系统鼠标预设（dry-run）
node test/real-swipe.mjs          # 真实 MediaPipe 动态手视频翻页
node test/camera-select.mjs       # 授权、枚举、选择持久化、切换回退
node test/particles.mjs           # 粒子库：懒加载、6 效果、切换、隐藏暂停、离开销毁
node test/particles-capture.mjs   # 粒子互动：合成手 / 脸驱动 6 效果爆发、页面内开启 / 停止捕捉、真实假摄像头
node test/features.mjs            # 三种模式 features / 卸载 / Live2D 自动升级
node test/camera-pages.mjs        # 假摄像头：手势 / 面部 Worker 与底图隐藏
node test/multiface.mjs           # 同框两张脸
node test/remote-camera.mjs       # 手机无线摄像头：服务 / HTTPS / 二维码 / 配对 / WebRTC / 前后摄 / 断线 / 降级
node test/remote-ui.mjs           # 手机无线摄像头 UI 端到端：选择 → 配对弹窗 → 手机页 → 开始捕捉 → 断开 / 取消
node test/accessibility.mjs       # 无障碍沟通：命令解析 / 离线翻译 / kNN、手语与口型录入识别、语音命令 dry-run、摄像头与预设恢复
node test/voice-sidecar.mjs      # 本地 SAPI 语音：TTS 生成 WAV → voice_listen.ps1 识别（不需要麦克风）
node test/voice-actions.mjs      # 桥 voice / system 协议 dry-run + 白名单 / 错误路径
node test/live2d.mjs              # Live2D moc3 + moc2 示例、自动映射 20 参数
node test/live2d-follow.mjs       # Haru / Shizuku 各 8 秒真实跟随（断言 followed / 容差）
node test/auto-map.mjs            # 自动映射 20/20、范围适配、读回一致、moc2 身体 / 脸红 / 眼笑 / 嘴形
node test/mic.mjs                 # 麦克风口型
node test/perf.mjs                # Live2D ticker 暂停 / Blob URL 回收
node test/output.mjs              # 本地桥 + VMC / OSC 首包
node test/cache.mjs               # 静态缓存 / ETag
node test/bridge-auto.mjs         # 页面默认连接本地桥
node test/bridge-gestures.mjs     # 手势 → 桥 → ack 端到端（dry-run）
```

## 开源与许可

**MOS 自己的代码采用标准 MIT 许可**，见 [LICENSE](LICENSE)（Copyright (c) 2026 U1s1-king）。用大白话说：可以自由使用、修改、商用、闭源分发，只要保留版权声明和许可文本；不提供任何担保。第三方组件、Live2D 素材不适用 MIT，各自遵守自己的许可。

- **第三方组件**：MediaPipe（Apache-2.0，保留 `LICENSE` + `NOTICE`）、Kalidokit（MIT）、`qrcode` / `selfsigned` / `ws` 等 npm 依赖、可选的本机 Python `pywebview` / `Pillow`、Windows `System.Speech` 语音识别；无障碍文档中列出的 Geo-Sign、sign.mt、LipNet、VSDLM、AV-HuBERT、Vosk、Argos Translate 等只是参考项目，未随仓库分发，各自遵守其许可。完整清单与版权信息见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- **不随仓库分发**：Live2D Cubism Core、Live2D 框架 bundle（`vendor/live2d*`）、Live2D 示例 / 用户模型、测试视频与图片（`test/assets/`）、`.certs/` 自签名证书、用户 profile / 日志。Live2D 的运行时、框架与模型受 Live2D 自己的许可约束，使用 / 再分发前请先确认；本地放置方式见 [docs/LIVE2D_SETUP.md](docs/LIVE2D_SETUP.md)。
- **手机摄像头**：单手机、局域网、WebRTC 点对点；不经过云端，不录制；配对 token 一次性；自签名证书只在本机局域网使用。
- **无障碍沟通**：手语 / 口型特征与词库只存本机；本地语音离线；在线翻译默认开启（文本发给 MyMemory，可关闭）；语音命令白名单执行、无任意 shell；详见 [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md)。
- **更多说明**：仓库包含 / 排除什么、商用与二次分发注意、常见问题，都写在 [docs/OPEN_SOURCE.md](docs/OPEN_SOURCE.md)。
- 克隆后 `npm install` 即可运行控制台、空气鼠标、全局指向环、手机无线摄像头、粒子库；Live2D 需按 setup 文档补本地运行时与模型。欢迎提 Issue / PR；请勿提交 Live2D 运行时 / 模型、私人模型、配对二维码、证书或任何密钥。

## 已知限制

- **手离开摄像头画面**无法追踪（光标停住、按键松开）；这是单摄像头方案的物理限制；后台运行的前提是手仍在画面内。
- **双击**受 Windows 双击速度约束；约 560ms / 60px 内做吸附，超过系统双击时间仍会变成两次单击。
- **两只手**在系统鼠标 / 系统级指向里是“都能接管”而非两个系统光标；真正的双光标只在关闭全局指向环 / 无本地桥时的应用内 `指向` 回退。
- **全局指向环**：外部程序没有统一的“可点击元素”接口，所以完整的悬停高亮 / 停留点击只在 MOS 应用内生效；外部程序通过手型光标识别部分 hover（链接 / 通用按钮），其余提供移动 / 按压 / 点击动画与捏合点击，不做外部停留点击。悬浮窗需要 Python + Pillow 与本地桥；不可用时应用内指向仍可用。OBS 透明模式下自动隐藏；全屏独占游戏可能覆盖悬浮层。
- **游戏兼容性**：独占全屏 / raw input / 反作弊 / 管理员权限可能拦截合成鼠标；优先窗口化或无边框全屏，必要时以管理员身份运行桌面外壳。
- **Live2D**：需要本地 Cubism Core / 框架 / 模型；自动映射覆盖 20 个常用面部 / 头部 / 身体摆动角色，不覆盖肩 / 手臂、eye form / tear / sweat 等模型专属参数；moc2 的参数目录在加载瞬间不完整，非标准参数依赖 `cdi3` 或标准名探测；映射期间动作（含 idle）对已映射角色的曲线会被覆盖，播放动作时未映射的身体 / 手臂仍会播放；表情代码块保留在映射之后叠加。
- **粒子库**：WebGL 不可用时显示降级提示；高密度 + 高分屏下仍可能占用较多 GPU；离开页面会自动释放资源。手势 / 面部互动需要摄像头（本地或手机无线摄像头）并开启捕捉；最多两只手，面部取第一张脸；张嘴触发带约 0.35 阈值与 220ms 限频；不显示摄像头画面，只显示粒子反馈；外部没有“手势 / 面部”输入时仍可用鼠标 / 触摸。
- **手机无线摄像头（局域网）**：仅支持单手机、同一局域网、WebRTC P2P；需要手机信任本机自签名证书；手机切后台 / 锁屏 / 离开 Wi-Fi 会断开，当前需重新扫码配对；不支持跨公网 / 多手机 / 中继；iOS Safari 对自签名 WSS 可能有限制。手机与电脑之间不经过云端。
- **无障碍沟通**：手语 / 口型是**自定义词库（kNN）+ 词级识别**，只认录过的词，不做句级手语语法翻译；通用 CSL / ASL 句子翻译和通用无声读唇需要训练数据集与大模型，未内置，见 [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md)。本地语音依赖 Windows 已装识别器（本机 zh-CN；英文需装 en-US 语音识别）；浏览器语音依赖网络；语音命令可能误识别，先确认前台窗口；输入命令会覆盖剪贴板；不执行任意 shell / 不删文件。在线翻译默认开启（可关闭），文本会发给 MyMemory；离线短语库覆盖有限；翻译仅供参考，高风险场景请用专业翻译。
- **无边框外壳**：仅 Windows；当前从源码运行，不含 exe 安装包；Chrome 备用方案无自定义窗口按钮。
- **Live2D / 媒体素材**：本仓库不附带官方模型与用户模型；测试中 Live2D 相关项需按 setup 文档准备素材。

## 致谢与参考

- MediaPipe Tasks Vision（Apache-2.0）：手势 / 面部 / 表情。
- pixi.js、pixi-live2d-display（MIT）：Live2D 渲染。
- Kalidokit（MIT）：Live2D 头部姿态解算。
- Live2D Cubism Core / Cubism Framework：Live2D 公司的专有 / 开放软件许可；本地使用时请遵守其许可。
- pywebview（BSD-3-Clause）+ Microsoft WebView2 Runtime：无边框桌面外壳。
- qrcode（MIT）、selfsigned（MIT）：手机无线摄像头的二维码与局域网自签名 HTTPS。
- Pillow（HPND）：全局指向环悬浮窗绘制（本机 Python 安装，不随仓库分发）。
- WebRTC（W3C / IETF）：手机与电脑局域网点对点视频；Python + Win32 Layered Window：屏幕级点击穿透圆环。
- Windows `System.Speech`（SAPI）：本地中文 / 英文语音识别；浏览器 Web Speech API：可选在线语音；MyMemory：可选在线翻译服务；无障碍开源参考项目见 [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md)。
- 界面风格参考 [U1s1-king/king.github.io](https://github.com/U1s1-king/king.github.io) 的粉白配色、衬线标题与圆角卡片，未复制其代码。
- 感谢所有开源动捕 / 虚拟形象项目的探索；MOS 的页面已精简为控制台、Live2D 与粒子库。
