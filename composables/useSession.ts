// 全局会话单例（替代小程序 app.globalData）：token、成员、bootstrap 与隐私同意状态。
import { reactive } from 'vue'
import { api } from '../core/api/client'
import { setLoginRequiredHandler, setUnauthorizedHandler } from '../core/api/http'
import { readStorage, readString, removeStorage, writeStorage } from '../core/storage'
import { makeId } from '../core/logic/visit-sheet'
import { PRIVACY_VERSION, STORAGE_KEYS, classifyLoginRequired } from '../core/logic/session-flow'
import type { Bootstrap, Member, UserProfile } from '../core/logic/types'

export const session = reactive({
  ready: false,
  privacyVersion: '',
  token: '',
  tier: '',
  memberId: '',
  members: [] as Member[],
  profile: null as UserProfile | null,
  bootstrap: null as Bootstrap | null,
  guest: false,
  loading: false,
  error: '',
  loginRequired: false,
  loginRequiredKind: '' as '' | 'quota' | 'wechat',
  expired: false
})

export function readStoredPrivacy(): string {
  return readString(STORAGE_KEYS.privacy)
}

export function hasConsent(): boolean {
  return session.privacyVersion === PRIVACY_VERSION || readString(STORAGE_KEYS.privacy) === PRIVACY_VERSION
}

export function acceptPrivacy(version: string = PRIVACY_VERSION) {
  session.privacyVersion = version
  writeStorage(STORAGE_KEYS.privacy, version)
}

function readDeviceId(): string {
  let deviceId = readString(STORAGE_KEYS.deviceId)
  if (deviceId === '') {
    deviceId = makeId()
    writeStorage(STORAGE_KEYS.deviceId, deviceId)
  }
  return deviceId
}

export function clearSessionState() {
  session.token = ''
  session.tier = ''
  session.memberId = ''
  session.members = []
  session.profile = null
  session.bootstrap = null
  session.guest = false
  session.loginRequired = false
  session.loginRequiredKind = ''
  removeStorage(STORAGE_KEYS.token)
  removeStorage(STORAGE_KEYS.memberId)
}

export function installSessionHandlers() {
  setUnauthorizedHandler(() => {
    clearSessionState()
    session.expired = true
    try { uni.reLaunch({ url: '/pages/login/login' }) } catch { /* 预览或测试环境可忽略 */ }
  })
  setLoginRequiredHandler((message: string) => {
    session.loginRequired = true
    session.loginRequiredKind = classifyLoginRequired(message)
  })
}

export async function refresh(memberId?: string) {
  session.loading = true
  session.error = ''
  try {
    const targetMemberId = memberId !== undefined && memberId !== ''
      ? memberId
      : (session.memberId !== '' ? session.memberId : undefined)
    const data = await api.bootstrap(targetMemberId)
    session.bootstrap = data
    session.members = data.members ?? []
    session.memberId = data.memberId
    session.profile = data.profile
    writeStorage(STORAGE_KEYS.memberId, data.memberId)
    session.loginRequired = false
    session.loginRequiredKind = ''
    return data
  } finally {
    session.loading = false
  }
}

export async function loginGuest() {
  const result = await api.auth.loginGuest(readDeviceId())
  session.token = result.token
  session.tier = result.tier
  session.guest = result.tier === 'guest'
  writeStorage(STORAGE_KEYS.token, result.token)
  session.expired = false
  return refresh()
}

// 仅内测/开发环境使用：服务端 authMode=development 时按设备号登录为 member。
export async function loginInternal() {
  const result = await api.auth.loginDev(readDeviceId())
  session.token = result.token
  session.tier = result.tier
  session.guest = result.tier === 'guest'
  writeStorage(STORAGE_KEYS.token, result.token)
  session.expired = false
  return refresh()
}

export async function restoreSession(): Promise<boolean> {
  session.privacyVersion = readString(STORAGE_KEYS.privacy)
  session.ready = true
  const token = readString(STORAGE_KEYS.token)
  if (token === '') return false
  session.token = token
  try {
    const storedMemberId = readString(STORAGE_KEYS.memberId)
    await refresh(storedMemberId !== '' ? storedMemberId : undefined)
    return true
  } catch {
    clearSessionState()
    return false
  }
}

// 页面入口守卫：页面直接打开（预览刷新/深链）时先恢复本地 token 与会话。
export async function ensureSession(): Promise<boolean> {
  if (session.token === '') {
    const ok = await restoreSession()
    if (!ok) { uni.reLaunch({ url: '/pages/login/login' }); return false }
  }
  return true
}

export async function switchMember(memberId: string) {
  if (memberId === '' || memberId === session.memberId) return
  // 切换成员前先清掉旧成员相关页面态，再刷新，避免旧 memberId 串档。
  session.memberId = memberId
  writeStorage(STORAGE_KEYS.memberId, memberId)
  await refresh(memberId)
}

export async function logout() {
  try { await api.auth.logout() } catch { /* 本地退出不依赖网络成功 */ }
  clearSessionState()
  session.expired = false
}

export function currentMember(): Member | null {
  const found = session.members.find(member => member.id === session.memberId)
  return found !== undefined ? found : null
}

export function memberLabel(name?: string): string {
  return name !== undefined && name !== '' ? name : '当前成员'
}

export { PRIVACY_VERSION, STORAGE_KEYS }
