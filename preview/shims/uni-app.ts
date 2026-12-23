// 浏览器预览壳对 @dcloudio/uni-app 生命周期 API 的最小等价实现。
// 页面 setup() 执行期间由壳层打开 collector，onLoad/onShow/onUnload 注册的回调被收集到当前页面桶，
// 挂载完成后壳层按 uni-app 生命周期顺序触发（onLoad(query) → onShow()）。
type Hook = (...args: any[]) => any

export interface PageHooks {
  load: Hook[]
  show: Hook[]
  unload: Hook[]
}

let collector: PageHooks | null = null
const launchHooks: Hook[] = []

export function __beginPage(): PageHooks {
  collector = { load: [], show: [], unload: [] }
  return collector
}

export function __endPage(): void {
  collector = null
}

export function __fireLaunch(options: any = {}): void {
  for (const callback of launchHooks.splice(0)) {
    try { callback(options) } catch (error) { console.error('[preview] onLaunch error', error) }
  }
}

export function onLaunch(callback: Hook): void {
  launchHooks.push(callback)
}

export function onLoad(callback: Hook): void {
  if (collector) collector.load.push(callback)
}

export function onShow(callback: Hook): void {
  if (collector) collector.show.push(callback)
}

export function onHide(_callback: Hook): void {
  // 预览壳不做前后台切换动画，隐藏钩子无需触发
}

export function onReady(callback: Hook): void {
  if (collector) collector.show.push(callback)
}

export function onUnload(callback: Hook): void {
  if (collector) collector.unload.push(callback)
}
