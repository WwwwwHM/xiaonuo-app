// 预览壳自动化冒烟：真实渲染 .uvue 页面 + 内存 mock 后端，按用户主路径走通 Android MVP 六模块，
// 逐步截图到 preview/screenshots/，任何页面异常、控制台错误或流程断言失败都会使脚本非零退出。
// 用法：npm run verify:preview
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'

const previewDir = path.dirname(fileURLToPath(import.meta.url))
const shotsDir = path.join(previewDir, 'screenshots')
fs.mkdirSync(shotsDir, { recursive: true })
for (const file of fs.readdirSync(shotsDir)) if (file.endsWith('.png')) fs.unlinkSync(path.join(shotsDir, file))

function findChrome() {
  const candidates = [process.env.CHROME_PATH]
  const localAppData = process.env.LOCALAPPDATA || ''
  const pwRoot = path.join(localAppData, 'ms-playwright')
  if (fs.existsSync(pwRoot)) {
    for (const dir of fs.readdirSync(pwRoot).filter(name => name.startsWith('chromium-')).sort().reverse()) {
      candidates.push(path.join(pwRoot, dir, 'chrome-win64', 'chrome.exe'))
      candidates.push(path.join(pwRoot, dir, 'chrome-win', 'chrome.exe'))
    }
  }
  candidates.push(
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  )
  return candidates.filter(Boolean).find(candidate => fs.existsSync(candidate))
}

const chromePath = findChrome()
if (!chromePath) {
  console.error('未找到可用的 Chromium/Chrome/Edge，可通过环境变量 CHROME_PATH 指定')
  process.exit(1)
}

const server = await createServer({
  configFile: path.join(previewDir, 'vite.config.ts'),
  logLevel: 'error',
  server: { port: 5184, strictPort: false }
})
await server.listen()
const baseUrl = server.resolvedUrls.local[0]
const browser = await chromium.launch({ executablePath: chromePath, headless: true })
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'zh-CN' })
const page = await context.newPage()

const pageErrors = []
const consoleErrors = []
const screenshots = []
const steps = []
page.on('pageerror', error => pageErrors.push(error.message))
page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })

function expect(condition, message) {
  if (!condition) throw new Error(message)
}

async function shot(name) {
  // 截图前收起上一步的瞬时 toast，避免遮挡页面内容。
  await page.evaluate(() => { const box = document.getElementById('preview-toast'); if (box) box.style.display = 'none' })
  await page.waitForTimeout(140)
  await page.screenshot({ path: path.join(shotsDir, name + '.png') })
  screenshots.push(name + '.png')
}

const waitChatIdle = () => page.waitForFunction(() => {
  const send = document.querySelector('.chat__send')
  return !!send && (send.textContent || '').includes('发送') && !document.querySelector('.chat__stop')
}, null, { timeout: 10000 })
const scrollChatBottom = () => page.evaluate(() => { const el = document.querySelector('.chat__scroll'); if (el) el.scrollTop = el.scrollHeight })
const scrollPageTop = () => page.evaluate(() => { const el = document.querySelector('.xn-page'); if (el) el.scrollTop = 0 })

async function step(name, fn) {
  const startedAt = Date.now()
  try {
    await fn()
    steps.push({ name, ok: true, ms: Date.now() - startedAt })
    console.log('PASS  ' + name)
  } catch (error) {
    steps.push({ name, ok: false, ms: Date.now() - startedAt, error: error.message })
    console.log('FAIL  ' + name + ' → ' + error.message)
    throw error
  }
}

const waitRoute = (routePath) => page.waitForFunction(
  expected => !!(window.__xnPreview && window.__xnPreview.route && window.__xnPreview.route.path === expected),
  routePath, { timeout: 6000 }
)
const waitText = (text) => page.locator(`text=${text}`).first().waitFor({ state: 'visible', timeout: 6000 })
const click = async (selector) => { await page.locator(selector).first().click() }
const fill = async (selector, value) => { await page.locator(selector).first().fill(value) }
async function waitToast(text) {
  await page.waitForFunction(expected => {
    const box = document.getElementById('preview-toast')
    const label = document.getElementById('preview-toast-text')
    return !!box && !!label && box.style.display !== 'none' && (label.textContent || '').includes(expected)
  }, text, { timeout: 4000 })
}
const settle = (ms = 130) => page.waitForTimeout(ms)

let failure = null
try {
  // ---------- 1. 隐私同意门 ----------
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' })
  await step('启动 → 未同意先到隐私同意门（不发任何业务请求）', async () => {
    await waitRoute('pages/privacy/privacy')
    await waitText('开始前，请先了解我们如何保护你的资料')
    await waitText('同意前，我们不会上传任何资料，也不会初始化第三方 SDK')
    const storageKeys = await page.evaluate(() => Object.keys(window.localStorage))
    expect(storageKeys.every(key => !key.includes('token')), '同意前不应存在登录 token：' + storageKeys.join(','))
    await shot('01-privacy-gate')
  })

  await step('隐私门「暂不同意」只展示说明，不进入应用', async () => {
    await click('.xn-btn:has-text("暂不同意")')
    await waitText('你选择暂不同意')
    expect((await page.evaluate(() => window.__xnPreview.route.path)) === 'pages/privacy/privacy', '暂不同意不应跳转')
    await click('.xn-btn:has-text("重新查看协议")')
    await waitText('同意并继续')
  })

  await step('同意隐私后进入登录页', async () => {
    await click('.xn-btn:has-text("同意并继续")')
    await waitRoute('pages/login/login')
    await waitText('以游客身份继续')
    await shot('02-login')
  })

  // ---------- 2. 游客登录 + 复诊准备单 ----------
  let motherSuffix = ''
  await step('游客登录 → 复诊首页空态', async () => {
    await click('.xn-btn:has-text("以游客身份继续")')
    await waitRoute('pages/visits/visits')
    await waitText('新建本次复诊准备单')
    await shot('03-visits-empty')
  })

  await step('新建复诊准备单 → 准备单编辑页', async () => {
    await click('.xn-btn:has-text("新建本次复诊准备单")')
    await waitRoute('pages/visit/visit')
    await waitText('复诊时间与地点')
    await shot('04-visit-edit')
  })

  const Q1 = '下次复查要查哪些项目？'
  const Q2 = '这个免疫组化是什么意思？'
  const Q3 = '饮食上要注意什么？'
  await step('填写时间地点、添加 3 个问题并标记 2 个最想问（最想问在诊室排最前）', async () => {
    const plainInputs = page.locator('.xn-page input.xn-input:not(.edit__add-input)')
    await plainInputs.nth(0).fill('2027-01-10')
    await plainInputs.nth(1).fill('市肿瘤医院')
    await plainInputs.nth(2).fill('肿瘤内科')
    const expected = [Q1, Q2, Q3]
    for (let index = 0; index < expected.length; index++) {
      await fill('.edit__add-input', expected[index])
      await click('.edit__add-btn')
      await page.waitForFunction(count => document.querySelectorAll('.edit__question').length === count, index + 1, { timeout: 4000 })
      await settle(160)
    }
    for (const question of [Q1, Q2]) {
      const row = page.locator('.edit__question', { hasText: question })
      await row.locator('.edit__action', { hasText: '标为最想问' }).click()
      await row.locator('.edit__action', { hasText: '已标最想问' }).waitFor({ timeout: 4000 })
      await settle(160)
    }
    await waitText('已标记 2 / 3 个最想问')
  })

  await step('手写一条资料（便签）加入准备单', async () => {
    await click('.xn-btn:has-text("手写一条")')
    await page.locator('.xn-overlay .xn-sheet').waitFor({ state: 'visible' })
    await page.locator('.xn-overlay input').first().fill('出院小结要点')
    await page.locator('.xn-overlay textarea').first().fill('复诊时带医保卡和上次出院小结')
    await click('.xn-overlay .xn-btn:has-text("加入准备单")')
    await page.locator('.edit__material', { hasText: '出院小结要点' }).waitFor({ timeout: 4000 })
    await page.locator('.xn-overlay').waitFor({ state: 'detached', timeout: 2000 })
    await settle(120)
    await shot('05-visit-filled')
  })

  // ---------- 3. 诊室模式 + 完成就诊 + 结转 ----------
  await step('保存并进入诊室模式（最想问排前，大字逐题）', async () => {
    await click('.xn-btn:has-text("保存并进入诊室模式")')
    await waitRoute('pages/clinic/clinic')
    await waitText('诊室模式')
    await page.waitForFunction(() => document.querySelectorAll('.clinic__question').length === 3, null, { timeout: 4000 })
    const order = await page.locator('.clinic__question').allInnerTexts()
    expect(order[0].includes(Q1) && order[1].includes(Q2), '最想问的问题应排在最前：' + JSON.stringify(order))
    await shot('06-clinic')
  })

  await step('诊室记录：第 1 题问到并写答复，第 2 题标记已问不写答复，第 3 题不问；填写下次复诊日期', async () => {
    const card1 = page.locator('.clinic__card', { hasText: Q1 })
    await card1.locator('.clinic__ask').click()
    await card1.locator('.clinic__ask-text--on').waitFor({ timeout: 2000 })
    await card1.locator('textarea.clinic__answer').fill('3 个月后复查胃镜，必要时加做超声内镜。')
    const card2 = page.locator('.clinic__card', { hasText: Q2 })
    await card2.locator('.clinic__ask').click()
    await card2.locator('.clinic__ask-text--on').waitFor({ timeout: 2000 })
    await fill('.clinic__input', '2027-04-10')
    await shot('07-clinic-answers')
  })

  await step('完成就诊二次确认 → 答复留档，未问/未记答复的 2 题结转', async () => {
    await click('.clinic__btn--primary:has-text("完成本次就诊")')
    await page.locator('.xn-sheet').waitFor({ state: 'visible' })
    await waitText('完成本次就诊？')
    const sheetText = await page.locator('.xn-sheet').innerText()
    expect(sheetText.includes('「2」个问题会带到下次'), '确认弹层应提示 2 个问题带到下次：' + sheetText)
    await shot('08-clinic-confirm')
    await click('.xn-btn--primary:has-text("确认完成")')
    await waitText('本次就诊已记录')
    await waitText('已记录 1 条医生答复')
    await waitText('已带回 2 个没问完 / 没记答复的问题')
    await waitText('下次复诊：2027年4月10日')
    await shot('09-clinic-done')
  })

  await step('下一张准备单已生成：带回 2 题 + 1 份资料，已设下次复诊日期', async () => {
    await click('.clinic__btn--primary:has-text("查看下次准备单")')
    await waitRoute('pages/visit/visit')
    await page.waitForFunction(() => document.querySelectorAll('.edit__question').length === 2, null, { timeout: 4000 })
    const carried = await page.locator('.edit__question-text').allInnerTexts()
    expect(carried.includes(Q2) && carried.includes(Q3), '下一张准备单应带回 Q2/Q3：' + JSON.stringify(carried))
    expect(!carried.includes(Q1), '已问且已记答复的 Q1 不应结转')
    const tags = await page.locator('.edit__question-source').allInnerTexts()
    expect(tags.filter(tag => tag === '上次带回').length >= 2, '结转问题应标注「上次带回」：' + JSON.stringify(tags))
    await waitText('出院小结要点')
    await waitText('手写记录 · 随准备单保存')
    const nextDate = await page.locator('.xn-page input.xn-input').first().inputValue()
    expect(nextDate === '2027-04-10', '下一张准备单日期应为 2027-04-10，实际 ' + nextDate)
    await shot('10-next-visit')
  })

  await step('返回查看刚完成的就诊记录 → 回复诊首页看到当前准备单', async () => {
    await click('.xn-topbar__back')
    await waitRoute('pages/visit/visit')
    await waitText('这次就诊已记录完成')
    await waitText('已补记 1 条医生答复')
    await shot('11-completed-visit')
    await click('.xn-topbar__back')
    await waitRoute('pages/visits/visits')
    await waitText('上次带回 2 个')
    await shot('12-visits-prep')
  })

  // ---------- 4. 资料：粘贴报告 → 报告详情 → 用报告问小诺 ----------
  await step('资料页 → 粘贴报告文字 → 术语提取与报告详情', async () => {
    await click('[data-tab="pages/records/records"]')
    await waitRoute('pages/records/records')
    await waitText('粘贴报告文字')
    await shot('13-records')
    await click('.records__action:has-text("粘贴报告文字")')
    await waitRoute('pages/report-new/report-new')
    await fill('.xn-page input.xn-input', '胃镜病理报告（演示）')
    await fill('.xn-page textarea.xn-textarea', '病理诊断：（胃窦）慢性炎伴轻度不典型增生，局灶肠上皮化生。免疫组化：CK7(+)，CDX2(+)，Ki-67 约 10%。切缘阴性，淋巴结 0/12 枚。')
    await shot('14-report-new')
    await click('.xn-btn--primary:has-text("整理成我的报告")')
    await waitRoute('pages/report/report')
    await page.locator('.report__title', { hasText: '胃镜病理报告（演示）' }).waitFor({ timeout: 5000 })
    await page.locator('.report__terms .xn-chip').first().waitFor({ state: 'visible', timeout: 4000 })
    const chips = await page.locator('.report__terms .xn-chip').allInnerTexts()
    expect(chips.some(item => item.includes('免疫组化')), '应提取出术语「免疫组化」：' + JSON.stringify(chips))
    await shot('15-report')
    await click('.xn-btn--secondary:has-text("加入本次复诊资料")')
    await waitToast('已加入本次复诊资料')
  })

  await step('用这份报告问小诺：带到问小诺上下文并流式回答', async () => {
    await click('.xn-btn--primary:has-text("用这份报告问小诺")')
    await waitRoute('pages/chat/chat')
    await waitText('正在咨询')
    await waitText('报告：胃镜病理报告（演示）')
    await waitText('回答由 AI 生成，可能存在错误')
    await shot('16-chat-context')
    await fill('.chat__input', '这份报告里的免疫组化是什么意思？')
    await click('.chat__send')
    await page.locator('.chat__bubble--ai .chat__msg-text', { hasText: '复诊时可以先把自己的疑问按条写下来' }).waitFor({ state: 'visible', timeout: 8000 })
    await waitText('就你上传的这份报告（演示）')
    await waitChatIdle()
    await scrollChatBottom()
    await settle(80)
    await shot('17-chat-reply')
  })

  await step('对话里的问题可记到复诊单；清空对话需二次确认', async () => {
    await click('.chat__save-link')
    await waitToast('已记到本次复诊准备单')
    await settle(180)
    await click('.xn-topbar__action-text:has-text("清空对话")')
    await waitToast('再点一次「清空对话」确认')
    await click('.xn-topbar__action-text:has-text("清空对话")')
    await page.locator('.chat__welcome').waitFor({ state: 'visible', timeout: 3000 })
    const rows = await page.locator('.chat__row').count()
    expect(rows === 0, '清空对话后不应保留消息气泡，实际 ' + rows)
  })

  // ---------- 5. 智诺病理分享结果 + 追问 ----------
  await step('资料页扫智诺二维码（预览演示码）→ 病理结果逐块渲染 + 边界说明', async () => {
    await click('[data-tab="pages/records/records"]')
    await waitRoute('pages/records/records')
    await click('.records__action:has-text("扫智诺二维码")')
    await waitRoute('pages/pathology/pathology')
    await waitText('病理分析结果（演示数据）')
    await waitText('智诺（希诺 MSAC）')
    await waitText('不替代医生诊断与正式病理报告')
    const blocks = await page.locator('.path__block').count()
    expect(blocks >= 5, 'Markdown 块应逐块渲染，实际块数 ' + blocks)
    await shot('18-pathology')
  })

  await step('向小诺追问智诺结果：仅带分享码建上下文，再问一次', async () => {
    await click('.xn-btn--primary:has-text("向小诺追问这份结果")')
    await waitRoute('pages/chat/chat')
    await page.locator('.chat__context-title', { hasText: '智诺病理结果' }).waitFor({ timeout: 3000 })
    await shot('19-chat-pathology')
    await fill('.chat__input', '切缘阴性是什么意思？')
    await click('.chat__send')
    await page.locator('.chat__bubble--ai .chat__msg-text', { hasText: '这份智诺结果仅作整理展示' }).waitFor({ state: 'visible', timeout: 8000 })
    await waitChatIdle()
    await scrollChatBottom()
    await settle(80)
    await shot('20-chat-pathology-reply')
  })

  // ---------- 6. 成员切换与隔离 ----------
  await step('我的 → 家庭成员：新增「母亲」并切换，资料按成员隔离', async () => {
    await click('[data-tab="pages/profile/profile"]')
    await waitRoute('pages/profile/profile')
    await waitText('我的')
    await shot('21-profile')
    await click('.profile__entry:has-text("家庭成员管理")')
    await waitRoute('pages/members/members')
    const inputs = page.locator('.xn-page input.xn-input')
    await inputs.nth(0).fill('母亲')
    await inputs.nth(1).fill('母亲')
    await inputs.nth(2).fill('58')
    await click('.xn-btn--secondary:has-text("添加成员")')
    await page.locator('.members__row', { hasText: '母亲' }).waitFor({ state: 'visible', timeout: 4000 })
    motherSuffix = await page.locator('.members__row', { hasText: '母亲' }).locator('.members__meta').innerText()
    expect(motherSuffix.includes('58'), '新增成员应显示年龄：' + motherSuffix)
    await scrollPageTop()
    await shot('22-members')
    await click('.members__row:has-text("母亲") .xn-btn:has-text("切换")')
    await waitRoute('pages/profile/profile')
    await settle(220)
    await click('[data-tab="pages/visits/visits"]')
    await waitRoute('pages/visits/visits')
    await waitText('母亲的复诊')
    await waitText('新建本次复诊准备单')
    await shot('23-visits-mother-empty')
  })

  await step('切回本人成员：原复诊准备单数据仍在', async () => {
    await click('[data-tab="pages/profile/profile"]')
    await waitRoute('pages/profile/profile')
    await click('.profile__entry:has-text("家庭成员管理")')
    await waitRoute('pages/members/members')
    await click('.members__row .xn-btn:has-text("切换")')
    await waitRoute('pages/profile/profile')
    await settle(220)
    await click('[data-tab="pages/visits/visits"]')
    await waitRoute('pages/visits/visits')
    await waitText('上次带回 2 个')
  })

  // ---------- 7. 我的：隐私查看/导出/退出登录/注销账号 ----------
  await step('隐私政策只读页可返回；导出账号数据摘要', async () => {
    await click('[data-tab="pages/profile/profile"]')
    await waitRoute('pages/profile/profile')
    await click('.profile__entry:has-text("隐私政策与权限说明")')
    await waitRoute('pages/privacy/privacy')
    await waitText('隐私政策与权限说明')
    await click('.xn-btn--secondary:has-text("返回")')
    await waitRoute('pages/profile/profile')
    await click('.profile__entry:has-text("导出我的账号数据")')
    await page.locator('.xn-sheet').waitFor({ state: 'visible', timeout: 4000 })
    const exported = await page.locator('textarea.profile__export').inputValue()
    expect(exported.includes('"exportedAt"') && exported.includes('"reports"'), '导出摘要应包含 exportedAt/reports：' + exported.slice(0, 80))
    await shot('24-profile-export')
    await click('.xn-sheet .xn-btn--primary:has-text("关闭")')
    await page.locator('.xn-sheet').waitFor({ state: 'detached', timeout: 3000 })
  })

  // ---------- 8. 定时提醒（应用内） ----------
  await step('我的 → 定时提醒：示例填入 → 小诺整理出核对卡片 → 确认创建任务', async () => {
    await click('.profile__entry:has-text("定时提醒")')
    await waitRoute('pages/reminders/reminders')
    await waitText('把要记的事，告诉小诺')
    await waitText('还没有提醒任务')
    await shot('25-reminders-empty')
    await click('.reminders__example:has-text("每天晚上8点提醒我按医嘱服药")')
    const exampleValue = await page.locator('textarea.reminders__input').inputValue()
    expect(exampleValue === '每天晚上8点提醒我按医嘱服药', '点击示例应填入输入框：' + exampleValue)
    await click('.reminders__send')
    await page.locator('.reminders__candidate').waitFor({ state: 'visible', timeout: 5000 })
    const candidateText = await page.locator('.reminders__candidate').innerText()
    expect(candidateText.includes('按医嘱服药'), '核对卡片应显示提醒标题：' + candidateText)
    expect(candidateText.includes('每天') && candidateText.includes('20:00'), '核对卡片应显示每天 20:00：' + candidateText)
    expect(candidateText.includes('首次提醒'), '核对卡片应显示首次提醒时间：' + candidateText)
    await shot('26-reminders-candidate')
    await click('.reminders__confirm')
    await waitText('已生成提醒任务')
    await page.locator('.reminders__task').first().waitFor({ state: 'visible', timeout: 4000 })
    const taskText = await page.locator('.reminders__task').first().innerText()
    expect(taskText.includes('按医嘱服药') && taskText.includes('进行中'), '任务卡应显示标题与进行中：' + taskText)
    expect(taskText.includes('下次提醒'), '进行中的任务应显示下次提醒时间：' + taskText)
    await page.evaluate(() => { const el = document.querySelector('.reminders'); if (el) el.scrollTop = el.scrollHeight })
    await settle(120)
    await shot('27-reminders-created')
  })

  await step('前往问小诺再回到定时提醒；缺少时间时先追问，补充后创建第二条', async () => {
    await click('.reminders__created-chat')
    await waitRoute('pages/chat/chat')
    await click('[data-tab="pages/profile/profile"]')
    await waitRoute('pages/profile/profile')
    await click('.profile__entry:has-text("定时提醒")')
    await waitRoute('pages/reminders/reminders')
    await page.locator('.reminders__task').first().waitFor({ state: 'visible', timeout: 4000 })
    await click('.reminders__new')
    await fill('textarea.reminders__input', '提醒我记录血压')
    await click('.reminders__send')
    await waitText('还需要确认')
    expect(await page.locator('.reminders__candidate').count() === 0, '缺少时间时不应出现核对卡片')
    const clarifyText = await page.locator('.reminders__msg--assistant').last().innerText()
    expect(clarifyText.includes('具体几点几分提醒'), '追问应说明缺少具体时间：' + clarifyText)
    await shot('28-reminders-clarify')
    await fill('textarea.reminders__input', '每天早上7点')
    await click('.reminders__send')
    await page.locator('.reminders__candidate').waitFor({ state: 'visible', timeout: 5000 })
    const secondCandidate = await page.locator('.reminders__candidate').innerText()
    expect(secondCandidate.includes('记录血压'), '补充后应保留提醒标题：' + secondCandidate)
    expect(secondCandidate.includes('每天') && secondCandidate.includes('07:00'), '补充后应整理出每天 07:00：' + secondCandidate)
    await click('.reminders__confirm')
    await waitText('已生成提醒任务')
    await page.locator('.reminders__task').nth(1).waitFor({ state: 'visible', timeout: 4000 })
    const sectionText = await page.locator('.reminders__section').innerText()
    expect(sectionText.includes('2 项'), '任务列表应为 2 项：' + sectionText.slice(0, 60))
  })

  await step('取消提醒需二次确认：取消后状态变为已取消且不再显示下次提醒', async () => {
    await page.evaluate(() => { const el = document.querySelector('.reminders'); if (el) el.scrollTop = el.scrollHeight })
    await settle(120)
    await click('.reminders__task:has-text("记录血压") .reminders__task-cancel')
    await page.locator('.xn-sheet').waitFor({ state: 'visible', timeout: 3000 })
    await waitText('取消这条提醒？')
    await shot('29-reminders-cancel-sheet')
    await click('.xn-sheet .xn-btn--danger:has-text("确认取消")')
    await page.locator('.xn-sheet').waitFor({ state: 'detached', timeout: 3000 })
    await page.waitForFunction(() => {
      const card = [...document.querySelectorAll('.reminders__task')].find(item => (item.textContent || '').includes('记录血压'))
      return !!card && (card.textContent || '').includes('已取消') && !(card.textContent || '').includes('下次提醒')
    }, null, { timeout: 4000 })
    await shot('30-reminders-cancelled')
    await click('.reminders__back')
    await waitRoute('pages/profile/profile')
  })

  // ---------- 9. 会话历史 + 对话内提醒收件箱 ----------
  await step('问小诺 → 历史：列出当前成员的对话，当前对话有标记，可重命名并打开旧对话', async () => {
    await click('[data-tab="pages/chat/chat"]')
    await waitRoute('pages/chat/chat')
    await click('.chat__history-link')
    await waitRoute('pages/history/history')
    await waitText('只看当前成员')
    await page.waitForFunction(() => document.querySelectorAll('.history__item').length >= 2, null, { timeout: 4000 })
    const titles = await page.locator('.history__title').allInnerTexts()
    expect(titles.includes('这份报告里的免疫组化是什么意思？'), '历史应包含报告对话：' + JSON.stringify(titles))
    expect(titles.includes('切缘阴性是什么意思？'), '历史应包含病理追问对话：' + JSON.stringify(titles))
    const currentItem = page.locator('.history__item', { hasText: '切缘阴性是什么意思？' })
    expect(await currentItem.locator('.xn-pill').count() === 1, '当前所在对话应标「当前」')
    const metaText = await page.locator('.history__meta').first().innerText()
    expect(metaText.includes('·'), '历史项应显示上下文与更新时间：' + metaText)
    await shot('31-history-list')

    await click('.history__item:has-text("这份报告里的免疫组化是什么意思？") .history__rename')
    await page.locator('.xn-sheet').waitFor({ state: 'visible', timeout: 3000 })
    await fill('.history__rename-input', '免疫组化报告解读')
    await click('.history__rename-save')
    await page.locator('.xn-sheet').waitFor({ state: 'detached', timeout: 3000 })
    await waitText('免疫组化报告解读')
    await shot('32-history-renamed')

    await click('.history__item:has-text("免疫组化报告解读") .history__open')
    await waitRoute('pages/chat/chat')
    await waitText('这份报告里的免疫组化是什么意思？')
    await waitText('就你上传的这份报告（演示）')
    await page.locator('.chat__context-title', { hasText: '这份报告的内容' }).waitFor({ state: 'visible', timeout: 3000 })
    expect(await page.locator('.chat__reminder').count() === 0, '未到点的提醒不应出现在对话里')
    await shot('33-history-opened')
  })

  await step('清空对话 = 另起新对话，原对话仍在历史；到期提醒在问小诺内送达且不重复', async () => {
    await click('.xn-topbar__action-text:has-text("清空对话")')
    await waitToast('再点一次「清空对话」确认')
    await click('.xn-topbar__action-text:has-text("清空对话")')
    await page.locator('.chat__welcome').waitFor({ state: 'visible', timeout: 3000 })
    expect(await page.locator('.chat__row').count() === 0, '清空对话后不应保留消息气泡')

    await click('.chat__history-link')
    await waitRoute('pages/history/history')
    await page.waitForFunction(() => document.querySelectorAll('.history__item').length >= 2, null, { timeout: 4000 })
    const keptTitles = await page.locator('.history__title').allInnerTexts()
    expect(keptTitles.includes('免疫组化报告解读'), '清空对话后原对话仍应保留在历史：' + JSON.stringify(keptTitles))
    expect(await page.locator('.history__item .xn-pill').count() === 0, '清空对话后历史里不应有当前标记')

    // 模拟时间前进 13 小时：每天 20:00 的「按医嘱服药」提醒到期，打开这段对话时由收件箱送达。
    await page.evaluate(() => { window.__xnPreview.advanceMockTime(13 * 3600 * 1000) })
    await click('.history__item:has-text("切缘阴性是什么意思？") .history__open')
    await waitRoute('pages/chat/chat')
    await page.locator('.chat__reminder').waitFor({ state: 'visible', timeout: 8000 })
    const cardText = await page.locator('.chat__reminder').innerText()
    expect(cardText.includes('定时提醒'), '提醒卡片应标注定时提醒：' + cardText)
    expect(cardText.includes('按医嘱服药'), '提醒卡片应显示提醒标题：' + cardText)
    expect(/原定 \d{4}-\d{2}-\d{2} 20:00:00/.test(cardText), '提醒卡片应显示到点时间：' + cardText)
    expect(cardText.includes('到了约定时间由小诺在这里送达'), '提醒卡片应说明送达方式：' + cardText)
    await page.locator('.chat__reminder').scrollIntoViewIfNeeded()
    await settle(160)
    await shot('34-chat-reminder')

    // 再次切换页面回来：已读提醒不重复追加。
    await click('[data-tab="pages/profile/profile"]')
    await waitRoute('pages/profile/profile')
    await click('[data-tab="pages/chat/chat"]')
    await waitRoute('pages/chat/chat')
    await settle(500)
    expect(await page.locator('.chat__reminder').count() === 1, '已读提醒不应重复送进对话')
  })

  await step('历史里删除一段对话需二次确认；清空全部需输入确认文字', async () => {
    await click('.chat__history-link')
    await waitRoute('pages/history/history')
    await page.waitForFunction(() => document.querySelectorAll('.history__item').length === 2, null, { timeout: 4000 })

    await click('.history__item:has-text("免疫组化报告解读") .history__delete')
    await page.locator('.xn-sheet').waitFor({ state: 'visible', timeout: 3000 })
    await waitText('删除这段对话？')
    await waitText('删除后这段对话的消息与上下文无法恢复')
    await shot('35-history-delete-confirm')
    await click('.history__delete-confirm')
    await page.locator('.xn-sheet').waitFor({ state: 'detached', timeout: 3000 })
    await waitToast('已删除对话')
    await page.waitForFunction(() => document.querySelectorAll('.history__item').length === 1, null, { timeout: 3000 })
    const leftTitles = await page.locator('.history__title').allInnerTexts()
    expect(!leftTitles.includes('免疫组化报告解读') && leftTitles.includes('切缘阴性是什么意思？'), '删除后列表只剩另一段对话：' + JSON.stringify(leftTitles))
    await shot('36-history-after-delete')

    await click('.history__clear')
    await page.locator('.xn-sheet').waitFor({ state: 'visible', timeout: 3000 })
    await waitText('请完整输入「清空历史对话」以确认')
    await click('.history__clear-confirm')
    await page.locator('.xn-sheet .xn-error', { hasText: '请完整输入「清空历史对话」' }).waitFor({ state: 'visible', timeout: 3000 })
    await fill('.history__clear-input', '清空历史对话')
    await shot('37-history-clear-confirm')
    await click('.history__clear-confirm')
    await page.locator('.xn-sheet').waitFor({ state: 'detached', timeout: 3000 })
    await waitToast('已清空历史对话')
    await waitText('还没有对话历史')
    expect(await page.locator('.history__item').count() === 0, '清空全部后不应有历史对话')
    await shot('38-history-cleared')

    await click('.xn-topbar__back')
    await waitRoute('pages/chat/chat')
    await click('[data-tab="pages/profile/profile"]')
    await waitRoute('pages/profile/profile')
  })

  await step('退出登录 → 重新游客进入；注销账号需输入完整确认文字', async () => {
    await click('.xn-btn--quiet:has-text("退出登录")')
    await waitRoute('pages/login/login')
    await click('.xn-btn:has-text("以游客身份继续")')
    await waitRoute('pages/visits/visits')
    await click('[data-tab="pages/profile/profile"]')
    await waitRoute('pages/profile/profile')
    await click('.xn-btn--danger:has-text("注销账号")')
    await page.locator('.xn-sheet').waitFor({ state: 'visible', timeout: 3000 })
    await fill('.xn-sheet input.xn-input', '注销')
    await click('.xn-sheet .xn-btn--danger:has-text("确认注销")')
    await waitText('请完整输入「注销小诺账户」')
    await fill('.xn-sheet input.xn-input', '注销小诺账户')
    await click('.xn-sheet .xn-btn--danger:has-text("确认注销")')
    await waitRoute('pages/login/login')
    await waitText('以游客身份继续')
    const token = await page.evaluate(() => window.localStorage.getItem('xn.mock:xn_token') ?? window.localStorage.getItem('xn.mock:token'))
    expect(!token, '注销后本地不应留 token：' + token)
    await shot('39-login-after-delete')
  })

  await step('全程无页面异常、无致命错误框', async () => {
    const fatal = await page.locator('.preview-fatal').count()
    expect(fatal === 0, '出现页面渲染错误框')
    expect(pageErrors.length === 0, 'pageerror: ' + pageErrors.join(' | '))
    const meaningful = consoleErrors.filter(text => !text.includes('favicon'))
    expect(meaningful.length === 0, 'console.error: ' + meaningful.join(' | '))
  })
} catch (error) {
  failure = error
  try {
    await page.screenshot({ path: path.join(shotsDir, '_failure.png') })
  } catch { /* 忽略 */ }
  console.log('\n页面错误：', pageErrors.join(' | ') || '（无）')
  console.log('控制台错误：', consoleErrors.join(' | ') || '（无）')
  try {
    console.log('当前路由：', await page.evaluate(() => JSON.stringify(window.__xnPreview?.route)))
    console.log('页面文本：', (await page.locator('#app').innerText()).slice(0, 300).replace(/\n/g, ' / '))
  } catch { /* 忽略 */ }
} finally {
  await browser.close()
  await server.close()
}

const passed = steps.filter(item => item.ok).length
console.log(`\nverify-preview: ${passed}/${steps.length} 步通过 · 截图 ${screenshots.length} 张（preview/screenshots/）`)
if (failure) {
  console.log('结果：FAIL — ' + failure.message)
  process.exit(1)
}
console.log('结果：PASS')
process.exit(0)
