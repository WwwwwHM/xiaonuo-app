// 问小诺对话状态（单例）：消息、当前流式任务、上下文（报告/病理分享码）、当前会话 ID；
// 切换成员按成员隔离，退出登录时清空。会话 ID 按成员缓存在本地，重新打开应用可回到上次对话。
import { reactive } from 'vue'
import { session } from './useSession'
import { startChat, chatJobs } from './useChatJob'
import { api } from '../core/api/client'
import { displayMessages, newReminderMessages } from '../core/logic/conversations'
import type { Conversation, DisplayMessage } from '../core/logic/conversations'
import { makeId } from '../core/logic/visit-sheet'
import { readStorage, writeStorage, removeStorage } from '../core/storage'
import { STORAGE_KEYS } from '../core/logic/session-flow'
import type { ChatJob } from '../core/logic/chat-jobs'

export type ChatMessage = DisplayMessage

export const chatState = reactive({
  memberId: '',
  messages: [] as ChatMessage[],
  phase: 'idle' as 'idle' | 'running',
  syncing: false,
  conversationLoading: false,
  streamingText: '',
  progressText: '',
  progressHint: '',
  error: '',
  failedQuestion: '',
  context: { type: 'general' } as any,
  contextLabel: '',
  conversationId: '',
  conversationContext: { type: 'general' } as any,
  conversationContextRevision: 0,
  jobId: ''
})

let unsubscribe: (() => void) | null = null
let inboxSyncing = false

// 阶段判断走函数：避免跨 await 后 TS 仍按旧值收窄而误报“条件永远为假”。
function isRunning(): boolean {
  return chatState.phase === 'running'
}

function hasValue(value: any): boolean {
  return value !== null && value !== undefined && value !== ''
}

function pickText(value: any, fallback: string): string {
  if (value === null || value === undefined) return fallback
  const text = String(value)
  return text !== '' ? text : fallback
}

export function welcomePrompts(): string[] {
  return ['复诊前怎么整理要问医生的问题？', '这两份检查报告能直接对比吗？', '复诊当天要带哪些资料？']
}

export function resetChat(memberId: string = '') {
  unsubscribe?.()
  unsubscribe = null
  chatState.memberId = memberId
  chatState.messages = []
  chatState.phase = 'idle'
  chatState.syncing = false
  chatState.conversationLoading = false
  chatState.streamingText = ''
  chatState.progressText = ''
  chatState.progressHint = ''
  chatState.error = ''
  chatState.failedQuestion = ''
  chatState.jobId = ''
  chatState.context = { type: 'general' }
  chatState.contextLabel = ''
  chatState.conversationId = ''
  chatState.conversationContext = { type: 'general' }
  chatState.conversationContextRevision = 0
  removeStorage(STORAGE_KEYS.chatContext)
  // 不带成员参数（退出登录/注销）时清掉所有成员的会话引用；切换成员时保留各自会话引用。
  if (memberId === '') removeStorage(STORAGE_KEYS.chatConversation)
}

function readConversationRefs(): Record<string, any> {
  const stored = readStorage<any>(STORAGE_KEYS.chatConversation, {})
  return stored !== null && stored !== undefined && typeof stored === 'object' ? stored : {}
}

function persistConversation() {
  if (chatState.memberId === '') return
  let refs = readConversationRefs()
  if (chatState.conversationId !== '') {
    refs[chatState.memberId] = {
      conversationId: chatState.conversationId,
      context: chatState.conversationContext,
      contextRevision: chatState.conversationContextRevision
    }
  } else {
    // UTS 不支持 delete 运算符：复制一份剔除当前成员的会话引用。
    const cleaned: Record<string, any> = {}
    const keys = Object.keys(refs)
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]
      if (key !== chatState.memberId) cleaned[key] = refs[key]
    }
    refs = cleaned
  }
  if (Object.keys(refs).length > 0) writeStorage(STORAGE_KEYS.chatConversation, refs)
  else removeStorage(STORAGE_KEYS.chatConversation)
}

export function ensureChatFor(memberId: string) {
  // 先读持久化上下文与会话引用：切换成员时 resetChat 会清存储，不能把刚设置的报告/病理上下文一起清掉。
  const storedContext = readStorage<any>(STORAGE_KEYS.chatContext, null)
  const storedRefs = readConversationRefs()
  if (chatState.memberId !== memberId) resetChat(memberId)
  if (storedContext !== null && storedContext !== undefined && hasValue(storedContext.context) && storedContext.memberId === memberId) {
    chatState.context = storedContext.context
    chatState.contextLabel = pickText(storedContext.label, '')
    writeStorage(STORAGE_KEYS.chatContext, { memberId, context: storedContext.context, label: pickText(storedContext.label, '') })
  }
  const ref = storedRefs[memberId]
  if (chatState.conversationId === '' && ref !== null && ref !== undefined && hasValue(ref.conversationId)) {
    chatState.conversationId = String(ref.conversationId)
    const savedContext = ref.context
    chatState.conversationContext = savedContext !== null && savedContext !== undefined ? savedContext : { type: 'general' }
    const revision = Number(ref.contextRevision ?? 0)
    chatState.conversationContextRevision = Number.isNaN(revision) ? 0 : revision
  }
  // 回来时接上仍在运行的任务
  const job = chatJobs.latest(memberId)
  if (job !== null && job !== undefined && job.state.phase === 'running') bindJob(job)
}

export function setChatContext(context: any, label: string) {
  chatState.context = context
  chatState.contextLabel = label
  writeStorage(STORAGE_KEYS.chatContext, { memberId: session.memberId, context, label })
}

export function clearChatContext() {
  chatState.context = { type: 'general' }
  chatState.contextLabel = ''
  removeStorage(STORAGE_KEYS.chatContext)
}

function applyConversation(conversation: Conversation) {
  chatState.conversationId = conversation.id
  const revision = Number(conversation.contextRevision ?? 0)
  chatState.conversationContextRevision = Number.isNaN(revision) ? 0 : revision
  chatState.conversationContext = conversation.context ?? { type: 'general' }
  chatState.messages = displayMessages(conversation) as ChatMessage[]
  const nextContext = conversation.context ?? { type: 'general' }
  if (JSON.stringify(chatState.context) !== JSON.stringify(nextContext)) {
    // 会话上下文由服务端保存：打开历史对话时顶部「正在咨询」必须与之一致，否则下一问会被 409 拒绝。
    chatState.context = nextContext
    chatState.contextLabel = ''
    if (nextContext === null || nextContext === undefined || nextContext.type === 'general') removeStorage(STORAGE_KEYS.chatContext)
    else writeStorage(STORAGE_KEYS.chatContext, { memberId: chatState.memberId, context: nextContext, label: '' })
  }
  persistConversation()
}

// 解除当前会话引用（清空对话/新对话/当前会话被删除）：原对话仍保留在服务端历史里。
export function detachConversation(clearMessages: boolean = true) {
  chatState.conversationId = ''
  chatState.conversationContext = { type: 'general' }
  chatState.conversationContextRevision = 0
  if (clearMessages) {
    chatState.messages = []
    chatState.error = ''
    chatState.failedQuestion = ''
  }
  persistConversation()
}

// 打开历史对话：拉取服务端会话（消息 + 上下文），之后的新问题继续写入同一段对话。
export async function openConversation(id: string): Promise<boolean> {
  if (session.memberId === '') return false
  if (chatState.phase === 'running') throw new Error('小诺还在生成上一条回答，请稍后再切换对话')
  if (chatState.memberId !== session.memberId) ensureChatFor(session.memberId)
  const conversation = await api.conversations.get(id)
  if (isRunning()) throw new Error('小诺还在生成上一条回答，请稍后再切换对话')
  applyConversation(conversation)
  chatState.error = ''
  chatState.failedQuestion = ''
  return true
}

// 重新进入页面：恢复上次对话的消息（仅当本地还没有消息、也没有在生成时）。
export async function hydrateConversation(): Promise<void> {
  const memberId = session.memberId
  if (memberId === '' || chatState.memberId !== memberId) return
  const id = chatState.conversationId
  if (id === '' || chatState.messages.length > 0 || chatState.phase === 'running') return
  chatState.conversationLoading = true
  try {
    const conversation = await api.conversations.get(id)
    if (chatState.memberId !== memberId || chatState.conversationId !== id) return
    if (chatState.messages.length > 0 || isRunning()) return
    applyConversation(conversation)
  } catch (error: any) {
    if (chatState.memberId !== memberId || chatState.conversationId !== id) return
    if (error?.status === 404) detachConversation()
    else chatState.error = pickText(error?.message, '对话加载失败，请重试')
  } finally {
    chatState.conversationLoading = false
  }
}

// 历史对话被删除时同步清理本地引用（删除的不是当前对话则不受影响）。
export function forgetConversation(id: string) {
  if (chatState.conversationId === id) detachConversation()
}

// 清空全部历史对话后：当前引用与成员缓存一起失效。
export function clearAllConversationsState() {
  if (chatState.conversationId !== '') detachConversation()
  removeStorage(STORAGE_KEYS.chatConversation)
}

function bindJob(job: ChatJob) {
  unsubscribe?.()
  chatState.jobId = job.id
  unsubscribe = job.subscribe(state => {
    if (job.id !== chatState.jobId) return
    chatState.progressText = pickText(state.progressText, '')
    chatState.progressHint = pickText(state.progressHint, '')
    chatState.streamingText = pickText(state.streamingText, '')
    if (state.phase === 'running') { chatState.phase = 'running'; return }
    chatState.phase = 'idle'
    chatState.streamingText = ''
    chatState.progressText = ''
    chatState.progressHint = ''
    if (state.phase === 'completed') {
      const reply = state.reply ?? {}
      const answerText = pickText(reply.answer, '')
      const fallbackText = pickText(reply.text, '')
      const text = answerText !== '' ? answerText : fallbackText
      chatState.messages.push({
        id: makeId(), role: 'assistant', text: text !== '' ? text : '小诺这次没有整理出内容，请重新提问。',
        followUps: Array.isArray(reply.followUpQuestions) ? reply.followUpQuestions.filter((t: any) => typeof t === 'string' && t.trim() !== '').slice(0, 3) : []
      })
      chatState.error = ''
      chatState.failedQuestion = ''
      // 新会话：done 里带会话 ID；绑定后后续问题进入同一段对话，历史里也能回看。
      const doneConversationId = pickText(state.conversationId, '')
      const replyConversationId = pickText(reply.conversationId, '')
      const conversationId = doneConversationId !== '' ? doneConversationId : replyConversationId
      if (conversationId !== '' && conversationId !== chatState.conversationId) {
        chatState.conversationId = conversationId
        chatState.conversationContext = state.context ?? chatState.context
        chatState.conversationContextRevision = 0
        persistConversation()
      }
    } else if (state.phase === 'failed') {
      if (state.error === '本次生成已取消') { chatState.error = ''; return }
      if (state.errorCode === 'LOGIN_REQUIRED') {
        // 登录/权限类失败由顶部提示卡说明原因；重发不会成功，不保留可重发的失败卡片。
        chatState.error = ''
        chatState.failedQuestion = ''
        return
      }
      chatState.error = pickText(state.error, '回答生成失败，请重试')
      chatState.failedQuestion = pickText(state.question, '')
    }
  })
}

// 发送前把当前上下文同步到会话（上下文在报告/病理页被改过时）：失败则保留原问题不发。
async function syncConversationContext(): Promise<boolean> {
  const id = chatState.conversationId
  if (id === '') return true
  const context = chatState.context
  if (JSON.stringify(chatState.conversationContext) === JSON.stringify(context)) return true
  try {
    const updated = await api.conversations.setContext(id, context, chatState.conversationContextRevision)
    if (chatState.conversationId !== id) return false
    applyConversation(updated)
    return true
  } catch (error: any) {
    if (error?.code === 'LOGIN_REQUIRED') {
      chatState.error = ''
      chatState.failedQuestion = ''
      return false
    }
    chatState.error = pickText(error?.message, '参考内容更新失败，请重试')
    chatState.failedQuestion = ''
    if (error?.status === 404) {
      detachConversation()
    } else if (error?.status === 409) {
      // 会话已被其他端更新：拉最新版本刷新展示，避免拿着旧版本反复失败。
      try {
        const latest = await api.conversations.get(id)
        if (chatState.conversationId === id) applyConversation(latest)
      } catch { /* 保留错误提示 */ }
    }
    return false
  }
}

export async function sendQuestion(text: string): Promise<boolean> {
  const question = String(text ?? '').trim()
  if (question === '' || chatState.phase === 'running' || chatState.syncing || session.memberId === '') return false
  if (chatState.memberId === '' || chatState.memberId !== session.memberId) ensureChatFor(session.memberId)
  chatState.syncing = true
  chatState.error = ''
  chatState.failedQuestion = ''
  try {
    if (chatState.memberId !== session.memberId) return false
    if (chatState.conversationId !== '') {
      const synced = await syncConversationContext()
      if (!synced) return false
    }
    if (chatState.memberId !== session.memberId) return false
    const context = chatState.context
    const conversationId = chatState.conversationId !== '' ? chatState.conversationId : undefined
    const contextRevision = conversationId !== undefined ? chatState.conversationContextRevision : undefined
    chatState.messages.push({ id: makeId(), role: 'user', text: question })
    const job = startChat(session.memberId, question, context, conversationId, contextRevision)
    chatState.phase = 'running'
    chatState.progressText = '小诺收到了，正在想…'
    chatState.progressHint = ''
    chatState.streamingText = ''
    bindJob(job)
    return true
  } finally {
    chatState.syncing = false
  }
}

export function stopChat() {
  if (session.memberId === '') return
  const job = chatJobs.latest(session.memberId)
  if (job !== null && job !== undefined && job.state.phase === 'running') job.stop()
}

export function retryFailed(): void {
  const question = chatState.failedQuestion
  chatState.error = ''
  chatState.failedQuestion = ''
  if (question !== '') void sendQuestion(question)
}

// 清空对话 = 另起一段新对话；原对话保留在「对话历史」里可随时回看（服务端不删记录）。
export function clearChatMessages() {
  if (chatState.phase === 'running') return
  detachConversation()
}

export function startNewChat() {
  if (chatState.phase === 'running') return
  detachConversation()
}

// 到期提醒的对话内收件箱：把服务端未读提醒接到当前会话里，并回执已读。返回新增提醒条数。
export async function syncReminderInbox(): Promise<number> {
  if (inboxSyncing) return 0
  if (session.memberId === '' || chatState.memberId !== session.memberId) return 0
  if (chatState.phase === 'running' || chatState.syncing || chatState.conversationLoading) return 0
  const id = chatState.conversationId
  if (id === '') return 0
  inboxSyncing = true
  try {
    const result = await api.reminders.syncInbox(id)
    let added = 0
    if (result !== null && result !== undefined && result.conversation !== null && result.conversation !== undefined && chatState.memberId !== '' && chatState.conversationId === id && !isRunning()) {
      const fresh = newReminderMessages(result.conversation, chatState.messages.map(message => message.id))
      if (fresh.length > 0) {
        chatState.messages = chatState.messages.concat(fresh as ChatMessage[])
        added = fresh.length
      }
    }
    if (result !== null && result !== undefined && Array.isArray(result.deliveryIds) && result.deliveryIds.length > 0) {
      try { await api.reminders.markInboxRead(result.deliveryIds) } catch { /* 已读回执失败不阻塞展示 */ }
    }
    return added
  } catch {
    // 收件箱同步不是主链路：失败不打断聊天
    return 0
  } finally {
    inboxSyncing = false
  }
}
