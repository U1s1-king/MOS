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
  `pointer.mjs`、`mouse-os.mjs`
- 摄像头 / 模型：`camera-select.mjs`、`camera-pages.mjs`、`real-swipe.mjs`、`features.mjs`、
  `multiface.mjs`
- Live2D：`live2d.mjs`、`live2d-follow.mjs`、`auto-map.mjs`、`mic.mjs`、`perf.mjs`
- 输出 / 服务：`output.mjs`、`cache.mjs`、`bridge-auto.mjs`、`bridge-gestures.mjs`
- 粒子库：`particles.mjs`（懒加载、6 种效果、密度 / 暂停、离开销毁、再次进入）
- 仓库：`no-emoji.mjs`

测试产生的截图 / 日志写入 `test/shots/` 与仓库根目录日志，均已被忽略。
