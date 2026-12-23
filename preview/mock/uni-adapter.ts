// 把全局 uni.* 适配到 mock 后端：浏览器预览壳与 Node 联调共用这一份适配器。
// 真实 Android 包里不使用本文件，页面与 core 只调用 uni.*，因此同一套页面代码可切换真实接口。
import type { MockBackend } from './backend'

export interface MockUniOptions {
  storage?: { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void; removeItem: (key: string) => void }
  navigate?: (action: 'navigateTo' | 'redirectTo' | 'reLaunch' | 'switchTab' | 'navigateBack', url?: string, delta?: number) => void
  toast?: (title: string) => void
  demoQrLink?: string
}

function toArrayBuffer(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text)
  return encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength)
}

export function createMockUni(backend: MockBackend, options: MockUniOptions = {}) {
  const memory = new Map<string, string>()
  const storageKey = (key: string) => 'xn.mock:' + key
  const getItem = (key: string) => options.storage ? options.storage.getItem(storageKey(key)) : (memory.has(key) ? memory.get(key)! : null)
  const setItem = (key: string, value: string) => options.storage ? options.storage.setItem(storageKey(key), value) : memory.set(key, value)
  const removeItem = (key: string) => options.storage ? options.storage.removeItem(storageKey(key)) : memory.delete(key)
  const demoQrLink = options.demoQrLink || ('http://43.143.93.92/#/share/slice?code=' + 'a'.repeat(32))
  const nav = options.navigate || (() => {})

  const uni: any = {
    getStorageSync(key: string) { const value = getItem(key); return value === null ? '' : value },
    setStorageSync(key: string, value: any) { setItem(key, typeof value === 'string' ? value : JSON.stringify(value)) },
    removeStorageSync(key: string) { removeItem(key) },
    navigateTo(opts: any = {}) { nav('navigateTo', opts.url); opts.success?.({}) },
    redirectTo(opts: any = {}) { nav('redirectTo', opts.url); opts.success?.({}) },
    reLaunch(opts: any = {}) { nav('reLaunch', opts.url); opts.success?.({}) },
    switchTab(opts: any = {}) { nav('switchTab', opts.url); opts.success?.({}) },
    navigateBack(opts: any = {}) { nav('navigateBack', undefined, opts.delta || 1); opts.success?.({}) },
    showToast(opts: any = {}) { options.toast?.(opts.title || '') },
    showLoading() {}, hideLoading() {},
    setClipboardData(opts: any = {}) {
      try { (globalThis as any).navigator?.clipboard?.writeText?.(opts.data || '') } catch { /* 忽略 */ }
      opts.success?.({})
    },
    getWindowInfo() { return { statusBarHeight: 24, windowWidth: 390, windowHeight: 844 } },
    getSystemInfoSync() { return { platform: 'preview', windowWidth: 390, windowHeight: 844 } },
    scanCode(opts: any = {}) {
      // 预览壳没有真实相机：返回一个演示用智诺分享链接，页面上会明确标注为演示。
      setTimeout(() => opts.success?.({ result: demoQrLink, scanType: 'QR_CODE' }), 120)
    },
    request(opts: any = {}) {
      const method = (opts.method || 'GET').toUpperCase()
      const url = String(opts.url || '')
      const isChatStream = method === 'POST' && /\/v1\/chat$/.test(url) && opts.enableChunked
      let aborted = false
      let chunkCb: ((event: { data: ArrayBuffer }) => void) | null = null
      let streamHandle: { abort: () => void } | null = null
      const task: any = {
        abort() { aborted = true; streamHandle?.abort?.() },
        onChunkReceived(cb: (event: any) => void) { chunkCb = cb },
        onProgressUpdate() {}
      }
      if (isChatStream) {
        setTimeout(() => {
          if (aborted) return
          streamHandle = backend.openChat(opts.data || {}, opts.header, {
            onChunk(chunk) { if (!aborted) chunkCb?.({ data: toArrayBuffer(chunk) }) },
            onEnd() { if (!aborted) opts.success?.({ statusCode: 200, data: '' }) },
            onError(message) { if (!aborted) opts.fail?.({ errMsg: message }) }
          })
        }, 0)
        return task
      }
      setTimeout(async () => {
        if (aborted) return
        try {
          const response = await backend.request({ method, url, data: opts.data, headers: opts.header })
          if (aborted) return
          const data = typeof response.data === 'string' ? response.data : response.data
          opts.success?.({ statusCode: response.status, data })
        } catch (error: any) {
          opts.fail?.({ errMsg: error?.message || '网络错误' })
        }
      }, 0)
      return task
    },
    uploadFile(opts: any = {}) {
      let aborted = false
      let progressCb: ((event: { progress: number }) => void) | null = null
      const task: any = { abort() { aborted = true }, onProgressUpdate(cb: (event: any) => void) { progressCb = cb } }
      setTimeout(async () => {
        if (aborted) return
        const response = await backend.request({ method: 'POST', url: opts.url, data: opts.formData, headers: opts.header })
        progressCb?.({ progress: 100 })
        if (aborted) return
        opts.success?.({ statusCode: response.status, data: JSON.stringify(response.data) })
      }, 30)
      return task
    }
  }
  return uni
}
