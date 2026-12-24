// 定时提醒端无关逻辑：状态文案、北京时间显示、示例与可提交判断（纯函数，不调用平台接口）。
export type ReminderKind = 'medication' | 'appointment' | 'health'
export type ReminderRepeat = 'once' | 'daily' | 'weekly'
export type ReminderStatus = 'active' | 'completed' | 'cancelled'
export type ReminderDraftStatus = 'clarify' | 'ready' | 'confirmed' | 'unsupported'

export type ReminderRule = {
  kind: ReminderKind | null
  title: string | null
  details: string | null
  location: string | null
  date: string | null
  times: string[]
  repeat: ReminderRepeat | null
  weekdays: number[]
  endDate: string | null
}

export type Reminder = {
  id: string
  memberId?: string
  title: string
  scheduleLabel: string
  rule: ReminderRule
  nextAt?: string | null
  status: ReminderStatus
  deliveredCount?: number
  createdAt?: string
}

export type ReminderCandidate = {
  kind: ReminderKind | null
  title: string
  scheduleLabel: string
  nextAt: string
  nextLabel: string
  location?: string | null
  details?: string | null
}

export type ReminderMessage = {
  role: 'user' | 'assistant'
  text: string
  at?: string
}

export type ReminderDraft = {
  id: string
  status: ReminderDraftStatus
  revision: number
  messages: ReminderMessage[]
  candidate?: ReminderCandidate | null
}

export type ReminderList = {
  items: Reminder[]
  draft: ReminderDraft | null
}

export type ReminderNoticeTask = {
  title: string
  scheduleLabel: string
}

export const REMINDER_EXAMPLES = [
  '每天晚上8点提醒我按医嘱服药',
  '明天上午9点提醒我去医院复诊',
  '每周一早上8点提醒我记录血压'
]

// 如实说明当前能力边界：应用内可以创建/查看/取消，系统通知与对话提醒待推送能力接入后生效。
export const REMINDER_DELIVERY_NOTE = '提醒采用北京时间。当前版本可以创建、查看和取消提醒；到期后的本地通知与对话提醒将在推送能力接入后生效。'

export function reminderStatusLabel(status: string): string {
  if (status === 'active') return '进行中'
  if (status === 'completed') return '已到期'
  if (status === 'cancelled') return '已取消'
  return status
}

export function reminderKindLabel(kind: string | null | undefined): string {
  if (kind === 'medication') return '服药'
  if (kind === 'appointment') return '就诊'
  if (kind === 'health') return '健康'
  return '提醒'
}

export function reminderStatusPillClass(status: string): string {
  if (status === 'completed') return 'xn-pill--warn'
  if (status === 'cancelled') return 'xn-pill--danger'
  return ''
}

// 后端 nextAt 为 UTC ISO；页面统一按北京时间（UTC+8）显示，与后端规则口径一致。
export function reminderTimeLabel(iso?: string | null): string {
  if (iso === undefined || iso === null || iso === '') return ''
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
}

export function reminderActiveCount(items: Reminder[]): number {
  const list = Array.isArray(items) ? items : []
  return list.filter(item => item.status === 'active').length
}

export function reminderCanConfirm(draft: ReminderDraft | null): boolean {
  return draft !== null && draft !== undefined && draft.status === 'ready' && draft.candidate !== undefined && draft.candidate !== null
}

export function reminderCanSend(draft: ReminderDraft | null): boolean {
  return draft === null || draft === undefined || draft.status !== 'confirmed'
}

export function reminderCreatedNotice(task: ReminderNoticeTask): string {
  return '已生成提醒任务：' + task.title + '。' + task.scheduleLabel + '。'
}
