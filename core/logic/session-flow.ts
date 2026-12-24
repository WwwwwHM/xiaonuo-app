// 启动路由与本地存储键：隐私同意门先于任何网络请求与第三方 SDK 初始化。
export const PRIVACY_VERSION = '2026-12-16-mvp1'
export const APP_VERSION = '1.0.0-mvp.1'
export const APP_DISPLAY_NAME = '问小诺'

export const STORAGE_KEYS = {
  token: 'xiaonuo.session.v1',
  deviceId: 'xiaonuo.device.v1',
  privacy: 'xiaonuo.privacy.v1',
  memberId: 'xiaonuo.member.v1',
  draftQuestion: 'xiaonuo.draft.question.v1',
  chatResume: 'xiaonuo.chat.resume.v1',
  chatContext: 'xiaonuo.chat.context.v1',
  chatConversation: 'xiaonuo.chat.conversation.v1',
  preview: 'xiaonuo.preview.v1'
} as const

export type BootRoute = 'privacy' | 'login' | 'visits'

export type BootState = {
  privacyVersion?: string
  token?: string
  memberId?: string
}

export function hasPrivacyConsent(state: BootState): boolean {
  return state.privacyVersion === PRIVACY_VERSION
}

export function resolveBootRoute(state: BootState): BootRoute {
  if (!hasPrivacyConsent(state)) return 'privacy'
  if (state.token === undefined || state.token === '') return 'login'
  return 'visits'
}

export function isGuestTier(tier?: string): boolean {
  return tier === 'guest'
}
