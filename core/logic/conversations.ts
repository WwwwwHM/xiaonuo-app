// 会话历史与提醒收件箱的端无关逻辑：会话消息映射为聊天展示模型、上下文标签、北京时间显示。
import type { ChatContext } from './types'

export interface ConversationMessage {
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
  [key: string]: any
}

export interface Conversation {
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

export interface ConversationMeta {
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

export interface ConversationListPage {
  items: ConversationMeta[]
  nextCursor?: string | null
}

export interface ReminderCard {
  title: string
  dueLabel: string
  location: string
  details: string
  kind: string
}

export interface DisplayMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  followUps?: string[]
  reminder?: ReminderCard
}

// 后端时间统一为 UTC ISO；会话历史与提醒按北京时间（UTC+8）展示。
export function beijingDateTime(iso?: string | null): string {
  if (!iso) return ''
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
}

export function conversationContextLabel(context?: { type?: string } | null): string {
  const type = context && context.type
  if (type === 'report') return '报告'
  if (type === 'pathology') return '病理'
  if (type === 'term') return '术语'
  if (type === 'document') return '资料'
  if (type === 'article') return '科普'
  if (type === 'assessment') return '量表'
  return '通用'
}

export function conversationTitle(meta: Pick<ConversationMeta, 'title'>): string {
  const title = String(meta.title || '').trim()
  return title || '新对话'
}

function reminderFromMessage(message: ConversationMessage): ReminderCard {
  return {
    title: String(message.title || '').trim() || '定时提醒',
    dueLabel: message.dueLabel || beijingDateTime(message.dueAt),
    location: String(message.location || '').trim(),
    details: String(message.details || '').trim(),
    kind: String(message.kind || '')
  }
}

// 只展示 App 已支持的会话消息：普通问答、提醒卡片（收件箱送达）、报告关联提示；
// 资料上传过程消息（document_*）等 App 未承载的类型跳过，避免出现无法理解的系统条目。
export function displayMessages(conversation: Pick<Conversation, 'messages'> | null | undefined): DisplayMessage[] {
  if (!conversation || !Array.isArray(conversation.messages)) return []
  const items: DisplayMessage[] = []
  conversation.messages.forEach((message, index) => {
    if (!message) return
    if (message.type === 'reminder') {
      const reminder = reminderFromMessage(message)
      const deliveryId = String(message.deliveryId || ('idx-' + index))
      items.push({
        id: 'reminder-' + deliveryId,
        role: 'assistant',
        text: message.text || ('定时提醒：' + reminder.title),
        reminder
      })
      return
    }
    if (message.type === 'report_attachment') {
      const text = String(message.text || '').trim() || ('已关联报告：' + String(message.reportTitle || '').trim())
      items.push({ id: 'srv-' + index, role: 'assistant', text })
      return
    }
    if (message.type) return
    if (message.role !== 'user' && message.role !== 'assistant') return
    const text = String(message.text || '').trim()
    if (!text) return
    const followUps = Array.isArray(message.followUpQuestions)
      ? message.followUpQuestions.filter((value: any) => typeof value === 'string' && value.trim()).slice(0, 3)
      : []
    items.push({ id: (message.role === 'user' ? 'u-' : 'a-') + index, role: message.role, text, ...(followUps.length ? { followUps } : {}) })
  })
  return items
}

// 收件箱同步返回的会话里，挑出本地还没有的提醒卡片（按 deliveryId 去重，不回滚本地正在进行的对话）。
export function newReminderMessages(conversation: Pick<Conversation, 'messages'> | null | undefined, existingIds: string[]): DisplayMessage[] {
  const seen = new Set(existingIds || [])
  return displayMessages(conversation).filter(message => !!message.reminder && !seen.has(message.id))
}
