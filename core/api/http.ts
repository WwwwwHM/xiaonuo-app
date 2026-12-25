// 网络薄封装（uni.request）：统一 Bearer token、401 清态回登录、403 LOGIN_REQUIRED 引导、错误文案。
// 只用 uni.* API，三端一致；预览壳与 Node 测试通过注入全局 uni 模拟同一份接口契约。
import { API_BASE_URL, REQUEST_TIMEOUT } from '../config'
import { readString, removeStorage } from '../storage'
import { STORAGE_KEYS } from '../logic/session-flow'

export class ApiError extends Error {
  status: number
  code: string
  constructor(message: string, status = 0, code = '') {
    super(message)
    this.status = status
    this.code = code
  }
}

let unauthorizedHandler: (() => void) | null = null
let loginRequiredHandler: ((message: string) => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null) { unauthorizedHandler = handler }
export function setLoginRequiredHandler(handler: ((message: string) => void) | null) { loginRequiredHandler = handler }

function pickText(value: any, fallback: string): string {
  if (value === null || value === undefined) return fallback
  const text = String(value)
  return text !== '' ? text : fallback
}

function isPresent(value: any): boolean {
  return value !== null && value !== undefined && value !== ''
}

export function apiUrl(path: string): string { return API_BASE_URL + path }
export function authHeaders(): Record<string, string> {
  const token = readString(STORAGE_KEYS.token)
  return token !== '' ? { Authorization: 'Bearer ' + token } : {}
}

export function parseBody(raw: any): any {
  if (raw === null || raw === undefined || raw === '') return {}
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) } catch { return {} }
  }
  if (raw instanceof ArrayBuffer || (typeof Uint8Array !== 'undefined' && raw instanceof Uint8Array)) {
    try {
      const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw)
      let text = ''
      for (let index = 0; index < bytes.length; index++) text += String.fromCharCode(bytes[index])
      return JSON.parse(text)
    } catch { return {} }
  }
  return raw
}

function errorFromStatus(statusCode: number, body: any, fallback: string): ApiError {
  const code = pickText(body?.code, '')
  if (statusCode === 401) {
    removeStorage(STORAGE_KEYS.token)
    if (unauthorizedHandler !== null && unauthorizedHandler !== undefined) unauthorizedHandler()
    return new ApiError(pickText(body?.message, '登录已过期，请重新登录'), 401, code !== '' ? code : 'UNAUTHORIZED')
  }
  if (statusCode === 403 && code === 'LOGIN_REQUIRED') {
    const message = pickText(body?.message, '免费体验额度已用完，登录后可继续使用')
    if (loginRequiredHandler !== null && loginRequiredHandler !== undefined) loginRequiredHandler(message)
    return new ApiError(message, 403, 'LOGIN_REQUIRED')
  }
  const fallbackText = fallback !== '' ? fallback : '请求失败，请重试'
  return new ApiError(pickText(body?.message, fallbackText), statusCode, code)
}

function resolveTimeout(options: any): number {
  if (options === null || options === undefined) return REQUEST_TIMEOUT
  const timeout = options.timeout
  if (timeout === null || timeout === undefined) return REQUEST_TIMEOUT
  const value = Number(timeout)
  return !Number.isNaN(value) && value > 0 ? value : REQUEST_TIMEOUT
}

export function request<T = any>(path: string, method = 'GET', data?: any, options: any = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    uni.request({
      url: apiUrl(path),
      method,
      data,
      timeout: resolveTimeout(options),
      header: { 'content-type': 'application/json', ...authHeaders() },
      success: (response: any) => {
        const status = Number(response.statusCode ?? 0)
        const body = parseBody(response.data)
        if (status >= 200 && status < 300) return resolve(body as T)
        reject(errorFromStatus(status, body, '请求失败，请重试'))
      },
      fail: () => reject(new ApiError('无法连接服务，请检查网络后重试', 0, 'NETWORK'))
    })
  })
}

export type StreamHandlers = {
  onChunk: (chunk: any) => void
  onStatus?: (status: number, body: any) => void
}

type StreamResult = { status: number; body: any }

// 流式 POST：优先用分块回调；运行时不支持分块时，成功回调里的完整响应体仍会交给 onChunk 解析。
export function streamRequest(path: string, data: any, handlers: StreamHandlers, options: any = {}) {
  let aborted = false
  let task: any
  let sawChunkCallback = false
  const promise = new Promise<StreamResult>((resolve, reject) => {
    task = uni.request({
      url: apiUrl(path),
      method: 'POST',
      data: { ...data, stream: true },
      timeout: resolveTimeout(options),
      header: { 'content-type': 'application/json', accept: 'application/x-ndjson', ...authHeaders() },
      enableChunked: true,
      responseType: 'arraybuffer',
      dataType: 'text',
      success: (response: any) => {
        if (aborted) return
        const status = Number(response.statusCode ?? 0)
        const body = parseBody(response.data)
        handlers.onStatus?.(status, body)
        if (status < 200 || status >= 300) return reject(errorFromStatus(status, body, '生成失败，请重试'))
        try {
          // 部分运行时（或预览/mock）只在 success 里给完整 NDJSON 响应，这里兜底再消费一次；
          // 已经通过分块回调收到数据的，不再重复消费整包响应，避免正文重复。
          if (!sawChunkCallback && isPresent(response.data)) handlers.onChunk(response.data)
        } catch (error: any) {
          return reject(new ApiError(pickText(error?.message, '服务响应异常，请重试'), status, 'STREAM_PARSE'))
        }
        resolve({ status, body })
      },
      fail: () => { if (!aborted) reject(new ApiError('回答连接中断，请检查网络后重试', 0, 'NETWORK')) }
    }) as any
    if (task !== null && task !== undefined && typeof task.onChunkReceived === 'function') {
      task.onChunkReceived((event: any) => {
        if (aborted) return
        sawChunkCallback = true
        try { handlers.onChunk(event.data) } catch (error: any) {
          aborted = true
          task?.abort?.()
          reject(new ApiError(pickText(error?.message, '服务响应异常，请重试'), 0, 'STREAM_PARSE'))
        }
      })
    }
  })
  return {
    promise,
    abort() {
      if (aborted) return
      aborted = true
      try { task?.abort?.() } catch { /* 已结束 */ }
    }
  }
}

export function upload(path: string, filePath: string, formData: Record<string, any>, onProgress?: (percent: number) => void): Promise<any> {
  return new Promise((resolve, reject) => {
    const task = uni.uploadFile({
      url: apiUrl(path),
      filePath,
      name: 'file',
      formData,
      timeout: REQUEST_TIMEOUT,
      header: authHeaders(),
      success: (response: any) => {
        const status = Number(response.statusCode ?? 0)
        const body = parseBody(response.data)
        if (status >= 200 && status < 300) return resolve(body)
        reject(errorFromStatus(status, body, '上传失败，服务仍保留本地文件，可重试'))
      },
      fail: () => reject(new ApiError('上传失败，文件仍保留在本机，可重试', 0, 'NETWORK'))
    })
    if (onProgress !== undefined && onProgress !== null && task !== null && task !== undefined && typeof task.onProgressUpdate === 'function') {
      task.onProgressUpdate((event: any) => {
        const raw = Number(event.progress ?? 0)
        const percent = Number.isNaN(raw) ? 0 : Math.floor(raw)
        onProgress(Math.max(0, Math.min(100, percent)))
      })
    }
  })
}
