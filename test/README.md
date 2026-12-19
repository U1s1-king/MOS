# MOS 测试说明

先启动本地服务（会自动拉起 8765 本地桥）：

```bash
npm start
# 另一个终端
npm run test        # 核心用例
npm run test:all    # 完整用例（含 Live2D、粒子库、桥、缓存）
```

测试使用 `puppeteer-core` 驱动本机 Chrome；默认路径为
`C:/Program Files/Google/Chrome/Application/chrome.exe`，可通过环境变量
`CHROME_PATH` 指定其他位置。

## 本地素材（不随仓库分发）

`test/assets/` 整个目录被 `.gitignore` 忽略，原因是体积大、包含第三方 / 私有素材、
来源与授权不适合随仓库再分发。要跑完整测试，请在本机准备：

| 路径 | 用途 | 测试 |
| --- | --- | --- |
| `test/assets/fusion.y4m` | 人脸 + 手（640×360 假摄像头） | features / camera-pages / output |
| `test/assets/hand2.y4m` | 静态手部；`hand-swipe.y4m` 为动态指向手 | camera-select / background-mouse / real-swipe |
| `test/assets/face1.y4m` | 单脸 | auto-map / live2d-follow / mic / perf |
| `test/assets/twofaces.y4m` | 两张脸 | multiface |
| `test/assets/live2d/haru/` | 官方示例 moc3（`haru_greeter_t03.model3.json`） | live2d / auto-map / live2d-follow / mic / perf |
| `test/assets/live2d/shizuku/` | 官方示例 moc2（`shizuku.model.json`） | live2d / auto-map / perf |

Live2D 相关用例还需要按 [docs/LIVE2D_SETUP.md](../docs/LIVE2D_SETUP.md) 在本机准备
Live2D Cubism Core、`vendor/live2d4.js`、`vendor/live2d2.js`；这些文件已被 `.gitignore`
排除，不会提交。素材缺失时相应测试会失败或报错，这是预期行为，不是应用功能故障。

## 测试文件

- UI / 交互：`app.mjs`、`sidebar.mjs`、`control.mjs`、`gesture-presets.mjs`、
  `interaction-defaults.mjs`、`click-quality.mjs`、`two-hand.mjs`、`background-mouse.mjs`、
  `pointer.mjs`、`mouse-os.mjs`、`media-preset.mjs`、`wake-gesture.mjs`
  （默认预设为双手应用内指向；`interaction-defaults` 覆盖双手双光标、悬停 / 捏合、边缘扩展、
  “系统”/“鼠标”切换与旧预设迁移；`pointer` 覆盖右侧边缘按钮可达；`media-preset` 覆盖影音手势 → 媒体 / 音量 dry-run、按住不连发、侧栏 7 张“手势 → 动作”对照卡与无技术术语；
  `wake-gesture` 覆盖张掌 + 食指下指的纯函数与浏览器端切换 / 驻留 / 防重复 / 错误姿态 / 开关持久化）
- 摄像头 / 模型：`camera-select.mjs`、`camera-pages.mjs`、`real-swipe.mjs`、`features.mjs`、
  `multiface.mjs`
- Live2D：`live2d.mjs`、`live2d-follow.mjs`、`live2d-interactions.mjs`、`live2d-zoom.mjs`、`live2d-library.mjs`、`auto-map.mjs`、`mic.mjs`、`perf.mjs`
  （`auto-map` 现在断言 20/20 角色映射、参数范围与读回一致，并覆盖自定义 / 通用 / blink 别名与无范围弱映射提示；`live2d-zoom` 在 1.5 倍 DPR 下验证画布渲染分辨率、滚轮锚点缩放、50%–600% 边界、按钮 / 滑条 / 键盘 / 拖动 / 双击复位与 moc2 + moc3；`live2d-follow` 对 Haru 与
  Shizuku 各做 8 秒真实跟随并断言 `followed:true`；`live2d-interactions` 不需要摄像头 / y4m，
  验证语义表情标签、鼠标看向、点击命中摸头 / 戳脸 / 戳身体、长按抚摸、拖动与双击复位、
  自动待机动作 / 随机表情、待机表演开关与 moc2 + moc3 兼容；`live2d-library` 不需要摄像头 / y4m，
  纯 Node 单元覆盖总文件夹递归扫描 / 跳过目录 / 坏 JSON / 按模型引用收集文件（含跨目录音效）/ 目录句柄读取，
  浏览器 E2E 覆盖一个文件夹列出全部模型、切换 / 搜索 / 移除、模拟 `showDirectoryPicker` 走目录句柄加载、
  重复选择去重、IndexedDB 文件夹恢复与空文件夹状态、示例自动恢复和显式参数优先；另覆盖裸
  `model.json` 识别、中文 / 空格路径 ASCII 重映射，以及无命中区域 / 无 tap 动作模型的点击兜底；还覆盖
  应用内文件夹浏览器（粘贴路径 / 进子目录 / 返回 / 错误路径 / 选择当前文件夹 / 刷新后按路径恢复）与本机 API
  （列目录 / 扫描 / token 读文件 / 越界拒绝）；两者需要
  `test/assets/live2d/{haru,shizuku}`，私有模型不在测试中引用）
- 输出 / 服务：`output.mjs`、`cache.mjs`、`bridge-auto.mjs`、`bridge-gestures.mjs`
- 全局指向 / 悬浮圆环：`global-pointer.mjs`（`preset=system` + `overlay=1` + `bridgeDry=1` 驱动系统指向状态机，
  不移动真实光标、不弹悬浮窗；真实悬浮窗由 `scripts/pointer_overlay.py` 与 bridge 单独验证）、
  `system-dwell.mjs`（系统指针第一帧残差、圆环中心 = 食指尖、中心 1:1 / 边缘加速、页面隐藏时任意软件
  悬停 1.6 秒自动 click / 进度弧 / 不连点 / 移动重计时 / 应用内 0.8 秒不叠加）
- 手机无线摄像头：`remote-camera.mjs`（服务 / HTTPS / 二维码 / 信令 / WebRTC / 前后摄 / 断线 /
  超时 / 降级，需 4173 + 4174 服务与假摄像头 `hand2.y4m`）、`remote-ui.mjs`（真实 UI 流程：
  选择 → 配对弹窗 → 多网卡切换 → 手机页 → 开始捕捉 → 手机断开 → 取消）、`remote-mdns.mjs`
  （用连接本机局域网 IP 的 WSS 客户端验证手机 / 电脑 `.local` mDNS 候选重写为局域网 IP；无 LAN IPv4 时自动跳过）
- 无障碍沟通：`accessibility.mjs`（命令解析 / 云端规划与手语结果解析 / WAV 编码 / 离线翻译 / 手部与口型特征 kNN / 内置手势与口型音节单测；浏览器端
  内置 7 个手势词 + 40 常用词卡、数字兜底、大字模式、自定义词优先、合成手 / 脸录入词库、离线互译、
  语音命令经桥 dry-run、真实假摄像头开启 / 关闭与预设恢复；需要 `test/assets/fusion.y4m` 与 4173 + 8765 服务）、`ai-cloud.mjs`（mock OpenAI 兼容上游验证 /api/ai 代理、云端语音 WAV、云端指令规划 dry-run、云端手语 6 帧；用 TTS + Chrome fake audio 验证真实录音 → VAD → WAV → 代理 → mock ASR → 命令，不调用真实云 / 不需要 Key）、`voice-sidecar.mjs`（SAPI 离线回退：用 TTS 生成临时 WAV 测试 `voice_listen.ps1`，不需要麦克风）、`voice-actions.mjs`（桥的 `voice` / `system` 协议 dry-run：包含 launchApp / openSite / fileSearch / screenshot / 窗口按键；不真的打开应用 / 锁屏 / 输入）
- 响应 / 内存：`latency.mjs`（融合模式面部每 2 帧抽样、空气鼠标一步跟随残差、2× DPI 下叠加层
  DPR 1.5、窗口隐藏释放画布、Worker 两轮加载 / 停止后的堆增长；需要 `test/assets/fusion.y4m` 与 4173 服务）
  、`media-latency.mjs`（仅 Windows：旧路径每次 spawn `system.ps1` 对比常驻鼠标助手 ping 热路径；
  验证 `warm` 后 PowerShell / Python 圆环进程存在并占内存，`release` / `shutdown` 后退出且无残留；需要 8765 bridge）
- 粒子库：`particles.mjs`（懒加载、9 种效果、密度 / 暂停、离开销毁、再次进入）、
  `particles-interactions.mjs`（鼠标跟手：隐藏原生指针、光环中心 / 粒子吸引子 / 事件坐标重合且同帧；
  单击、双击大爆发、右键冲击波、按住拖动轨迹爆发、滚轮切换效果）、
  `particles-capture.mjs`（手 / 脸互动：合成输入驱动 9 种效果爆发、最多两只手、面部光环 /
  张嘴 / 微笑；粒子页内“开启互动”按钮 → 假摄像头 fusion → 手脸计数 / 停止互动；需要
  `test/assets/fusion.y4m`）
- 仓库：`no-emoji.mjs`

测试产生的截图 / 日志写入 `test/shots/` 与仓库根目录日志，均已被忽略。

## 手机摄像头测试说明

- `remote-camera.mjs` 与 `remote-ui.mjs` 需要 `npm start` 正在运行（HTTP 4173 + HTTPS 4174），
  并使用 `--ignore-certificate-errors` 与假摄像头；手机端用第二个 headless 页面模拟。
- 测试不要求真实手机；真实手机需与电脑同一 Wi-Fi 并信任自签名证书。
- 全局指向环测试不启动真实 Python 悬浮窗；真实运行需要 Python + Pillow
  （`npm run setup:desktop`）与本地桥。
- 语音测试不需要真实麦克风 / 云端 Key：`accessibility.mjs` 用 `bridgeDry=1` 跑命令；`ai-cloud.mjs` 用本机 mock 上游 + Chrome fake audio（TTS WAV 补静音）；`voice-sidecar.mjs` 用 Windows TTS 生成 WAV 测本地 SAPI 回退。`ai-cloud.mjs` 的假音频分支在无 zh-CN TTS 时自动跳过；`voice-sidecar.mjs` 需要 zh-CN SAPI 识别器与 Huihui TTS；`voice-actions.mjs` 在无音频设备时会跳过真实麦克风联调，只跑 dry-run / 协议 / sidecar 生命周期。真实云端识别准确率 / 延迟 / 计费必须由用户用自己的 Key 实测。
- 在线翻译默认开启（会发给 MyMemory）；`accessibility.mjs` 关闭在线翻译以用内置短语库做确定性
  断言。想手动验证在线翻译：`POST /translate {text:'你好',from:'zh-CN',to:'en-US'}`。
