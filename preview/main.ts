/// <reference types="vite/client" />
// 预览壳入口：用 Vite + Vue 在浏览器里渲染真实的 .uvue 页面与 core/composables，
// 通过 preview/mock/uni-adapter.ts 把 uni.* 接到内存 mock 后端，复刻 uni-app x 的页面栈与 tabBar 行为。
import { createApp, h, watch } from 'vue'
import type { App as VueApp } from 'vue'
import pagesConfig from '../pages.json'
import { createMockBackend } from './mock/backend'
import { createMockUni } from './mock/uni-adapter'
import { __beginPage, __endPage, __fireLaunch } from './shims/uni-app'
import type { PageHooks } from './shims/uni-app'
import '../styles/app.css'
import { useTheme } from '../composables/useTheme'
import './preview.css'
// 引入 App.uvue 以注册 onLaunch（installSessionHandlers）；壳层随后调用 __fireLaunch 触发。
import '../App.uvue'

type Query = Record<string, string>
interface RouteLocation { path: string; query: Query }

const pageModules = import.meta.glob('../pages/*/*.uvue', { eager: true }) as Record<string, { default: any }>
const routeMap: Record<string, any> = {}
for (const [key, module] of Object.entries(pageModules)) {
  // key 形如 ../pages/visits/visits.uvue → pages/visits/visits
  const path = key.replace(/^\.\.\//, '').replace(/\.uvue$/, '')
  routeMap[path] = module.default
}

const tabItems: { pagePath: string; text: string }[] = (pagesConfig as any).tabBar?.list || []
const tabPaths = new Set(tabItems.map(item => item.pagePath))
const firstPage: string = pagesConfig.pages[0].path

// ---------- 路由状态 ----------
let stack: RouteLocation[] = []
let current: RouteLocation = { path: firstPage, query: {} }
let app: VueApp | null = null
let hooks: PageHooks | null = null
let rendering = false
let queuedNav: (() => void) | null = null

// 注意放在路由状态声明与 mock uni 注入之后：immediate 回调里的 renderTabbar 会读取 current。

function parseUrl(url: string): RouteLocation {
  const raw = String(url || '')
  const hashIndex = raw.indexOf('#')
  const withoutHash = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw
  const [rawPath, rawQuery = ''] = withoutHash.split('?')
  const path = rawPath.replace(/^\/+/, '').replace(/\.uvue$/, '')
  const query: Query = {}
  for (const pair of rawQuery.split('&')) {
    if (!pair) continue
    const eq = pair.indexOf('=')
    const key = decodeURIComponent(eq >= 0 ? pair.slice(0, eq) : pair)
    const value = eq >= 0 ? pair.slice(eq + 1) : ''
    query[key] = decodeURIComponent(value.replace(/\+/g, ' '))
  }
  return { path, query }
}

function schedule(action: () => void): void {
  if (rendering) { queuedNav = action; return }
  action()
}

function doNavigateTo(url: string): void {
  schedule(() => {
    stack.push({ path: current.path, query: { ...current.query } })
    current = parseUrl(url)
    render()
  })
}

function doRedirectTo(url: string): void {
  schedule(() => {
    current = parseUrl(url)
    render()
  })
}

function doReLaunch(url: string): void {
  schedule(() => {
    stack = []
    current = parseUrl(url)
    render()
  })
}

function doSwitchTab(url: string): void {
  schedule(() => {
    stack = []
    current = parseUrl(url)
    render()
  })
}

function doNavigateBack(delta = 1): void {
  schedule(() => {
    const steps = Math.max(1, Math.floor(Number(delta) || 1))
    for (let index = 0; index < steps && stack.length > 0; index++) {
      const previous = stack.pop()!
      current = previous
    }
    render()
  })
}

// ---------- 预览壳 UI：toast / tabBar / 致命错误 ----------
let toastTimer: ReturnType<typeof setTimeout> | null = null
function showToast(title: string): void {
  const box = document.getElementById('preview-toast')
  const label = document.getElementById('preview-toast-text')
  if (!box || !label) return
  label.textContent = title || ''
  box.style.display = 'flex'
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { box.style.display = 'none' }, 2200)
}

function showFatal(error: unknown): void {
  const mount = document.getElementById('app')
  if (!mount) return
  const message = error instanceof Error ? (error.stack || error.message) : String(error)
  const box = document.createElement('div')
  box.className = 'preview-fatal'
  box.textContent = '页面执行出错（预览壳）：\n' + message
  mount.appendChild(box)
}

function renderTabbar(): void {
  const bar = document.getElementById('preview-tabbar')
  if (!bar) return
  if (!tabPaths.has(current.path)) {
    bar.style.display = 'none'
    bar.innerHTML = ''
    return
  }
  bar.style.display = 'flex'
  bar.innerHTML = ''
  for (const item of tabItems) {
    const active = item.pagePath === current.path
    const cell = document.createElement('div')
    cell.className = 'xn-tabbar__item'
    cell.setAttribute('data-tab', item.pagePath)
    const dot = document.createElement('div')
    dot.className = 'xn-tabbar__dot' + (active ? '' : ' xn-tabbar__dot--hidden')
    const label = document.createElement('span')
    label.className = 'xn-tabbar__text' + (active ? ' xn-tabbar__text--active' : '')
    label.textContent = item.text
    cell.appendChild(dot)
    cell.appendChild(label)
    cell.addEventListener('click', () => { if (!active) doSwitchTab('/' + item.pagePath) })
    bar.appendChild(cell)
  }
}

// ---------- 页面挂载 ----------
function render(): void {
  const mount = document.getElementById('app')
  if (!mount) return
  const page = routeMap[current.path]
  if (!page) {
    mount.innerHTML = ''
    showFatal(new Error('pages.json 中未找到页面：' + current.path))
    return
  }
  rendering = true
  try {
    if (hooks) {
      for (const callback of hooks.unload) {
        try { callback() } catch (error) { console.error('[preview] onUnload error', error) }
      }
    }
    if (app) { app.unmount(); app = null }
    mount.innerHTML = ''
    const pageHooks = __beginPage()
    const pageComponent = page
    const location = current
    app = createApp({
      name: 'PreviewPage',
      render: () => h(pageComponent, { key: location.path })
    })
    app.config.errorHandler = (error) => {
      console.error('[preview] page error:', error)
      showFatal(error)
    }
    app.mount(mount)
    mount.scrollTop = 0
    __endPage()
    hooks = pageHooks
    for (const callback of pageHooks.load) {
      try { callback(current.query) } catch (error) { console.error('[preview] onLoad error', error) }
    }
    for (const callback of pageHooks.show) {
      try { callback() } catch (error) { console.error('[preview] onShow error', error) }
    }
  } finally {
    rendering = false
  }
  renderTabbar()
  const pending = queuedNav
  queuedNav = null
  if (pending) pending()
  ;(window as any).__xnPreview.route = { path: current.path, query: { ...current.query } }
}

// ---------- mock 后端与 uni 全局 ----------
// 仅预览演示用：允许通过 __xnPreview.advanceMockTime 模拟时间前进，验证“提醒到期 → 对话内收件箱送达”。
const backend = createMockBackend({
  clock: () => new Date(Date.now() + (Number((window as any).__xnMockClockOffsetMs) || 0))
})
const mockUni = createMockUni(backend, {
  storage: {
    getItem: (key: string) => window.localStorage.getItem(key),
    setItem: (key: string, value: string) => window.localStorage.setItem(key, value),
    removeItem: (key: string) => window.localStorage.removeItem(key)
  },
  navigate: (action, url, delta) => {
    if (action === 'navigateTo' && url) doNavigateTo(url)
    else if (action === 'redirectTo' && url) doRedirectTo(url)
    else if (action === 'reLaunch' && url) doReLaunch(url)
    else if (action === 'switchTab' && url) doSwitchTab(url)
    else if (action === 'navigateBack') doNavigateBack(delta || 1)
  },
  toast: showToast
})
;(globalThis as any).uni = mockUni

// 预览壳（演示条 / 底部 tabBar）与页面共用同一份主题状态：把主题类挂到 <html>，CSS 变量对壳层也生效。
// 放在 mock uni 注入之后：useTheme 首次调用会读本地存储恢复上次选择的主题。
const { themeClass: shellThemeClass } = useTheme()
watch(shellThemeClass, () => {
  document.documentElement.className = shellThemeClass.value
  renderTabbar()
}, { immediate: true })
;(globalThis as any).getCurrentPages = () => [...stack, current].map(location => ({ route: location.path, options: location.query }))

function resetDemo(): void {
  for (const key of Object.keys(window.localStorage)) {
    if (key.startsWith('xn.mock:') || key === 'xn.theme.v1') window.localStorage.removeItem(key)
  }
  window.location.reload()
}

;(window as any).__xnPreview = {
  route: { path: current.path, query: {} },
  navigate: (url: string) => doNavigateTo(url),
  relaunch: (url: string) => doReLaunch(url),
  backend,
  reset: resetDemo,
  advanceMockTime: (ms: number) => {
    ;(window as any).__xnMockClockOffsetMs = (Number((window as any).__xnMockClockOffsetMs) || 0) + Number(ms || 0)
  }
}

const resetButton = document.getElementById('preview-reset')
if (resetButton) resetButton.addEventListener('click', resetDemo)

// 启动：触发 App.uvue 的 onLaunch（只做本地会话回调安装），再从 pages.json 第一个页面开始。
__fireLaunch({})
current = { path: firstPage, query: {} }
render()
