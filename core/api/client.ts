// 问小诺 API 客户端：所有业务接口与小程序共用同一套 /v1 契约，只做加法不改语义。
import { request, streamRequest, upload, ApiError } from './http'
import { createNdjsonReader } from '../logic/stream-events'
import { progressView } from '../logic/chat-progress'
import { makeId } from '../logic/visit-sheet'
import type { Bootstrap, ChatContext, CompleteVisitResult, Member, Report, VisitList } from '../logic/types'
import type { Reminder, ReminderDraft, ReminderList } from '../logic/reminders'
import type { Conversation, ConversationListPage } from '../logic/conversations'
import type { Visit, VisitMaterial, VisitQuestion } from '../logic/visit-sheet'

export interface LoginResult { token: string; expiresAt: string; mode: string; tier: string }

export const api = {
  auth: {
    loginGuest(deviceId: string) { return request<LoginResult>('/v1/auth/login', 'POST', { deviceId, mode: 'guest' }) },
    loginDev(deviceId: string) { return request<LoginResult>('/v1/auth/login', 'POST', { deviceId }) },
    logout() { return request<void>('/v1/auth/logout', 'POST', {}) }
  },
  bootstrap(memberId?: string) {
    return request<Bootstrap>('/v1/bootstrap' + (memberId ? '?memberId=' + encodeURIComponent(memberId) : ''))
  },
  members: {
    create(values: { name: string; relation: string; age?: number | null }) {
      return request<Member>('/v1/members', 'POST', values)
    },
    update(id: string, values: { name: string; relation: string; age?: number | null }) {
      return request<Member>('/v1/members/' + id, 'PATCH', values)
    }
  },
  visits: {
    list(memberId: string) { return request<VisitList>('/v1/visits?memberId=' + encodeURIComponent(memberId)) },
    get(id: string, memberId: string) { return request<Visit>('/v1/visits/' + id + '?memberId=' + encodeURIComponent(memberId)) },
    create(memberId: string, fields: Partial<Pick<Visit, 'title' | 'appointmentDate' | 'appointmentTime' | 'hospital' | 'department'>> = {}) {
      return request<Visit>('/v1/visits', 'POST', { memberId, ...fields })
    },
    patch(id: string, memberId: string, fields: Partial<Pick<Visit, 'title' | 'appointmentDate' | 'appointmentTime' | 'hospital' | 'department' | 'notes' | 'nextVisitDate'>> & { questions?: VisitQuestion[]; materials?: VisitMaterial[] }) {
      return request<Visit>('/v1/visits/' + id, 'PATCH', { memberId, ...fields })
    },
    complete(id: string, memberId: string, body: { nextVisitDate?: string; notes?: string; answers?: { id: string; asked?: boolean; answer?: string }[] }) {
      return request<CompleteVisitResult>('/v1/visits/' + id + '/complete', 'POST', { memberId, ...body })
    },
    remove(id: string, memberId: string) { return request<void>('/v1/visits/' + id + '?memberId=' + encodeURIComponent(memberId), 'DELETE') }
  },
  reports: {
    list(memberId: string) { return request<Report[]>('/v1/reports?memberId=' + encodeURIComponent(memberId)) },
    detail(id: string) { return request<Report>('/v1/reports/' + id) },
    createPaste(memberId: string, text: string, title: string, progressId: string) {
      return request<Report>('/v1/reports', 'POST', { memberId, sourceType: 'paste', text, title, progressId })
    },
    uploadFile(memberId: string, filePath: string, opts: { sourceType: 'file' | 'image'; title?: string; progressId: string }, onProgress?: (percent: number) => void) {
      return upload('/v1/reports', filePath, { memberId, sourceType: opts.sourceType, title: opts.title || '报告解读', progressId: opts.progressId }, onProgress)
    },
    progress(progressId: string, memberId: string) {
      return request<any>('/v1/reports/progress/' + progressId + '?memberId=' + encodeURIComponent(memberId))
    },
    openTerm(reportId: string, name: string) { return request<void>('/v1/reports/' + reportId + '/opened-terms', 'POST', { name }) }
  },
  pathology: {
    resolve(link: string) { return request<any>('/v1/pathology/shares', 'POST', { link }) }
  },
  // 会话历史与上下文：与小程序共用 /v1/conversations*；App 只做常见管理（查看/切换/改名/删除/清空）。
  conversations: {
    list(memberId: string, opts: { limit?: number; cursor?: string; search?: string; archived?: boolean } = {}) {
      const query = ['memberId=' + encodeURIComponent(memberId)]
      if (opts.limit) query.push('limit=' + opts.limit)
      if (opts.cursor) query.push('cursor=' + encodeURIComponent(opts.cursor))
      if (opts.search) query.push('search=' + encodeURIComponent(opts.search))
      if (opts.archived) query.push('archived=true')
      return request<ConversationListPage>('/v1/conversations?' + query.join('&'))
    },
    create(memberId: string) { return request<Conversation>('/v1/conversations', 'POST', { memberId }) },
    get(id: string) { return request<Conversation>('/v1/conversations/' + id) },
    setContext(id: string, context: ChatContext, contextRevision?: number) {
      const body: any = { context }
      if (contextRevision !== undefined) body.contextRevision = contextRevision
      return request<Conversation>('/v1/conversations/' + id + '/context', 'POST', body)
    },
    resume(id: string) { return request<Conversation>('/v1/conversations/' + id + '/resume', 'POST', {}) },
    rename(id: string, title: string) { return request<any>('/v1/conversations/' + id, 'PATCH', { title }) },
    remove(id: string) { return request<void>('/v1/conversations/' + id, 'DELETE') },
    clearAll() { return request<{ deletedCount: number }>('/v1/conversations/clear', 'POST', { confirmation: '清空历史对话' }) }
  },
  // 定时提醒：与小程序共用后端 /v1/reminders*（AI 只整理草稿，用户确认后才落成任务）。
  reminders: {
    list() { return request<ReminderList>('/v1/reminders') },
    createDraft(requestId: string) { return request<ReminderDraft>('/v1/reminders/drafts', 'POST', { requestId }) },
    sendMessage(id: string, payload: { requestId: string; text: string }) {
      return request<ReminderDraft>('/v1/reminders/drafts/' + id + '/messages', 'POST', payload, { timeout: 120000 })
    },
    confirm(id: string, revision: number) { return request<Reminder>('/v1/reminders/drafts/' + id + '/confirm', 'POST', { revision }) },
    cancel(id: string) { return request<Reminder>('/v1/reminders/' + id + '/cancel', 'POST', {}) },
    // 到期提醒的对话内收件箱：把未读提醒投到当前会话，再回执已读。
    syncInbox(conversationId: string) {
      return request<{ conversation: Conversation | null; deliveryIds: string[] }>('/v1/reminders/inbox/sync', 'POST', { conversationId })
    },
    markInboxRead(ids: string[]) { return request<void>('/v1/reminders/inbox/read', 'POST', { ids }) }
  },
  account: {
    exportData() { return request<any>('/v1/account/export') },
    deleteAccount(confirmation: string) { return request<void>('/v1/account', 'DELETE', { confirmation }) }
  },
  feedback(text: string) { return request<any>('/v1/feedback', 'POST', { text, type: 'feedback' }) },

  // 流式对话：NDJSON 逐行消费 + 进度轮询兜底（运行时不分块也能在结束时拿到完整回答）。
  chat(payload: { memberId: string; question: string; context: ChatContext; conversationId?: string; contextRevision?: number }, handlers: {
    onProgress?: (view: any) => void
    onText?: (delta: string) => void
    onReset?: () => void
  } = {}) {
    const progressId = makeId()
    let result: any = null, streamError: ApiError | null = null, settled = false, stopped = false, receivedChunks = false
    let resolveDone!: (value: { reply: any; conversationId?: string }) => void
    let rejectDone!: (error: Error) => void
    let pollTimer: any = null
    const promise = new Promise<{ reply: any; conversationId?: string }>((resolve, reject) => { resolveDone = resolve; rejectDone = reject })

    const finish = (error?: ApiError) => {
      if (settled) return
      settled = true
      if (pollTimer) clearTimeout(pollTimer)
      pollTimer = null
      if (error) rejectDone(error)
      else resolveDone({ reply: result, conversationId: result && result.conversationId })
    }

    const consume = createNdjsonReader(event => {
      if (stopped || settled) return
      if (event.type === 'progress') handlers.onProgress?.(progressView((event as any).progress || {}))
      else if (event.type === 'progress_view') handlers.onProgress?.(event.progress)
      else if (event.type === 'text') handlers.onText?.(String(event.delta || ''))
      else if (event.type === 'reset') handlers.onReset?.()
      else if (event.type === 'done') { result = event.reply; finish() }
      else if (event.type === 'error') { streamError = new ApiError(event.message || '生成失败，请重试', 200, event.code || 'CHAT_ERROR'); finish(streamError) }
    })

    const task = streamRequest('/v1/chat', { ...payload, progressId }, {
      onChunk: chunk => { receivedChunks = true; consume(chunk) },
      onStatus: (status, body) => {
        if (status >= 200 && status < 300) return
        finish(new ApiError((body && body.message) || '生成失败，请重试', status, (body && body.code) || ''))
      }
    })
    // 进度轮询兜底：流式分块不可用/较慢时仍能看到「正在细读报告」等进度；结束即停。
    if (handlers.onProgress) {
      let revision = -1
      let step = 0
      const poll = async () => {
        if (settled || stopped) return
        try {
          const progress = await request<any>('/v1/chat/progress/' + progressId + '?memberId=' + encodeURIComponent(payload.memberId))
          if (!settled && !stopped && progress && progress.revision > revision) {
            revision = progress.revision
            const view = progressView(progress)
            view.progressHint = step++ >= 6 ? '资料有点多，小诺还在整理，答案马上就好。' : ''
            handlers.onProgress?.(view)
          }
        } catch { /* 进度不是主链路，失败不打断回答 */ }
        if (!settled && !stopped) pollTimer = setTimeout(poll, 1200)
      }
      pollTimer = setTimeout(poll, 300)
    }
    task.promise.catch(error => {
      if (streamError) return
      finish(error instanceof ApiError ? error : new ApiError(error?.message || '回答连接中断，请重试', 0, 'NETWORK'))
    })
    return {
      promise,
      stop() {
        if (stopped) return
        stopped = true
        task.abort()
        if (pollTimer) clearTimeout(pollTimer)
        finish(new ApiError('本次生成已取消', 0, 'CHAT_CANCELLED'))
      }
    }
  }
}

export { ApiError }
