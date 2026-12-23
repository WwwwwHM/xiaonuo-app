# 小诺 APP 测试工作台（模拟手机交互 + LLM 自动点击测试）

面向 `xiaonuo-app`（问小诺 Android MVP）的本地测试工作台：左边设备控制、中间一台「像微信开发者工具那样」的模拟手机、右边 AI 自动测试 / 运行日志 / 测试报告。

- **模拟手机**：把 `preview/` 浏览器预览壳装进同源 iframe，加设备边框、状态栏、刘海/挖孔、缩放、旋转、触摸涟漪、按住拖动=滑动滚动；鼠标点击就是点手机屏，键盘可直接输入。
- **交互测试**：元素拾取器（高亮 + 选择器）、页面直达、模拟时钟（验证定时提醒到期）、截屏、实时日志（路由 / 网络 / toast / 弹层 / 控制台错误）。
- **LLM 自动点击测试**：用自然语言写测试目标，DeepSeek（或任意 OpenAI 兼容端点）每轮读取「页面快照 + 可交互元素 + 最近操作」，输出一个动作 JSON（click / type / swipe / wait / back / relaunch / assert / finish），服务端用 Playwright 在**你眼前这块手机屏**上执行并截图，直到给出通过/失败结论，产出 `report.json` + `report.md` + 每步截图。

> 预览壳只用虚构演示数据，不连真实后端/模型；本工作台也不覆盖真机能力（相机、语音、推送、系统键盘），真机行为仍以 HBuilderX 真机为准。

## 快速开始

**Windows 一键启动**：双击仓库根目录的 `start-workbench.bat`。它会自动查找可用的 `node.exe`（PATH 里的 `node.exe` → 用户目录下 `.workbuddy` 内置 Node → 常见安装目录；找不到会给出提示，也可用环境变量 `NODE_EXE` 指定），切到仓库根目录启动工作台并自动弹出主窗口；关窗口或 `Ctrl+C` 即退出。工作台已在运行时再次双击会提示「已经在运行」（退出码 3），不会重复启动；启动失败会停在窗口里显示错误。

等价命令行方式（首次先装依赖）：

```bash
npm install
npm run workbench        # = node workbench/server.mjs
```

启动后会自动：

1. 复用已在运行的预览服务（`http://127.0.0.1:5183`），没有就用 Vite 拉起；
2. 在 `http://127.0.0.1:5190` 启动工作台（`/workbench/` 是工作台页面，`/` 同源反向代理到 App 预览，这样 iframe 可注入触摸桥、读取 DOM）；
3. 自动弹出一个 1600×1040 的 Chromium/Chrome/Edge 窗口打开工作台——**这个窗口就是「主窗口」**，手动交互与 AI 自动点击都发生在它里面，关掉窗口或 `Ctrl+C` 即退出。

模型 Key 读取顺序：`LLM_API_KEY` > `DEEPSEEK_API_KEY` 环境变量（若上级目录存在 `Xiaonuo-main/backend/.env` 也会读取其中的 `DEEPSEEK_API_KEY`；只读，不会下发到前端）。默认模型 `deepseek-flash @ https://api.deepseek.com/v1`。右侧「测试模型连通」可一键验证。

## 界面

| 区域 | 内容 |
| --- | --- |
| 顶栏 | 设备预设（小诺 Android 390×844 / 小屏 360×800 / 大屏 412×915 / iPhone 14 / iPhone SE）、缩放 60/80/100%、旋转、模型徽标、运行状态 |
| 左栏 | 返回 / 刷新 / 重置数据 / 启动页 / 截屏 / 旋转；当前路由、弹层、视口；页面直达；模拟时钟（+1 小时 / +1 天 / 清零）；元素拾取器（选中后显示选择器并可复制） |
| 中间 | 模拟手机：状态栏（时间/信号/电池/刘海）、App iframe、点击涟漪、AI 点击蓝色涟漪、AI 运行时手机边框发光；底部操作提示 |
| 右栏 · AI 自动测试 | 内置用例下拉 + 目标/验收要点/最大步数/开始前重置 App；开始/停止/预演下一步(Dry-run)/自检；运行中显示当前阶段（模型思考中 / 执行动作 / 独立验收判定），每步卡片含思考、动作、结果、截图、安全闸门与验收判定标记、分段耗时；结束后给出结论卡与「查看完整报告」 |
| 右栏 · 运行日志 | 路由、网络（mock 后端 `request` / 流式 `openChat`）、交互、提示 toast、弹层、异常，可按类型筛选、清空 |
| 右栏 · 测试报告 | 历史运行列表（落盘在 `workbench/runs/`），详情含目标、验收、结论、模型、tokens、每步截图，可打开 `report.md` 或复制报告路径 |

额外手动打开的浏览器标签也能看界面、做手动交互，但 AI 自动测试只在自动弹出的主窗口执行（页面会提示）。

## 内置用例（`lib/cases.mjs`）

| 用例 | 目标 | 实测结果（deepseek-flash） |
| --- | --- | --- |
| ① 隐私同意门 → 游客进入 | 同意隐私 → 游客继续 → 复诊首页 | 通过，5 步 / 14.4s（先 swipe 找到折叠下方的「同意并继续」） |
| ② 新建复诊准备单并进入诊室模式 | 填 3 个输入框、加 2 个问题、标最想问、保存进诊室 | 通过，17 步 / 29.3s |
| ③ 问小诺：发一条问题并等待回答完成 | 输入并发送、等流式回答结束 | 通过，9 步 / 21.8s |
| ④ 定时提醒：示例 → 核对卡片 → 创建任务 | 我的 → 定时提醒 → 示例 → 发送 → 创建提醒 | 通过，11 步 / 18.2s |
| ⑤ 问小诺对话 → 历史里重命名 | 发消息 → 历史 → 重命名 → 保存 | 通过，11 步 / 18.0s |

自定义用例：在「测试用例」选「（自定义目标）」，用自然语言写目标和验收要点即可；Agent 不依赖写死的选择器，页面改版后仍可用（只要文案/结构可被识别）。

## LLM Agent 工作原理

```
重置 App（清 mock 存储 + 刷新 iframe）
   ↓
页面快照（iframe 内执行）：路由 / 标题 / 可见文本 / toast / 弹层 / 滚动状态 /
可交互元素列表（临时 id e1..eN、类型、文本、中心坐标、是否在屏幕内）
   ↓
DeepSeek（JSON 模式，temperature 0.1）：返回 {"thought","action",...}
   ↓
确定性安全闸门 checkAction()：未知动作 / 非法路由 / 敏感输入 / 未授权高风险操作 → 拦截
   ↓
Playwright 执行动作（元素 id 优先，坐标兜底）→ 等待 600ms → 新快照作为观察结果
   ↓
finish(pass) → 独立验收判定员 verifyRun() 核对最终页面：通过才落 passed，驳回则继续（2 次驳回判 failed）
   ↓
下一步（携带上一步结果 + 最近 8 条操作）……直到 finish / 中止 / 步数用尽
   ↓
落盘 report.json + report.md + step-NN.png（含 gate / verify / 每步 timings）；SSE 实时推送每一步
```

- **可交互元素识别**（`lib/snapshot.mjs`）：原生 `button/a/input/textarea/select`、`role=button/tab/...`、Vue 3 运行时挂在元素上的 `Symbol('_vei')` 点击监听（`@click`）、`data-tab`、`cursor:pointer`；过滤不可见元素，屏幕内优先，最多 70 个。
- **动作协议**（`lib/actions.mjs`）：

| action | 字段 | 说明 |
| --- | --- | --- |
| `click` | `target:"e12"` 或 `x,y` | 优先元素 id（Playwright locator 自动滚动入屏），元素失效时按上次快照坐标兜底 |
| `type` | `target, text, submit?` | 目标必须是 input/textarea；`submit:true` 输入后回车（预览壳把 `@confirm` 映射为回车） |
| `swipe` | `direction, distance?` | 屏幕中间模拟手指滑动（鼠标按下拖动，iframe 触摸桥负责滚动最近的可滚动容器） |
| `wait` | `ms` | 等待流式回答等异步变化 |
| `back` | — | 触发 `uni.navigateBack`（栈底时如实返回失败） |
| `relaunch` | `url:"/pages/..."` | 仅允许 `/pages/<目录>/<页面>` |
| `assert` | `text? , route?` | 断言当前页面文本/路由，结果写进观察 |
| `finish` | `verdict:"pass"\|"fail", summary` | 结束并给出结论与证据 |

- **护栏**：动作白名单；最多 60 步（默认 25，内置用例各自设定）；单次模型请求 90s 超时；同一运行串行（运行中再开返回 409，界面禁用重置/刷新/直达/拾取/切设备）；「停止」通过 AbortSignal 中断模型请求与循环；模型输出非 JSON 时自动给一次修复机会，仍失败则记为失败步并继续；运行前默认把 App 重置到首次启动；system prompt 明确禁止目标之外的高风险操作（注销、清空历史等），另有确定性安全闸门兜底（见下节）。
- **视觉输入（可选）**：默认只喂 DOM 快照（DeepSeek flash 为文本模型）；设置 `LLM_VISION=1` 且端点支持 `image_url` 时，会把上一步截图一并发送。
- **截图**：每步用 Playwright 对 `#phone-frame` 截图，存 `runs/<runId>/step-NN.png`（finish 为 `step-NN-finish.png`，闸门拦截为 `step-NN-blocked.png`，验收驳回为 `step-NN-verify-reject.png`，另存 `final.png`）。

## 参考 Freefall 的改进

[Freefall](https://github.com/walidboulanouar/freefall)（MIT，Python brain + Swift 菜单栏的语音/屏幕智能体）里最值得借鉴的不是它的语音交互，而是把「模型决策」和「确定性约束」分开的工程做法。本工作台按同样的思路做了下面这些改造：

| Freefall 的做法 | 本工作台的落地 | 位置 |
| --- | --- | --- |
| **确定性安全闸门（safety gate）**：模型之外硬编码高风险动作拦截 | `checkAction()` 在模型输出之后、执行之前兜底：未知动作/非法路由（relaunch 非 `/pages/...`）直接拒绝；点击文本命中高风险词（注销账号、删除、清空、退出登录、取消提醒、支付）且测试目标与验收要点都没要求 → 拒绝并写入步骤，模型收到「安全闸门拦截」观察后换路；目标明确要求时放行并标注 `id-requested` | `lib/guard.mjs` + `lib/guard.test.mjs`（8 个单测） |
| **敏感输入盲区**：密码/验证码不进入模型上下文 | 快照识别 `input[type=password]` 与占位/name 命中「密码/验证码/支付密码/身份证」的输入框，标记 `sensitive`，值强制置空，模型只看到「值=（敏感，已隐藏）」；闸门同时拒绝向敏感输入框 type | `lib/snapshot.mjs`、`lib/guard.mjs` |
| **Planner / Decider 分离**：规划员说完成不算数，独立判定员核对 | 规划员（主 Agent）输出 `finish(pass)` 后，独立验收判定员（`verifyRun`，temperature 0、只看最终页面事实/最近操作/验收要点）核对证据；不通过则驳回、截图、把缺失证据写回观察继续循环；累计驳回 2 次判 `failed`；通过则写入 `run.verify` 与步骤卡片 | `lib/agent.mjs`（`VERIFIER_SYSTEM_PROMPT` / `verifyRun`） |
| **Dry-run 模式**：只规划不执行 | 右侧「预演下一步」或 `POST /api/plan`：抓当前快照让模型输出下一步动作与理由，**不执行、不改页面、不重置 App**，界面卡片显示将执行的动作与目标位置 | `lib/agent.mjs`（`planNext`）、`server.mjs`、`public/app.js` |
| **六时钟遥测**：每步分阶段计时 | 每步记录 `timings`：`snapshotMs` / `llmMs` / `verifyMs` / `execMs` / `settleMs` / `afterSnapshotMs` / `screenshotMs` / `totalMs`，步骤卡片与 `report.md` 都展示分段耗时，便于定位慢在模型还是页面等待 | `lib/agent.mjs`、`lib/actions.mjs`、`lib/report.mjs` |
| **`freefall doctor` 自检** | 「自检」按钮或 `GET /api/doctor`：检查 Node 版本、模型 Key、浏览器可执行文件、主窗口 page 句柄、App 预览服务可达、页面清单/内置用例、报告目录可写、关键文件完整（不调用模型，秒回） | `server.mjs`、`public/app.js` |
| **离线可测**：fake provider + 单测 | `node --test workbench/lib/*.test.mjs`：安全闸门规则 8 例 + 报告 Markdown 3 例，全部不依赖真实模型/浏览器；另提供 `workbench/tools/fake-llm.mjs`（OpenAI 兼容假模型）可离线跑完整 Agent 循环，确定性验证闸门拦截与验收驳回 | `lib/guard.test.mjs`、`lib/report.test.mjs`、`tools/fake-llm.mjs` |
| **AI 操作可视化** | 执行动作期间 SSE 推送 `acting` 事件，手机边框蓝色脉冲提示「AI 正在操作」；步骤卡片区分闸门拦截/放行、验收通过/驳回 | `lib/agent.mjs`、`public/app.js`、`public/styles.css` |

**没有照搬的部分（如实说明）**：

- **流式逐行吐命令、边写边执行**：Freefall 让规划模型流式输出多行命令并逐行执行以降低首步延迟；本工作台的每步动作只有一个小 JSON（click/type/…），单次往返延迟主要来自模型本身，改成流式收益有限，反而增加解析复杂度，暂不做。
- **语音输入、菜单栏常驻、真实 OS 级鼠标键盘控制**：本工作台面向模拟手机屏内的 App 交互测试，操作对象是 Playwright 页面而不是桌面，不需要也不应接管真实系统输入。
- **MCP 工具化 / replay 录制回放**：当前通过 HTTP API + SSE 驱动，足够本地使用；若后续要接外部 Agent 或做轨迹回放，可在这套 `snapshot / performAction / checkAction` 原语上再加 MCP 适配层。

**离线联调（假模型，不花真实 token）**：

```bash
# 终端 1：假模型（OpenAI 兼容）。按固定脚本先走完隐私门→登录→我的，再点「退出登录」触发闸门，
#         然后 finish(pass) 触发独立验收驳回，最后 finish(fail) 结束。
node workbench/tools/fake-llm.mjs
# 终端 2：用假模型另起一个工作台实例（不影响 5190 上真实模型的实例）
#   Git Bash：WORKBENCH_PORT=5191 LLM_API_KEY=fake LLM_BASE_URL=http://127.0.0.1:5299/v1 LLM_MODEL=fake-planner node workbench/server.mjs
#   实测结果：6 步 → failed；第 4 步「退出登录」被安全闸门拦截（rule=logout），
#   第 5 步 finish(pass) 被独立验收判定驳回（理由/缺失证据写入步骤与 report.md），gateBlocked=1、verifyRejects=1。
```

## 产物与接口

```
workbench/
├─ server.mjs            HTTP 服务、同源代理、浏览器启动、API/SSE
├─ lib/
│  ├─ devices.mjs        设备预设
│  ├─ cases.mjs          内置用例
│  ├─ llm.mjs            OpenAI 兼容客户端 + Key 解析
│  ├─ snapshot.mjs       iframe 内页面快照（自包含函数，含敏感输入盲区）
│  ├─ actions.mjs        动作执行 + 坐标换算 + 分段计时
│  ├─ guard.mjs          确定性安全闸门（高风险操作 / 敏感输入 / 非法路由）
│  ├─ agent.mjs          自动测试循环 / 提示词 / 独立验收判定 / Dry-run 预演
│  ├─ guard.test.mjs     安全闸门单测（node --test）
│  ├─ report.test.mjs    报告 Markdown 单测（node --test）
│  └─ report.mjs         report.json / report.md
├─ tools/
│  └─ fake-llm.mjs       离线假模型（OpenAI 兼容，确定性验证闸门/验收分支）
├─ public/               index.html / styles.css / app.js（工作台前端）
└─ runs/                 运行产物（可随时清理；manual/ 是手动截屏）
```

接口（仅监听 127.0.0.1）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/config` | 模型（不含 Key）、设备、用例、页面列表 |
| POST | `/api/run` | `{caseId?, goal?, criteria?, maxSteps?, resetFirst?, device?}` → `{runId}`；运行中 409 |
| POST | `/api/run/stop` | 请求停止当前运行 |
| GET | `/api/events` | SSE：`hello` / `run` / `run_done` / `run_note` / `pointer` / `acting`（AI 操作开始/结束） |
| GET | `/api/runs`、`/api/runs/:id` | 历史摘要 / 单次报告 JSON（`:id/report.md` 同源返回 Markdown） |
| POST | `/api/plan` | Dry-run 预演：`{caseId?, goal?, criteria?}` → `{plan, dryRun:true}`；不执行动作，运行中 409 |
| GET | `/api/doctor` | 工作台自检：模型 Key / 浏览器 / 预览服务 / 页面清单 / 用例 / 目录可写 / 关键文件 |
| POST | `/api/screenshot` | 截手机屏到 `runs/manual/` |
| POST | `/api/reset` | 重置 App 到首次启动（运行中 409） |
| POST | `/api/llm/ping` | 最小请求验证模型连通 |

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `WORKBENCH_PORT` | `5190` | 工作台端口 |
| `APP_URL` | 自动（优先复用 `http://127.0.0.1:5183`，否则拉起 Vite） | 指定已有预览服务地址 |
| `CHROME_PATH` | 自动探测 ms-playwright / Chrome / Edge | 浏览器可执行文件 |
| `WORKBENCH_HEADLESS` | 关 | 设为 `1` 无头运行（CI 用，看不到窗口） |
| `LLM_API_KEY` / `DEEPSEEK_API_KEY` | 无（可选回退读上级 `Xiaonuo-main/backend/.env`） | 模型 Key |
| `LLM_BASE_URL` | `https://api.deepseek.com/v1` | OpenAI 兼容端点 |
| `LLM_MODEL` | `deepseek-flash` | 模型名 |
| `LLM_VISION` | 关 | `1` 时随消息附带截图（需视觉模型） |
| `LLM_MAX_TOKENS` | `900` | 单次回复上限（200–4096） |

## 已知边界（如实说明）

- **不是真机/模拟器**：测的是 `preview/` 浏览器预览壳里的同一套 `.uvue` 页面 + mock 后端，相机扫码、语音、文件选择、推送、系统键盘、返回键物理事件仍以 HBuilderX 真机为准（预览壳里「扫智诺二维码」返回演示码，文件选择如实提示不支持）。
- **AI 操作的是服务端浏览器窗口**：所以必须用 `npm run workbench` 自动弹出的窗口；额外打开的标签只能手动体验或围观（SSE 同步显示步骤与截图）。
- **文本 DOM 快照为主**：默认不发送截图给模型（DeepSeek flash 不支持视觉）；`LLM_VISION=1` 仅对支持 `image_url` 的端点有效。模型偶尔会多步试探或走弯路，受最大步数约束，结果以页面文本/路由为准。
- **状态是内存 mock**：重置 = 清 `localStorage` 的 `xn.mock:*` 并刷新 iframe；模拟时钟偏移只影响当前 iframe 生命周期，刷新后归零。
- **单次串行**：同一时间只允许一个自动测试运行；运行期间会禁用会破坏状态的手动操作（重置/刷新/直达/拾取/切设备），但缩放、旋转、截屏、停止仍可用。
- **日志里的网络**：来自包装 mock 后端的 `request` / `openChat`，不是真实 HTTP 抓包；控制台只转发 `console.error/warn` 与未捕获异常。
- **安全**：服务只绑定 `127.0.0.1`，`runs/` 静态服务做了路径穿越校验，Key 只在服务端使用、不会出现在 `/api/config` 或前端。
