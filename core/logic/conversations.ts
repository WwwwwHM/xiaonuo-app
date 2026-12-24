// 会话历史与提醒收件箱的端无关逻辑：会话消息映射为聊天展示模型、上下文标签、北京时间显示。
import type { ChatContext } from './types'

export type ConversationMessage = {
  role?: string
  text?: string
  type?: string
  deliveryId?: string
  reminderId?: string
  title?: string
  dueAt?: string
  dueLabel?: string
  location?: string
  details?: string
  kind?: string
  reportId?: string
  reportTitle?: string
  followUpQuestions?: string[]
}

export type Conversation = {
  id: string
  memberId?: string
  title?: string
  titleSource?: string
  titleRevision?: number
  context: ChatContext | any
  contextRevision?: number
  messages: ConversationMessage[]
  createdAt?: string
  updatedAt?: string
  archivedAt?: string | null
}

export type ConversationMeta = {
  id: string
  memberId?: string
  title?: string
  titleSource?: string
  titleRevision?: number
  context?: ChatContext | any
  createdAt?: string
  updatedAt?: string
  archivedAt?: string | null
  preview?: string
  titlePending?: boolean
}

export type ConversationListPage = {
  items: ConversationMeta[]
  nextCursor?: string | null
}

export type ReminderCard = {
  title: string
  dueLabel: string
  location: string
  details: string
  kind: string
}

export type DisplayMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  followUps?: string[]
  reminder?: ReminderCard
}

export type ConversationMessagesCarrier = {
  messages: ConversationMessage[]
}

export type ConversationMetaTitleCarrier = {
  title?: string
}

function pickText(value: any, fallback: string): string {
  if (value === null || value === undefined) return fallback
  const text = String(value)
  return text !== '' ? text : fallback
}

// 后端时间统一为 UTC ISO；会话历史与提醒按北京时间（UTC+8）展示。
export function beijingDateTime(iso?: string | null): string {
  if (iso === undefined || iso === null || iso === '') return ''
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
}

export function conversationContextLabel(context?: any): string {
  const type = context !== null && context !== undefined ? context.type : undefined
  if (type === 'report') return '报告'
  if (type === 'pathology') return '病理'
  if (type === 'term') return '术语'
  if (type === 'document') return '资料'
  if (type === 'article') return '科普'
  if (type === 'assessment') return '量表'
  return '通用'
}

export function conversationTitle(meta: ConversationMetaTitleCarrier): string {
  const title = String(meta.title ?? '').trim()
  return title !== '' ? title : '新对话'
}

function reminderFromMessage(message: ConversationMessage): ReminderCard {
  return {
    title: pickText(String(message.title ?? '').trim(), '定时提醒'),
    dueLabel: pickText(message.dueLabel, beijingDateTime(message.dueAt)),
    location: String(message.location ?? '').trim(),
    details: String(message.details ?? '').trim(),
    kind: String(message.kind ?? '')
  }
}

// 只展示 App 已支持的会话消息：普通问答、提醒卡片（收件箱送达）、报告关联提示；
// 资料上传过程消息（document_*）等 App 未承载的类型跳过，避免出现无法理解的系统条目。
export function displayMessages(conversation: ConversationMessagesCarrier | null | undefined): DisplayMessage[] {
  if (conversation === null || conversation === undefined || !Array.isArray(conversation.messages)) return []
  const items: DisplayMessage[] = []
  conversation.messages.forEach((message, index) => {
    if (message === null || message === undefined) return
    if (message.type === 'reminder') {
      const reminder = reminderFromMessage(message)
      const deliveryId = pickText(message.deliveryId, 'idx-' + index)
      items.push({
        id: 'reminder-' + deliveryId,
        role: 'assistant',
        text: pickText(message.text, '定时提醒：' + reminder.title),
        reminder
      })
      return
    }
    if (message.type === 'report_attachment') {
      const text = pickText(String(message.text ?? '').trim(), '已关联报告：' + String(message.reportTitle ?? '').trim())
      items.push({ id: 'srv-' + index, role: 'assistant', text })
      return
    }
    if (message.type !== undefined && message.type !== null && message.type !== '') return
    if (message.role !== 'user' && message.role !== 'assistant') return
    const text = String(message.text ?? '').trim()
    if (text === '') return
    const followUps: string[] = []
    if (Array.isArray(message.followUpQuestions)) {
      const list = message.followUpQuestions
      for (let i = 0; i < list.length; i++) {
        const value: any = list[i]
        if (typeof value === 'string' && value.trim() !== '' && followUps.length < 3) followUps.push(value)
      }
    }
    const item: DisplayMessage = {
      id: (message.role === 'user' ? 'u-' : 'a-') + index,
      role: message.role === 'user' ? 'user' : 'assistant',
      text
    }
    if (followUps.length > 0) item.followUps = followUps
    items.push(item)
  })
  return items
}

// 收件箱同步返回的会话里，挑出本地还没有的提醒卡片（按 deliveryId 去重，不回滚本地正在进行的对话）。
export function newReminderMessages(conversation: ConversationMessagesCarrier | null | undefined, existingIds: string[]): DisplayMessage[] {
  const seen = new Set<string>(Array.isArray(existingIds) ? existingIds : [])
  return displayMessages(conversation).filter(message => message.reminder !== undefined && message.reminder !== null && !seen.has(message.id))
}
