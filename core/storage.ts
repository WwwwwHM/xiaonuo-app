// 本地存储薄封装：只通过 uni.setStorageSync/getStorageSync 读写 JSON，不存患者正文与报告原文。
export function readStorage<T = any>(key: string, fallback: T): T {
  try {
    const raw: any = uni.getStorageSync(key)
    if (raw === '' || raw === null || raw === undefined) return fallback
    if (typeof raw !== 'string') return raw as T
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function writeStorage(key: string, value: any): void {
  try {
    uni.setStorageSync(key, typeof value === 'string' ? value : JSON.stringify(value))
  } catch {
    // 存储空间不足等场景不阻断主流程；调用方会按「未保存」处理。
  }
}

export function removeStorage(key: string): void {
  try {
    uni.removeStorageSync(key)
  } catch {
    // 忽略清理失败
  }
}

export function readString(key: string): string {
  try {
    const value: any = uni.getStorageSync(key)
    if (typeof value === 'string') return value
    return value === null || value === undefined ? '' : String(value)
  } catch {
    return ''
  }
}
