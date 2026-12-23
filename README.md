# 问小诺 Android MVP + APP 测试工作台

「问小诺」健康 App 的 Android 端 MVP 前端（uni-app x 蒸汽模式：`.uvue` 页面 + TS 逻辑 + UTS 插件边界），以及配套的 **APP 测试工作台**：在浏览器里模拟一台手机（设备边框 / 状态栏 / 触摸 / 拖拽滚动 / 键盘输入），既能手动交互测试，也能接入 LLM 自动点击测试。按 2026-12-16《问小诺多端 App 与海外市场布局建议》及配套《技术选型 v0.2》《设计文档 v0.2》《需求拆解 v0.2》落地，版本列车以 Android 先行；iOS / 鸿蒙共享同一份 `.uvue` + `core/` 代码，本期未构建。

> 预览壳与测试工作台只使用虚构演示数据，不连真实后端 / 模型；真机行为仍以 HBuilderX 真机为准。

## 快速开始（APP 测试工作台）

```bash
npm install
export LLM_API_KEY=sk-...      # Windows PowerShell: $env:LLM_API_KEY="sk-..."
npm run workbench              # 工作台默认 http://127.0.0.1:5190，自动弹出主窗口
```

Windows 也可双击仓库根目录的 `start-workbench.bat`（自动查找可用的 `node.exe`）。工作台会复用或拉起浏览器预览壳（5183），用 Playwright 打开主窗口，右侧填写测试目标即可让 LLM 自己看快照、点手机屏、出报告。完整说明（界面、动作协议、安全闸门、独立验收判定员、Dry-run、分段计时、自检、离线假模型）见 [workbench/README.md](workbench/README.md)。

## 目录

```
xiaonuo-app/
├─ pages/                 16 个 .uvue 页面（启动/隐私/登录/复诊/准备单/诊室/选资料/问小诺/对话历史/资料/新建报告/报告/病理/成员/定时提醒/我的）
├─ composables/           单例状态：useSession / useVisitStore / useChat / useChatJob
├─ core/
│  ├─ api/                http.ts（uni.request 薄封装、NDJSON 流式、401/403 处理）、client.ts（/v1 客户端）
│  ├─ logic/              平台无关纯函数：visit-sheet、qr-links、markdown-blocks、speech-errors、stream-events、chat-progress、chat-jobs、session-flow、reminders、conversations
│  ├─ storage.ts          uni storage 封装
│  └─ config.ts           API_BASE_URL = https://xiaonuo.cloud/xiaonuo
├─ styles/app.css         uvue CSS 子集基线（BEM 类名）
├─ types/                 全局 uni / .uvue / @dcloudio/uni-app 类型声明（测试与预览用）
├─ tests/                 node:test 单测与端到端集成测试（tsx 直跑）
├─ preview/               浏览器预览壳（仅验收用，不进真机包）
│  ├─ mock/backend.ts     按 /v1 契约实现的内存 mock 后端（虚构演示数据）
│  ├─ mock/uni-adapter.ts 把 uni.* 适配到 mock 后端
│  ├─ shims/uni-app.ts    onLaunch/onLoad/onShow 生命周期等价实现
│  ├─ main.ts / vite.config.ts / preview.css / index.html
│  ├─ smoke.mjs           Playwright 冒烟（28 步 + 39 张截图）
│  └─ screenshots/        冒烟产物截图
├─ workbench/             APP 测试工作台（模拟手机交互 + LLM 自动点击测试，见 workbench/README.md）
├─ start-workbench.bat    Windows 一键启动工作台
├─ tools/validate-uvue.mjs  uni-app x 蒸汽模式静态门禁
├─ App.uvue / main.uts / pages.json / manifest.json
```

## 已实现范围

- **隐私同意门**：`pages/launch` 先读本地同意版本，未同意只进 `pages/privacy?mode=gate`；同意前不登录、不发业务请求、不初始化第三方 SDK（`manifest.json` 关闭 uniStatistics，无广告/统计 SDK）。
- **登录/游客**：游客一键进入；`core/api/client.ts` 保留 `loginDev` 供内测开发环境使用；正式登录（手机号验证码 / 微信绑定与小程序账号接续）依赖服务端开通，页面按需求拆解以「即将开放」占位，未伪造可用的验证码流程。
- **复诊准备单**：新建幂等、编辑时间地点/备注，问题 ≤50 且最想问 ≤3，资料 ≤40；支持从报告/病历夹引用、手写便签；资料状态区分 `available / text_only / expired / missing / note / link`，过期或原文件缺失如实提示，不虚构原文。
- **诊室模式**：大字逐题核对，最想问排前，逐题标记「已问」并记录医生答复、下次复诊日期；完成需二次确认；未问到或问了没记答复的问题与本次资料结转到下一张 `preparing` 准备单；重复完成幂等。
- **问小诺对话**：流式 NDJSON + 进度轮询兜底、50ms 节流发布、离开页面不取消生成（`chatJobs` 单例）、停止生成、失败保留原问题可重发；每段对话持久化 `conversationId` 与 `contextRevision`，上下文变化先同步再发送（409 自动刷新），**清空对话 = 另起一段新对话**（原对话仍留在历史里可回看）；上下文（报告 / 智诺分享码）持久化并随成员隔离；AI 边界提示常驻。
- **会话历史**（问小诺顶栏「历史」）：按当前成员列出对话（标题、上下文标签、更新时间、最后提问预览、当前会话标记），支持打开继续追问、重命名（≤40 字）、单条删除二次确认、游标「加载更多」、清空全部（必须完整输入「清空历史对话」）与「新对话」；切换成员只看该成员自己的对话。
- **报告与病理**：粘贴报告文字 → 术语提取 → 报告详情 → 用报告问小诺 / 加入复诊资料；智诺（希诺 MSAC）分享链接/分享码纯正则本地解析（不依赖全局 `URL`，适配真机 JSCore），Markdown 逐块渲染（标题/段落/引用/列表/图片），结果只读展示并标注来源边界，可带 `shareCode` 向小诺追问。
- **资料与我的**：资料页照片/PDF 入口在真机走系统选择，预览壳如实提示不支持；导出账号数据摘要、隐私政策只读页、退出登录、注销账号（必须完整输入「注销小诺账户」）。
- **成员隔离**：新增成员（称呼/关系/年龄 0–150 整数，拒绝重复添加「本人」）、切换成员后复诊单/报告/对话上下文互不串档。
- **定时提醒**（我的 → 定时提醒）：对接后端已有 `/v1/reminders*`——对话式整理提醒草稿（示例或自由输入）→ 核对卡片（标题/规则/首次提醒/地点/备注）→ 用户点击「创建提醒」才落成任务；信息不全时小诺先追问缺少项（时间/频率等）；任务列表显示进行中/已到期/已取消、下次提醒时间（北京时间），取消需二次确认。AI 只整理草稿，不替用户决定用药或诊疗方案。
- **对话内提醒收件箱**：到点的提醒由 `/v1/reminders/inbox/sync` 投进当前会话，以提醒卡片（定时提醒标签 / 原定时间 / 标题 / 地点与备注）出现在问小诺对话里并回执已读（`/v1/reminders/inbox/read`）；进入问小诺、回答完成与停留期间每 15 秒各同步一次，同一条提醒按 `deliveryId` 去重不重复展示。

### 后端新增（Xiaonuo-main，只增不改）

- `backend/src/services/visits.js`：`GET/POST /v1/visits`、`GET/PATCH/DELETE /v1/visits/:id`、`POST /v1/visits/:id/complete`；资源落 `xn_resources(kind='visit')`，复用现有 `repository`/`requestScope`/`memberId` 成员校验。
- `backend/src/app.js`：注册 `visitRoutes`；不改动任何现有 `/v1/*` 语义，小程序端零回归。
- `backend/test/visits.test.js`：5 个用例（幂等创建、成员隔离、字段与上限校验、结转与重复完成幂等、资料状态、删除）。

## 本地验收（无需 Android SDK）

```bash
cd xiaonuo-app
npm install
npm run check           # validate-uvue + tsc --noEmit + node:test（34 个用例）
npm run preview         # 浏览器预览壳：http://127.0.0.1:5183
npm run verify:preview  # Playwright 冒烟：28 步全过并输出 preview/screenshots/*.png
npm run build:preview   # 产出纯静态预览包到 preview/dist
npm run workbench       # APP 测试工作台：模拟手机交互 + LLM 自动点击测试（详见 workbench/README.md）
```

- Windows 一键启动：双击仓库根目录 `start-workbench.bat`，等价于 `npm run workbench`（首次需先 `npm install`）。

- 预览壳**只使用虚构演示数据**，不连接真实后端/模型；`mock/backend.ts` 按真实 `/v1` 契约实现（含把 NDJSON 非 ASCII 转义为 `\uXXXX`，与线上一致）。
- `verify:preview` 自动探测本机 Chromium（`%LOCALAPPDATA%/ms-playwright/chromium-*/chrome-win64/chrome.exe`）、Chrome 或 Edge；也可用环境变量 `CHROME_PATH` 指定。
- 预览壳把 `view/text/image/scroll-view` 映射为 `div/span/img/div` 仅用于浏览器渲染；`input @confirm` 映射为回车。真机行为以 uni-app x 为准。
- 本机没有 HBuilderX / Java / Android SDK，**未生成 APK，也未在真机或模拟器运行**；下节是交给构建机的步骤。

## HBuilderX 真机构建步骤

1. 用 HBuilderX（4.x，已装 uni-app x 插件）打开 `xiaonuo-app` 目录（manifest 已是 `vueVersion: 3`、`app-android` 配置）。
2. `manifest.json` 的 `appid` 目前为空，需要在 HBuilderX 中重新获取 DCloud AppID 后填入；`package` 为 `cloud.xiaonuo.app`，`minSdkVersion 28`、`targetSdkVersion 36`，权限已声明 INTERNET / CAMERA / READ_MEDIA_IMAGES / RECORD_AUDIO / POST_NOTIFICATIONS。
3. 运行 → 运行到手机或模拟器 → 选择 Android 基座，首次会生成自定义调试基座（需 Android SDK 与签名）；确认 `core/config.ts` 的 `API_BASE_URL` 指向目标环境。
4. 真机重点复测：隐私门首次启动、游客登录、`uni.scanCode` 扫智诺二维码、`uni.chooseImage/chooseFile` 上传、`uni.uploadFile` 上传报告、输入框键盘 `@confirm` 发送、`scroll-view` 滚动到最新答复、返回键与页面栈。
5. 发行 → 原生 App-云打包（Android）生成 APK/AAB；上架前补齐应用备案号、正式隐私政策 URL 与第三方 SDK 清单。

## 已知缺口（如实说明）

- **语音（ASR/TTS）**：未接入 `xn-speech` UTS 插件；当前仅文字输入，页面注明「可用输入法自带语音转文字」，`core/logic/speech-errors.ts` 已预留错误文案映射。
- **提醒送达（推送）**：应用内创建/查看/取消与对话内收件箱已可用；但本地/远程推送（`xn-push`）与通知权限申请尚未接入——App 未打开时不会主动弹通知，到期提醒只在打开问小诺（进入页面 / 回答完成 / 15 秒轮询）时同步进对话；提醒准确触发仍依赖服务端调度接线，页面已如实注明。
- **会话历史未做部分**：只做了列表 / 打开 / 重命名 / 删除 / 清空全部 / 新对话；归档（`/archive`）、AI 自动优化标题、跨会话检索与长期记忆未接入；消息仅展示普通问答、提醒卡片与报告关联提示，资料上传过程消息（`document_*`）跳过，避免出现无法理解的系统条目。
- **正式登录**：短信验证码与微信绑定依赖服务端开通，页面为占位说明。
- **真机验证**：以上预览验收覆盖 UI 流程与 mock 契约，不能替代真机对相机/相册/文件/键盘/通知权限的验证。
- **备案与合规**：备案号、完整隐私政策与第三方 SDK 清单仍为内测占位。

## 测试结果（2026-12-17）

- `xiaonuo-app`：`validate-uvue` 页面 17（16 页 + App.uvue）0 错误 1 警告（appid 为空）；`tsc --noEmit` 通过；`node:test` 34/34 通过。
- 预览壳冒烟：28/28 步通过，39 张截图，0 页面异常 / 0 控制台错误（新增会话历史、清空=新对话、到期提醒收件箱送达且不重复、删除/清空确认）。
- 测试工作台（2026-12-22）：`node --test workbench/lib/*.test.mjs` 11/11 通过；内置 5 个用例真模型全部通过；安全闸门拦截、独立验收判定驳回、Dry-run 预演、分段耗时、`/api/doctor` 自检均实测通过（离线假模型 `workbench/tools/fake-llm.mjs` 可确定性复现闸门与验收分支）。
- 本轮未改后端；`Xiaonuo-main/backend` 上次基线（12-16）：`npm test` 848 项，847 pass / 1 skip / 0 fail。
