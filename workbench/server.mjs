// 小诺 APP 测试工作台服务端：
//   1. 复用或自动拉起 xiaonuo-app 的浏览器预览壳（Vite，端口 5183）；
//   2. 同源反向代理：工作台页面在 /workbench/，App 预览在 /，iframe 同源才能注入触摸桥与读取 DOM；
//   3. 用 Playwright 打开工作台窗口并持有 page 句柄：截图、LLM 自动点击都作用在用户眼前这块手机屏上；
//   4. SSE 把运行过程实时推给工作台页面。
import http from 'node:http'
import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { DEVICES, findDevice } from './lib/devices.mjs'
import { CASES, findCase } from './lib/cases.mjs'
import { chatCompletion, publicLlmConfig, resolveLlmConfig } from './lib/llm.mjs'
import { appFrame } from './lib/actions.mjs'
import { planNext, resetApp, runAgent } from './lib/agent.mjs'
import { buildReportMarkdown, persistRun, statusText } from './lib/report.mjs'

const workbenchDir = path.dirname(fileURLToPath(import.meta.url))
const appDir = path.resolve(workbenchDir, '..')
const publicDir = path.join(workbenchDir, 'public')
const runsDir = path.join(workbenchDir, 'runs')
fs.mkdirSync(runsDir, { recursive: true })

const PORT = Number(process.env.WORKBENCH_PORT) || 5190
const llmConfig = resolveLlmConfig()
let appTarget = null // { hostname, port, origin }

// ---------- 浏览器查找（与 preview/smoke.mjs 一致） ----------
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

// ---------- 复用 / 拉起 App 预览服务 ----------
async function probe(url) {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 1800)
    const response = await fetch(url, { signal: controller.signal })
    clearTimeout(timer)
    return response.ok || response.status === 304
  } catch { return false }
}

let viteServer = null
async function ensureAppServer() {
  const envUrl = process.env.APP_URL
  if (envUrl) {
    const parsed = new URL(envUrl)
    appTarget = { hostname: parsed.hostname, port: Number(parsed.port) || 80, origin: parsed.origin }
    return
  }
  const defaultUrl = 'http://127.0.0.1:5183/'
  if (await probe(defaultUrl)) {
    const parsed = new URL(defaultUrl)
    appTarget = { hostname: parsed.hostname, port: Number(parsed.port), origin: parsed.origin }
    return
  }
  const { createServer } = await import('vite')
  viteServer = await createServer({ configFile: path.join(appDir, 'preview', 'vite.config.ts'), logLevel: 'error' })
  await viteServer.listen()
  const resolved = viteServer.resolvedUrls.local[0]
  const parsed = new URL(resolved)
  appTarget = { hostname: parsed.hostname, port: Number(parsed.port), origin: parsed.origin }
}

// ---------- 同源反向代理（HTTP + WebSocket） ----------
function proxyHttp(req, res) {
  const headers = { ...req.headers, host: appTarget.hostname + ':' + appTarget.port }
  const proxyReq = http.request({ hostname: appTarget.hostname, port: appTarget.port, path: req.url, method: req.method, headers }, proxyRes => {
    res.writeHead(proxyRes.statusCode || 502, proxyRes.headers)
    proxyRes.pipe(res)
  })
  proxyReq.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('App 预览服务不可用（' + appTarget.origin + '）')
  })
  req.pipe(proxyReq)
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, 'http://127.0.0.1:' + PORT)
  const pathname = decodeURIComponent(requestUrl.pathname)
  try {
    if (pathname === '/workbench') { res.writeHead(302, { location: '/workbench/' }); res.end(); return }
    if (pathname.startsWith('/api/')) { await handleApi(req, res, requestUrl, pathname); return }
    if (pathname.startsWith('/runs/')) { serveRunFile(res, pathname); return }
    if (pathname.startsWith('/workbench/')) { serveStatic(res, pathname.slice('/workbench/'.length)); return }
    proxyHttp(req, res)
  } catch (error) {
    console.error('[workbench] 请求处理失败', pathname, error)
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: String(error && error.message || error) }))
  }
})

server.on('upgrade', (req, socket, head) => {
  // Vite HMR websocket：透传到预览服务
  if (!appTarget) { socket.destroy(); return }
  const target = net.connect(appTarget.port, appTarget.hostname, () => {
    let raw = req.method + ' ' + req.url + ' HTTP/' + req.httpVersion + '\r\n'
    for (let i = 0; i < req.rawHeaders.length; i += 2) raw += req.rawHeaders[i] + ': ' + req.rawHeaders[i + 1] + '\r\n'
    raw += '\r\n'
    target.write(raw)
    if (head && head.length) target.write(head)
    target.pipe(socket)
    socket.pipe(target)
  })
  target.on('error', () => socket.destroy())
  socket.on('error', () => target.destroy())
})

// ---------- 静态文件 ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' }

function serveStatic(res, relative) {
  const clean = path.normalize(relative || 'index.html').replace(/^([/\\])+/, '')
  const file = path.join(publicDir, clean || 'index.html')
  if (!file.startsWith(publicDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Not found'); return
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' })
  fs.createReadStream(file).pipe(res)
}

function serveRunFile(res, pathname) {
  const relative = pathname.slice('/runs/'.length)
  const file = path.join(runsDir, path.normalize(relative))
  if (!file.startsWith(runsDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Not found'); return
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' })
  fs.createReadStream(file).pipe(res)
}

// ---------- 运行状态与 SSE ----------
const runs = new Map() // id -> run
const sseClients = new Set()
let activeRun = null
let activeAbort = null
let browserPage = null
let browser = null

function listRuns() {
  if (!runs.size) {
    for (const dir of fs.readdirSync(runsDir)) {
      const file = path.join(runsDir, dir, 'report.json')
      if (!fs.existsSync(file)) continue
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (data && data.id) runs.set(data.id, data)
      } catch { /* 忽略损坏报告 */ }
    }
  }
  return [...runs.values()].sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
}

function summaryOf(run) {
  return {
    id: run.id, goal: run.goal, criteria: run.criteria, model: run.model, status: run.status, verdict: run.verdict || null,
    summary: run.summary || '', startedAt: run.startedAt, endedAt: run.endedAt || null, durationMs: run.durationMs || 0,
    stepCount: (run.steps || []).length, maxSteps: run.maxSteps, usage: run.usage || null, error: run.error || '',
    device: run.device || null, gateBlocked: run.gateBlocked || 0, verifyRejects: run.verifyRejects || 0
  }
}

function broadcast(event) {
  const payload = 'data: ' + JSON.stringify(event) + '\n\n'
  for (const res of sseClients) {
    try { res.write(payload) } catch { sseClients.delete(res) }
  }
}

function readJsonBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) { reject(new Error('请求体过大')); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) } catch (error) { reject(new Error('请求体不是合法 JSON')) }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(data))
}

function newRunId() {
  const d = new Date()
  const p = n => String(n).padStart(2, '0')
  const base = 'run-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())
  let id = base
  let suffix = 2
  while (runs.has(id) || fs.existsSync(path.join(runsDir, id))) id = base + '-' + (suffix++)
  return id
}

function readPages() {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(appDir, 'pages.json'), 'utf8'))
    return (config.pages || []).map(item => item.path)
  } catch { return [] }
}

async function handleApi(req, res, requestUrl, pathname) {
  if (pathname === '/api/config' && req.method === 'GET') {
    sendJson(res, 200, {
      llm: publicLlmConfig(llmConfig),
      devices: DEVICES,
      cases: CASES,
      pages: readPages(),
      version: '1.1.0'
    })
    return
  }

  if (pathname === '/api/events' && req.method === 'GET') {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no'
    })
    res.write(': connected\n\n')
    sseClients.add(res)
    const recent = [...runs.values()].sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))[0] || null
    res.write('data: ' + JSON.stringify({ type: 'hello', run: activeRun || recent, active: Boolean(activeRun) }) + '\n\n')
    const heartbeat = setInterval(() => { try { res.write(': ping\n\n') } catch { /* 忽略 */ } }, 15000)
    req.on('close', () => { clearInterval(heartbeat); sseClients.delete(res) })
    return
  }

  if (pathname === '/api/run' && req.method === 'POST') {
    const body = await readJsonBody(req)
    if (!llmConfig.apiKey) { sendJson(res, 400, { error: '未配置模型 API Key：请设置环境变量 LLM_API_KEY（或 DEEPSEEK_API_KEY）后重启工作台' }); return }
    if (activeRun && activeRun.status === 'running') { sendJson(res, 409, { error: '已有自动测试在运行，请先停止', runId: activeRun.id }); return }
    if (!browserPage || browserPage.isClosed()) { sendJson(res, 503, { error: '工作台浏览器窗口已关闭，请重新运行 npm run workbench' }); return }
    const preset = body.caseId ? findCase(String(body.caseId)) : null
    const goal = String(body.goal || preset?.goal || '').trim().slice(0, 2000)
    if (!goal) { sendJson(res, 400, { error: '请填写测试目标或选择内置用例' }); return }
    const criteria = String(body.criteria || preset?.criteria || '').trim().slice(0, 1000)
    const maxSteps = Math.max(3, Math.min(60, Number(body.maxSteps) || preset?.maxSteps || 25))
    const resetFirst = body.resetFirst !== false
    const id = newRunId()
    const run = {
      id, goal, criteria, maxSteps, model: llmConfig.model, device: body.device || null,
      resetFirst, status: 'running', verdict: null, summary: '', error: '',
      startedAt: new Date().toISOString(), endedAt: null, durationMs: 0,
      usage: { calls: 0, prompt_tokens: 0, completion_tokens: 0 },
      steps: [], current: null
    }
    const runDir = path.join(runsDir, id)
    fs.mkdirSync(runDir, { recursive: true })
    runs.set(id, run)
    activeRun = run
    activeAbort = new AbortController()
    sendJson(res, 200, { runId: id })
    broadcast({ type: 'run', run })
    ;(async () => {
      try {
        if (resetFirst) {
          broadcast({ type: 'run_note', runId: id, text: '正在把 App 重置到初始状态…' })
          await resetApp(browserPage)
        }
      } catch (error) {
        run.status = 'error'
        run.error = '重置 App 失败：' + String(error && error.message || error)
        run.summary = run.error
      }
      if (run.status === 'running') {
        await runAgent({ page: browserPage, run, runDir, llmConfig, broadcast, signal: activeAbort.signal })
      } else {
        run.endedAt = new Date().toISOString()
        run.durationMs = Date.now() - new Date(run.startedAt).getTime()
        persistRun(runDir, run)
        broadcast({ type: 'run', run })
        broadcast({ type: 'run_done', run })
      }
      if (activeRun === run) { activeRun = null; activeAbort = null }
    })().catch(error => {
      console.error('[workbench] run 执行异常', error)
    })
    return
  }

  if (pathname === '/api/run/stop' && req.method === 'POST') {
    if (activeAbort && activeRun && activeRun.status === 'running') {
      activeAbort.abort()
      broadcast({ type: 'run_note', runId: activeRun.id, text: '已请求停止，等待当前动作结束…' })
      sendJson(res, 200, { ok: true })
    } else {
      sendJson(res, 200, { ok: false, message: '当前没有运行中的测试' })
    }
    return
  }

  if (pathname === '/api/runs' && req.method === 'GET') {
    sendJson(res, 200, { runs: listRuns().map(summaryOf) })
    return
  }

  const runMatch = pathname.match(/^\/api\/runs\/([a-z0-9-]+)(\/report\.md)?$/)
  if (runMatch && req.method === 'GET') {
    const id = runMatch[1]
    let run = runs.get(id)
    if (!run) {
      const file = path.join(runsDir, id, 'report.json')
      if (fs.existsSync(file)) { try { run = JSON.parse(fs.readFileSync(file, 'utf8')); runs.set(id, run) } catch { /* 忽略 */ } }
    }
    if (!run) { sendJson(res, 404, { error: '未找到该测试报告' }); return }
    if (runMatch[2]) {
      res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' })
      res.end(buildReportMarkdown(run))
    } else {
      sendJson(res, 200, { run })
    }
    return
  }

  if (pathname === '/api/screenshot' && req.method === 'POST') {
    if (!browserPage || browserPage.isClosed()) { sendJson(res, 503, { error: '工作台浏览器窗口已关闭' }); return }
    const dir = path.join(runsDir, 'manual')
    fs.mkdirSync(dir, { recursive: true })
    const name = 'shot-' + Date.now() + '.png'
    try {
      await browserPage.locator('#phone-screen').screenshot({ path: path.join(dir, name), type: 'png', timeout: 8000 })
      sendJson(res, 200, { url: '/runs/manual/' + name })
    } catch (error) {
      sendJson(res, 500, { error: '截屏失败：' + String(error && error.message || error) })
    }
    return
  }

  if (pathname === '/api/reset' && req.method === 'POST') {
    if (!browserPage || browserPage.isClosed()) { sendJson(res, 503, { error: '工作台浏览器窗口已关闭' }); return }
    if (activeRun && activeRun.status === 'running') { sendJson(res, 409, { error: '自动测试运行中，不能重置' }); return }
    try { await resetApp(browserPage); sendJson(res, 200, { ok: true }) } catch (error) { sendJson(res, 500, { error: String(error && error.message || error) }) }
    return
  }

  if (pathname === '/api/llm/ping' && req.method === 'POST') {
    try {
      const reply = await chatCompletion(llmConfig, [{ role: 'user', content: '只回复 JSON：{"ok":true}' }], { json: true, maxTokens: 50, timeoutMs: 20000 })
      sendJson(res, 200, { ok: true, model: reply.model, ms: reply.ms, content: String(reply.content).slice(0, 80) })
    } catch (error) {
      sendJson(res, 200, { ok: false, error: String(error && error.message || error) })
    }
    return
  }

  // Dry-run 预演（参考 Freefall）：只看当前页面规划下一步，不执行任何动作、不改页面状态
  if (pathname === '/api/plan' && req.method === 'POST') {
    const body = await readJsonBody(req)
    if (!llmConfig.apiKey) { sendJson(res, 400, { error: '未配置模型 API Key：请设置环境变量 LLM_API_KEY（或 DEEPSEEK_API_KEY）后重启工作台' }); return }
    if (activeRun && activeRun.status === 'running') { sendJson(res, 409, { error: '自动测试运行中，先停止再预演', runId: activeRun.id }); return }
    if (!browserPage || browserPage.isClosed()) { sendJson(res, 503, { error: '工作台浏览器窗口已关闭，请重新运行 npm run workbench' }); return }
    const preset = body.caseId ? findCase(String(body.caseId)) : null
    const goal = String(body.goal || preset?.goal || '').trim().slice(0, 2000)
    if (!goal) { sendJson(res, 400, { error: '请填写测试目标或选择内置用例' }); return }
    const criteria = String(body.criteria || preset?.criteria || '').trim().slice(0, 1000)
    try {
      const plan = await planNext({ page: browserPage, goal, criteria, llmConfig })
      sendJson(res, 200, { plan, dryRun: true })
    } catch (error) {
      sendJson(res, 500, { error: '预演失败：' + String(error && error.message || error) })
    }
    return
  }

  // 工作台自检（参考 Freefall 的 doctor）：不调用模型，只做本地环境与依赖检查
  if (pathname === '/api/doctor' && req.method === 'GET') {
    const checks = []
    const add = (id, label, ok, detail, optional) => checks.push({ id, label, ok: Boolean(ok), detail: String(detail || ''), optional: Boolean(optional) })
    const nodeMajor = Number(process.versions.node.split('.')[0])
    add('node', 'Node.js', nodeMajor >= 18, 'v' + process.versions.node + (nodeMajor >= 18 ? '' : '（需要 ≥ 18）'))
    add('llm-key', '模型 Key', Boolean(llmConfig.apiKey), llmConfig.apiKey ? llmConfig.model + ' @ ' + llmConfig.baseUrl + ' · 来源 ' + llmConfig.keySource : '未找到 LLM_API_KEY / DEEPSEEK_API_KEY')
    const chromePath = findChrome()
    add('chrome', 'Chromium / Chrome / Edge', Boolean(chromePath), chromePath || '未找到浏览器（可用 CHROME_PATH 指定）')
    add('browser', '工作台主窗口', Boolean(browserPage && !browserPage.isClosed()), browserPage && !browserPage.isClosed() ? '已打开并持有 page 句柄' : '未打开（请用 npm run workbench 启动）')
    let previewOk = false
    if (appTarget) previewOk = await probe(appTarget.origin + '/')
    add('preview', 'App 预览服务', previewOk, appTarget ? appTarget.origin + (previewOk ? ' 可访问' : ' 无法访问') : '未初始化')
    const pages = readPages()
    add('pages', '页面清单（pages.json）', pages.length > 0, pages.length + ' 个页面')
    add('cases', '内置用例', CASES.length > 0, CASES.length + ' 个用例')
    let runsWritable = false
    try { fs.accessSync(runsDir, fs.constants.W_OK); runsWritable = true } catch { /* 不可写 */ }
    add('runs-dir', '报告目录可写', runsWritable, runsDir)
    const required = ['lib/guard.mjs', 'lib/agent.mjs', 'lib/actions.mjs', 'lib/snapshot.mjs', 'lib/report.mjs', 'public/app.js']
    const missing = required.filter(rel => !fs.existsSync(path.join(workbenchDir, rel)))
    add('files', '关键文件完整', missing.length === 0, missing.length ? '缺少：' + missing.join(', ') : required.length + ' 个文件齐全')
    const ok = checks.every(item => item.ok || item.optional)
    sendJson(res, 200, { ok, version: '1.1.0', checks, ts: new Date().toISOString() })
    return
  }

  sendJson(res, 404, { error: '未知接口：' + pathname })
}

// ---------- 启动 ----------
async function workbenchAlreadyRunning() {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 1200)
    const response = await fetch('http://127.0.0.1:' + PORT + '/api/config', { signal: controller.signal })
    clearTimeout(timer)
    if (!response.ok) return false
    const data = await response.json()
    return Boolean(data && data.llm && data.devices)
  } catch { return false }
}

async function main() {
  if (await workbenchAlreadyRunning()) {
    console.error('[workbench] 工作台已经在运行（端口 ' + PORT + '）：请直接查看已打开的工作台窗口；如需重启，请先关闭旧窗口。')
    process.exit(3)
  }
  await ensureAppServer()
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(PORT, '127.0.0.1', () => resolve())
    })
  } catch (error) {
    if (error && error.code === 'EADDRINUSE') {
      console.error('[workbench] 端口 ' + PORT + ' 已被其他程序占用：请关闭占用程序，或用环境变量 WORKBENCH_PORT 换一个端口。')
      if (viteServer) await viteServer.close().catch(() => {})
      process.exit(2)
    }
    throw error
  }
  const workbenchUrl = 'http://127.0.0.1:' + PORT + '/workbench/'
  console.log('┌──────────────────────────────────────────────────────────')
  console.log('│ 小诺 APP 测试工作台')
  console.log('│ 工作台地址 : ' + workbenchUrl)
  console.log('│ App 预览   : ' + appTarget.origin + '  （同源代理到 /）')
  console.log('│ 模型       : ' + llmConfig.model + ' @ ' + llmConfig.baseUrl + '  key=' + (llmConfig.apiKey ? '已配置(' + llmConfig.keySource + ')' : '未配置'))
  console.log('└──────────────────────────────────────────────────────────')

  const chromePath = findChrome()
  if (!chromePath) {
    console.log('[workbench] 未找到 Chromium/Chrome/Edge：可手动打开上面的工作台地址，但 LLM 自动测试需要服务端浏览器窗口（可用 CHROME_PATH 指定）')
    return
  }
  browser = await chromium.launch({
    executablePath: chromePath,
    headless: process.env.WORKBENCH_HEADLESS === '1',
    args: ['--window-size=1600,1040', '--window-position=30,20', '--disable-features=Translate', '--no-first-run']
  })
  const context = await browser.newContext({ viewport: { width: 1600, height: 1040 }, deviceScaleFactor: 1, locale: 'zh-CN' })
  browserPage = await context.newPage()
  browserPage.on('pageerror', error => console.error('[workbench pageerror]', error.message))
  browserPage.on('close', () => {
    if (activeAbort && activeRun && activeRun.status === 'running') activeAbort.abort()
  })
  await browserPage.goto(workbenchUrl + '?window=main', { waitUntil: 'domcontentloaded' })
  await browserPage.waitForFunction(() => {
    try {
      const frame = document.getElementById('phone-frame')
      return !!(window.__wbReady && frame && frame.contentWindow && frame.contentWindow.__xnPreview)
    } catch { return false }
  }, null, { timeout: 30000 })
  console.log('[workbench] 已打开工作台窗口；关闭该窗口或按 Ctrl+C 结束')

  const shutdown = async () => {
    try { if (activeAbort) activeAbort.abort() } catch { /* 忽略 */ }
    try { if (browser) await browser.close() } catch { /* 忽略 */ }
    try { if (viteServer) await viteServer.close() } catch { /* 忽略 */ }
    try { server.close() } catch { /* 忽略 */ }
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  browser.on('disconnected', () => {
    console.log('[workbench] 浏览器窗口已关闭，工作台退出')
    try { server.close() } catch { /* 忽略 */ }
    if (viteServer) viteServer.close().catch(() => {})
    process.exit(0)
  })
}

main().catch(error => {
  console.error('[workbench] 启动失败：', error)
  process.exit(1)
})
