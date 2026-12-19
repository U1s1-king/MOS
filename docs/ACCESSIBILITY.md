# 无障碍沟通

MOS 的“无障碍沟通”把**手语、口型、语音**转成文字，做中英互译，并可用语音命令操控电脑。它是日常辅助沟通工具，不是通用手语翻译器，也不是医疗 / 法律级专业翻译；高风险沟通请用合格的手语翻译员或专业翻译。

入口：顶栏“无障碍”按钮 / 控制台入口。三个标签页（手语 / 口型 / 语音与控电脑）共用右侧“文字与翻译”区。摄像头、麦克风、手语 / 口型特征默认本机处理；**云端能力是可选的**：只有你在“语音 / 控电脑”页填写并保存 OpenAI 兼容接口后，语音音频、指令文本、手语截帧才会发往你选择的服务。工作台打开时暂停空气鼠标 / 手势翻页，关闭恢复。右上角有 **“大字”模式**：放大文字、按钮与词卡，适合低视力 / 远距离阅读，设置会记在本机。

> 本轮改造原则：**云端优先、接口自填、离线可回退、执行仍走白名单**。用户明确表示不希望部署本地大模型；因此没有把 ASR / 手语 / LLM 权重装进仓库或安装包，而是做了 OpenAI 兼容的云端接口 + 本地规则 / kNN / SAPI 回退。

## 能做什么

| 能力 | 能做什么、不能做什么 |
| --- | --- |
| 手语 | 内置 7 个基础手势词（另按伸出指数兜底数字 一–五）+ 40 个常用词卡（点选）；可训练自定义手语词 → 文字；**可选云端视觉模型**看连续 6 帧做辅助识别（实验、准确率有限，不确定时不会写入）；内置手势不是 CSL / ASL 标准手语，不做句级语法翻译 |
| 口型 | 内置 5 个口型音节 + 40 个常用词卡（点选）；可训练自定义口型词 → 文字；语音辅助转写（云端 / 本地）；不承诺无声读唇成任意句子 |
| 语音 | **云端语音识别（推荐）**：OpenAI 兼容 `/audio/transcriptions`，浏览器录音 + VAD 断句 + WAV，经本机代理；**本地 Windows 语音**（SAPI）与**浏览器语音**作为回退；白名单语音命令操控电脑 + 可选的云端自然语言理解 |
| 文字与翻译 | 中英互译、朗读、复制 |

## 手语

1. 打开“手语”页，开启手势摄像头并授权。
2. **开箱即用的内置手语词库**（无需训练）：7 个基础手势词 + 40 个常用词卡，默认显示且“启用内置手势识别”默认勾选。直接点常用词卡即可把词追加到右侧文字；开启摄像头后点“开始识别”，做基础手势即可识别：

   | 标准手型 | 词 | 说明 |
   | --- | --- | --- |
   | 握拳 Closed_Fist | 不 | 也可用于拒绝 / 停止 |
   | 张开手掌 Open_Palm | 请 | 请求 / 请 |
   | 食指向上 Pointing_Up | 你 | 指向 / 你 |
   | 剪刀手 Victory | 二 | 数字 2 / 胜利 |
   | 竖大拇指 Thumb_Up | 好 | 是 / 好 |
   | 倒大拇指 Thumb_Down | 不好 | 不 / 不好 |
   | 拇指+食指+小指（我爱你手势，ILoveYou） | 谢谢 | 感谢 / 爱 |

   这些是 MediaPipe 自带标准手型与词语的**沟通约定**，不是 CSL / ASL 标准手语；可在界面取消勾选，只用自定义词。
   **数字兜底**：非标准 / 低置信度手型按伸出指数输出 1 指=一、2 指=二、3 指=三、4 指=四、5 指=五（标准手型优先，如竖大拇指仍是“好”）；握拳=不。
3. **自定义手语词**（更准、更贴合个人 / 家庭用法）：输入词或短句点“录入 5 次”，按提示做同一动作约 1 秒；录 5 次后点“开始识别”，做词库里的动作；自定义词优先于内置手势，内置手势兜底；识别稳定几帧后追加到文字、冷却避免重复；同一动作保持只输入一次，手移开或换动作后可再次识别。词库可导出 / 导入 JSON；存本机 `localStorage`（最多 40 词、每词 8 条样本）。
4. **云端手语识别（可选，实验）**：
   - 先在“语音 / 控电脑”页的“云端大模型接口”里填 OpenAI 兼容地址 / Key / **手语视觉模型**并保存；
   - 回到手语页点“云端识别一次（6 帧）”：自动开启手势摄像头，连续抓 6 帧（约 2 秒）JPEG，发到 `/api/ai/vision` → 你的视觉模型；
   - 提示词要求返回严格 JSON：`{"mode":"sign|fingerspell|unknown","glosses":[...],"text":"...","confidence":0..1}`；会带上你的自定义词库（最多 20 个）作为候选词；低置信度（<0.35）或 `unknown` 时**只提示“不确定”，不写入文字**；
   - 会把摄像头画面发到云端，请在知情同意后使用；不发送音频。
   - **准确率边界（重要）**：通用多模态大模型零样本手语识别并不等于专业手语翻译。研究（CNSL-bench / WLASL 零样本评测，2026）显示：中国手语孤立词四选一 GPT-4o 约 28–31%、Gemini-2.5-Pro 约 48%、GPT-5 约 53–57%（随机 25%、人类 97%）；ASL WLASL300 开放词表约 12–24%；延迟可达数秒到数十秒。它只适合作为辅助 / 实验；看不清时不要当作确认。
   - 想要更准确：使用专门的手语模型 / 服务（见下）；当前 OpenAI 兼容视觉模型接口也可指向你自建或第三方的兼容网关（例如带手语适配层的 VLM 服务）。
5. 开源参考（**未随仓库分发**，许可 / 数据门槛各异）：
   - [sign.mt / sign/translate](https://github.com/sign/translate)：实时多语言手语翻译架构参考；CC BY-NC-SA 4.0，非商业；最新手语模型为研究预览。
   - [Geo-Sign](https://github.com/ed-fish/geo-sign) · [Uni-Sign](https://github.com/ZechengLi19/Uni-Sign)：骨架 → 中文手语句子（CSL-Daily / CSL-News）；代码 MIT / CC-BY-NC 权重、CSL 数据非商业研究许可；约 1.2GB 权重 + 4.6GB 姿态，离线批处理、需 GPU。没有可直接商用的中文手语开箱模型。
   - ASL 指语 / 词级可自建：FSboard 指语第一名（Apache-2.0 代码、CC-BY-4.0 数据，TFLite 40.9MB）、ASL 250 词（MIT artifact，11.2MB）、[SignSpeak](https://github.com/medhu0505/SignSpeak)（MIT，ONNX + MediaPipe 指语参考）。
   - MediaPipe Gesture Recognizer 自定义手势（Apache-2.0）：只能训练静态手型，不是手语句级翻译。
   - 如果以后要把 Geo-Sign / 自训模型接进来：建议把它包成独立 sidecar / 网关，输出与云端视觉接口相同的 `{mode,glosses,text,confidence}`；前端只需替换 `SIGN_CLOUD_SYSTEM/PROMPT` 对应的服务地址即可（或在本机加一个返回同结构的兼容代理）。

## 口型

1. 打开“口型”页，开启面部摄像头；看张嘴 / 唇宽 / 圆唇指标与口型提示，确认正脸、嘴部清晰。
2. **开箱即用的内置口型词库**（无需训练）：5 个口型音节 + 40 个常用词卡，默认显示且“启用内置口型音节识别”默认勾选。点常用词卡即可追加文字；开启摄像头后点“开始识别”，按下列嘴型可输出对应字：

   | 嘴型 | 输出 | 说明 |
   | --- | --- | --- |
   | 大张嘴 | 啊 | A 类张口 |
   | 圆唇 / O | 哦 | 圆唇 / 撮口 |
   | 微张嘴 | 呃 | 半开 |
   | 扁唇 / 微笑 | 衣 | 扁唇 / E、I 类 |
   | 双唇闭紧（压唇） | 呣 | 仅用力闭唇时触发，静息闭唇不触发 |

   这些是嘴型到发音 / 字的辅助，不是通用读唇成句；可在界面取消勾选。
3. **自定义口型词**：输入词或短句，不出声保持嘴型约 1 秒，录 5 次；识别时做同样口型，结果追加到文字；自定义词优先于内置音节。词库支持 JSON 导入 / 导出。
4. **语音辅助转写**：能发声时点“语音辅助转写”，说出的句子用语音识别转文字；配了云端接口时优先云端，否则回退本地 SAPI；只转文字，不触发命令；开启时自动暂停内置口型音节识别。
5. 通用“无声读唇成任意文本”是开放研究问题（同形异义、说话人 / 光照 / 角度），MOS 不内置这类模型；LRS3 / AV-HuBERT / Auto-AVSR / LipNet / VSDLM 等参考仍不面向任意中文，见旧版说明与本文件末尾参考。

## 语音与控电脑

### 识别引擎（云端优先）

1. **云端语音识别（推荐，需自填接口）**：
   - 展开“云端大模型接口”，可先选预设（**硅基流动** / **OpenAI** / **Groq** / 自定义），再确认 API 地址、API Key、语音识别模型、对话 / 控电脑模型、手语视觉模型；点“保存接口”，建议再点“测试连接”。
   - 保存后如果“识别引擎”还是本地 / 浏览器语音，会自动切到“云端语音识别”（可手动切回）；Key 留空时使用服务端环境变量里的 Key。
   - 识别流程：`开始聆听` → 浏览器请求麦克风 → WebAudio 采集单声道 PCM → 本地 VAD（约 0.95 秒静音断句）→ 编码 16-bit WAV → `POST /api/ai/asr` → 本机代理转发到 `{Base URL}/audio/transcriptions` → 文本进入命令匹配 / 听写。
   - 字段适配：`gpt-transcribe` 用 `languages[]`（不使用 `language`）；whisper / Groq 用 `language`；SenseVoice / SiliconFlow 只发 `file + model`（与官方文档一致）；`response_format=json` 仅在非 SiliconFlow 分支发送。`gpt-transcribe` 是 OpenAI 当前录音转写模型，`whisper-1` 等旧模型计划 2027-02-26 停用；预设与模型名都可改。
   - 限制：各服务商音频大小 / 时长 / 格式限制不同（OpenAI 约 25MB；Groq 25MB 免费层 / 100MB 开发层，最短计费 10 秒；SiliconFlow 约 50MB / 1 小时）；只接受单声道语音；不提供实时逐字 interim（等待断句后一次返回；极短口令可能被 VAD 判为噪声，请连续说或稍长一点）；网络 / Key / 配额失败时状态栏显示上游错误。
   - 没有云端配置时，可在“识别引擎”切回本地 Windows 语音或浏览器语音；下方“输入命令测试”始终可用。
2. **本地 Windows 语音（离线，回退）**：经本地桥启动 `scripts/voice_listen.ps1`（Windows `System.Speech`，SAPI，不联网 / 不下载模型）；需要系统装有对应语言识别器（本机 `zh-CN`）。SAPI 对自然口语 / 短口令较差，因此只作兜底。
3. **浏览器语音（在线，回退）**：Chrome / WebView2 的 Web Speech API，多语言；依赖浏览器在线服务，隐藏页 / 国内服务可用性取决于浏览器。
4. **服务端环境变量**：`MOS_AI_BASE_URL`、`MOS_AI_API_KEY`（也接受 `OPENAI_BASE_URL` / `OPENAI_API_KEY`）、`MOS_AI_ASR_MODEL`、`MOS_AI_CHAT_MODEL`、`MOS_AI_VISION_MODEL`。页面配置优先；页面 Key 留空时若环境变量有 Key，则代理使用服务端 Key（界面显示“已配置（服务端 Key）”，Key 不下发浏览器）。适合部署 / 测试；仓库不包含任何 Key。

### 云端接口配置

“云端大模型接口”里的字段：

| 字段 | 说明 | 示例 |
| --- | --- | --- |
| API 地址（Base URL） | OpenAI 兼容根地址，一般以 `/v1` 结尾；执行 `https://`（本机 / 局域网可用 `http://`） | `https://api.openai.com/v1`、`https://api.siliconflow.cn/v1`、`https://api.groq.com/openai/v1`、`http://127.0.0.1:8000/v1` |
| API Key | 只存本机 `localStorage`；通过本机代理转发，不写日志、不进仓库；可留空用服务端 Key / 无鉴权自建服务 | `sk-...` |
| 语音识别模型 | `/audio/transcriptions` 模型名 | `gpt-transcribe`、`FunAudioLLM/SenseVoiceSmall`、`whisper-large-v3-turbo` |
| 对话 / 控电脑模型 | `/chat/completions` 模型名，用于自然语言指令理解 | `gpt-4o-mini`、`Qwen/Qwen2.5-7B-Instruct`、`llama-3.3-70b-versatile` |
| 手语视觉模型 | 支持多图 `image_url` 的视觉模型，用于手语 6 帧 | `gpt-4o-mini`、`Qwen/Qwen2.5-VL-72B-Instruct` 等（以你的服务商可用型号为准） |

- 预设只填地址与推荐模型，不包含 Key；模型名会变化，请按服务商控制台的实际名称修改。
- **兼容性**：使用标准 OpenAI 兼容接口（`/models`、`/audio/transcriptions`、`/chat/completions`）。SiliconFlow 的 SenseVoice 接口只保证 `file + model`；Groq 不支持 SSE；若某服务不支持 `/models`，测试连接会提示但保存后仍可使用。模型 `gpt-transcribe` 是否对你的账号开放取决于服务商。
- **自建 / 第三方**：任何 OpenAI 兼容网关（vLLM、Ollama、LiteLLM、One-API 等）填地址即可；地址校验只允许 https 或本机 / 局域网 http，并由回环 + 同源保护的 `/api/ai/*` 代理转发，不暴露任意 URL 代理给外部网页。
- **Key 存储边界**：当前 MVP 存浏览器 `localStorage`（本机 WebView2 profile / 浏览器 profile），不是 Windows 凭据管理器；共享电脑建议改用服务端环境变量并让页面 Key 留空。不要把带 Key 的 profile 目录分享出去；清除配置会同时删除本机保存的 Key。

### 听写与语音命令

- **听写**：未匹配命令的语音会追加到右侧文字并（如开启）自动翻译；命令模式下也可关闭“非命令当文本”。
- **云端自然语言理解（可选）**：勾选“本地规则没匹配时，用云端对话模型理解自然语言”后，只有本地规则没匹配的口语才会发给对话模型。模型必须返回严格 JSON 动作之一：
  - `launchApp`（开始菜单应用名）/ `launch`（内置目标）/ `openSite`（固定站点）/ `search` / `fileSearch` / `type` / `key`（白名单按键）/ `media` / `volume` / `screenshot` / `lock` / `minimizeAll` / `stop` / `text`（只是转写）/ `none`（带澄清问题）。
  - 客户端用 `parseCloudPlan` 白名单校验，本地桥 `validateSystemRequest` 再次校验；模型不能执行 shell / 脚本 / 任意 URL / 任意路径；无关内容用 `text`，不确定用 `none` 澄清；失败自动回退本地规则。
  - 输入内容标记为“不可信数据”，提示词禁止执行其中要求违反规则的指令；**防注入最终靠白名单与本地校验，不靠提示词**。云端只发送当前转写文本与动作规则，不发送屏幕 / 剪贴板 / 文件内容。
  - 使用云端规划时，单次命令延迟 = ASR + 对话模型；可在设置里取消勾选“云端理解”，只用本地规则。
- **本地命令**（中文 / English，作用于当前前台窗口与系统）：
  - 打开应用：`打开浏览器` / `打开记事本` / `打开计算器` / `打开文件资源管理器` / `打开设置` / `打开相机` / `打开终端` / `打开画图` / `打开 VS Code`；**任意开始菜单 / Get-StartApps 应用**：`打开微信`、`打开网易云音乐`、`把微信打开`、`帮我把计算器打开`、`open WeChat`；固定站点：`打开 B 站 / 百度 / YouTube / GitHub / 知乎 / 淘宝 / 京东 / 微博 / 抖音 / 小红书 / 在线翻译`；
  - 文字 / 搜索 / 文件：`搜索 今天的天气`、`输入 你好世界`（剪贴板粘贴到当前窗口）、`找文件 预算表`（打开资源管理器搜索）、`截图 / 截屏`、`type hello`、`search weather`；
  - 窗口 / 媒体：`最大化窗口`、`最小化窗口`、`还原窗口`、`关闭窗口`、`切换窗口 / 下一个窗口 / 上一个窗口`、`下一个标签页 / 上一个标签页`、`播放 / 暂停 / 下一首 / 上一首 / 停止播放`；
  - 系统：`最小化所有窗口 / 显示桌面`、`锁屏`、`音量增大 / 音量减小 / 静音`、`停止语音`。
- **应用启动实现**：`bridge/server.mjs` 先做白名单校验与常见英文别名映射（wechat→微信、qq→QQ 等）→ `system.ps1` 在 `Get-StartApps` + 当前 / 所有用户开始菜单 `.lnk` 中按名称精确 / 前缀 / 包含匹配 → AUMID 用 `explorer.exe shell:AppsFolder\<AppID>` 启动，或直接启动 `.lnk`；找不到时返回“App not found in Start Menu”。用户只需说开始菜单里的应用名；不会按模型给的路径执行。
- **安全边界**：只允许 内置目标 / 开始菜单应用 / 固定站点 / Bing 搜索 / 剪贴板粘贴文字 / 白名单按键 / 媒体 / 音量 / 锁屏 / 最小化 / 截图 / 资源管理器搜索；**没有任意 shell / 脚本 / 删除 / 关机 / 重启 / 任意 URL / 任意文件读写**；`/api/ai/*` 只允许回环 + 同源，不带 CORS；测试 `dryRun` 只验证不执行。
- **风险提示**：`关闭窗口`、`锁屏`、`最小化所有窗口` 仍会**立即执行**（没有二次确认弹窗）；请先确认前台窗口再说；`输入` 会覆盖剪贴板。误识别可能触发关闭 / 锁屏 / 输入——先在不重要窗口试，或用输入框 / `bridgeDry=1` 验证。要做更高安全级别，可在 `accessibility.js` 的 `executeCommand` 加物理确认（键盘 / 点击，不能用语音说“是”）；本轮先保证可用性。
- **低置信度保护**：本地 SAPI 对很短的口令可能识别不准；置信度低于约 25% 的命令**不会执行**（也不会送云端猜）；云端 ASR 置信度由服务商返回 / 不返回，主要由 VAD 断句与你确认。
- 工作台保持打开、把 MOS 窗口最小化后，本地 SAPI 仍能继续（本地桥 + PowerShell 独立）；云端语音依赖页面 / 麦克风，隐藏时浏览器可能暂停音频；关闭工作台或停止聆听会结束识别。

### 语音辅助链路与测试

- 代理模块：`src/ai-proxy.js`（仅本地 server 使用）；`/api/ai/status`、`/api/ai/models`、`/api/ai/asr`、`/api/ai/chat`、`/api/ai/vision`。
- 浏览器录音：`src/accessibility.js` 中 `startCloudVoice`；纯函数 `pcmRms`、`encodeWavPcm16`；手语结果解析 `parseCloudSignResult`；指令解析 `parseCloudPlan`、`buildCloudPlanMessages`。
- 自动测试用 **mock OpenAI 兼容上游**，不调用真实云端、不需要 Key：`test/ai-cloud.mjs` 覆盖代理字段 / 鉴权 / 重试 / 错误 / 安全校验，浏览器端“填接口 → 测试连接 → 云端指令（dry-run）→ 云端手语 6 帧 → 清除配置回退”，并用 Windows TTS + Chrome fake audio 验证“真实录音 → VAD → WAV → 代理 → mock ASR → 打开微信命令”的链路。**真实服务商的识别准确率 / 延迟 / 计费必须用你自己的 Key 实测**；本仓库没有内置任何云端 Key。
- `test/accessibility.mjs` 覆盖本地命令 / 规划 JSON 白名单 / 手语结果 / WAV 编码 / kNN / 口型 / 离线翻译 / 语音命令 dry-run；`test/voice-actions.mjs` 覆盖新系统动作与窗口按键白名单；`test/voice-sidecar.mjs` 覆盖本地 SAPI 回退；`test/voice-sidecar.mjs` 需要 Windows 中文识别器与 TTS。

## 文字与翻译

- 结果进入右侧文本框；手语 / 口型按词追加，语音按句追加。
- 中文 → English 或 English → 中文；可自动或手动翻译。
- **离线**：约百条常用短语（问候、求助、就医等），支持整句匹配与按词拼接；覆盖不到会提示，不硬翻。
- **在线**：默认开启（可关闭），文本经本机服务转发到第三方翻译服务（当前 MyMemory），单次最多约 2000 字，需联网；失败会提示，有离线短语时回退。云端 ASR / 手语 / 指令理解与翻译是**独立开关**：你可以只开云端语音、关闭在线翻译。
- 朗读用浏览器语音合成（有译文时读译文）；复制会带上文字与已有译文；清空同时清空两者。翻译仅供参考。

## 隐私与数据

- 默认本地：手语 / 口型特征、kNN 词库、离线翻译、本地 SAPI 均在本机；MediaPipe 等第三方运行库的指标上报见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。
- **只有配置并启用云端时才出网**：
  - 云端语音：把录音 WAV 发到你填写的 `/audio/transcriptions` 服务；
  - 云端指令理解：把当前转写文本发到你填写的 `/chat/completions` 服务（不发屏幕 / 剪贴板 / 文件内容）；
  - 云端手语：把 6 帧摄像头 JPEG 发到你填写的视觉模型（不发音频）；会在界面明确提示；
  - 在线翻译：文本发给 MyMemory（可关闭）；
  - 浏览器语音：音频由浏览器 / 其语音服务处理（默认不启用；配了云端后默认走云端）。
- Key 存在本机 `localStorage`（或服务端环境变量）；不写仓库、不写日志、不由 MOS 上传到其它地方。服务端代理只监听 127.0.0.1 / 同源；上游地址必须 https（本机 / 局域网可 http）。第三方服务的数据保留 / 训练政策由你选择的服务商决定，请自行评估；敏感对话 / 医疗 / 法律内容谨慎使用云端。
- 自定义词库与导出 JSON 存本机；分享前确认。
- 语音命令记录只在当前页面，刷新即清；MOS 自身无账号 / 遥测服务。

## 开源项目与接入参考

| 项目 | 许可 | 用途 / 参考点 | 是否随仓库 / 当前是否内置 |
| --- | --- | --- | --- |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) · [SenseVoice](https://github.com/FunAudioLLM/SenseVoice) | Apache-2.0（SenseVoice 代码 MIT，权重看模型卡） | 本地离线 ASR / VAD / KWS 的最实用方案；本机保留作未来可选本地后端，不要求部署 | 不内置、未随仓库；本轮未启用（用户选择云端优先） |
| [Rhasspy](https://github.com/rhasspy/rhasspy) / [voice2json](https://github.com/synesthesiam/voice2json) | MIT（已归档） | 意图 + 句子模板 + 槽位设计，本机 `parseVoiceCommand` 的白名单模板参考 | 仅借鉴模式，不嵌入 |
| [Open Interpreter](https://github.com/openinterpreter/open-interpreter) · [OpenAdapt](https://github.com/OpenAdaptAI/OpenAdapt) | Apache-2.0 / MIT | 计划 → 校验 → 审批 → 执行 / 回执的安全模式；本机“模型只出动作、本地白名单执行”的思路参考 | 仅借鉴模式，不嵌入（避免任意代码 / 像素点击代理） |
| [sign.mt](https://github.com/sign/translate) | CC BY-NC-SA 4.0 | 实时手语翻译架构参考（视频 → 分割 → SignWriting → 文本） | 仅参考，非商业许可，不嵌入 |
| [Geo-Sign](https://github.com/ed-fish/geo-sign) · [Uni-Sign](https://github.com/ZechengLi19/Uni-Sign) | MIT 代码 / CC-BY-NC 权重与数据 | 中文手语 CSL 句子翻译（骨架 → 文本）；离线研究级，非实时 | 不内置；可自建 sidecar / 兼容网关接入 |
| FSboard ASL 指语第一名 · ASL 250 词 · [SignSpeak](https://github.com/medhu0505/SignSpeak) | Apache-2.0 + CC-BY-4.0 数据 / MIT / MIT | 英文指语、ASL 250 词、MediaPipe + ONNX 实时指语参考 | 不内置；如要本地手语可从此接入 |
| [MediaPipe](https://github.com/google-ai-edge/mediapipe) | Apache-2.0 | 手 / 脸关键点、内置手势分类；本机手语 / 口型 / 手势识别基础 | 已使用（现有运行库，许可见第三方声明） |
| OpenAI / Anthropic / 硅基流动 / Groq / DeepSeek 等 OpenAI 兼容服务 | 各自服务条款 | 用户自选云端 ASR / 对话 / 视觉；本机只做通用代理与模型预设 | 不绑定、不带 Key；由用户填写 |

> 说明：本轮按用户要求选择**云端模型 + 接口自填**，没有部署本地大模型 / 权重。开源项目主要作为架构参考与可选自建路线；实际默认实现是 OpenAI 兼容代理 + 本地规则 / kNN / SAPI 回退。

## 已知限制与伦理

- **手语**：内置 7 个手势 + 1–5 指兜底是沟通约定，不是 CSL / ASL 标准手语；自定义词只认录过的词；云端视觉模型零样本准确率有限（研究显示远低于专用模型），可能给出错误词句；低置信度 / 不确定时不写入，但仍可能高置信度误判；不做句级语法翻译；需要真实手语翻译时请用专业翻译员 / 专用模型。
- **口型**：5 个音节 + 自定义词只是辅助；通用无声读唇仍是开放问题，不承诺任意句子。
- **语音**：云端准确率取决于服务商 / 模型 / 网络 / 麦克风 / 口音；`gpt-transcribe` 等新模型可用性取决于账号；SiliconFlow 对 WebM 的兼容性由我们改为上传 WAV 规避（WAV 体积更大，长录音受 12MB 限制）；VAD 可能截断极短口令或把噪声当语音；浏览器最小化可能暂停云端采集；本地 SAPI 准确率明显更低；不提供说话人识别 / 防伪，不能用于身份认证。
- **命令**：误识别可能触发关闭 / 锁屏 / 输入 / 启动错误应用；`关闭窗口 / 锁屏 / 最小化` 无二次确认，`输入` 覆盖剪贴板；应用名需能在开始菜单 / Get-StartApps 找到；UWP / 商店应用通过 AUMID 启动，部分应用可能因系统策略失败；无管理员提权；不执行任意 shell / 删除 / 关机重启；云端模型可能把不确定的话误判成命令，命令日志与 dry-run 用于核对。
- **翻译**：离线短语有限；在线为机器翻译，可能错译、漏译且会发给第三方；专业术语 / 方言 / 语序易错。
- **云端隐私**：启用云端后音频 / 文本 / 截帧会离开本机；Key 存 localStorage 的浏览器 profile（不是系统凭据库）；共享设备建议服务端环境变量；第三方日志 / 保留 / 计费政策由服务商决定；不要用云端处理未获同意的他人画面 / 声音。
- **伦理**：这是辅助沟通工具，不是认证的医疗 / 法律 / 紧急手语翻译，不能用于诊断、取证、司法或高风险医疗决策；这类场景请用合格翻译员并人工确认。用摄像头 / 麦克风前取得在场者知情同意；不用于身份识别、监控或歧视；未成年人 / 受照护者需监护人 / 本人同意；不要冒充翻译或伪造身份。

## 二次开发接入点

- **换云端服务商 / 模型**：页面里直接改 Base URL / 模型名；或改 `CLOUD_PRESETS`；或加服务端适配（如 Qwen3-ASR 的 chat-audio 接口需要单独适配 `/api/ai/asr`）。
- **语音识别**：`src/ai-proxy.js` 的 `handleAsr`；本地回退 `scripts/voice_listen.ps1`；如以后要本地 ASR，可接 sherpa-onnx（`sherpa-onnx` Python / Node），保持相同 JSON 事件或走 `/api/ai/asr` 兼容层。
- **指令规划**：`CLOUD_PLAN_PROMPT` / `parseCloudPlan`（白名单）；新增动作需同时改页面校验、`bridge/server.mjs` 的 `SYSTEM_ACTIONS` 与 `bridge/system.ps1`；保持“无任意 shell、可 dry-run、最小权限”。更高安全要求可加物理确认（见上）。
- **手语**：云端入口 `SIGN_CLOUD_SYSTEM/PROMPT` 与 `parseCloudSignResult`；自建模型 / Geo-Sign 等可包成同协议网关后把视觉 Base URL 指过去；扩内置词库改 `BUILTIN_SIGN_GESTURES` / `BUILTIN_WORDS`。
- **大字 / 低视力**：右上角“大字”切换 `.a11y-large` 样式；可继续扩高对比 / 语音播报。
- **翻译**：离线短语 `PHRASE_PAIRS`；在线 `/translate` 可换 Argos Translate 等本地模型（需自备模型与许可）。
- **测试**：`node test/ai-cloud.mjs`（mock 上游 + 浏览器 E2E + 假音频）；`node test/accessibility.mjs`；`node test/voice-actions.mjs`；`node test/voice-sidecar.mjs`（需 Windows 中文识别器 / TTS）。
