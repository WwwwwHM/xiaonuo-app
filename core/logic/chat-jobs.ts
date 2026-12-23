// 对话任务单例：生成放在页面之外，离开页面只退订不取消，回来重新订阅即续上。
// 语义对齐 xiaonuo-demo/utils/chat-jobs.js：同成员同时只跑一个 job；正文 50ms 节流发布；
// 失败保留原问题；停止后不落半截答案（由服务端只在 done 时保存会话）。
import type { ChatContext } from './types'

export interface ChatJobState {
  phase: 'running' | 'completed' | 'failed'
  streamingText: string
  progressText: string
  progressHint: string
  progressSteps: string[]
  progressSources: any[]
  error: string
  question: string
  conversationId: string
  context?: ChatContext
  reply?: any
}

export interface ChatJob {
  id: string
  memberId: string
  conversationId: string
  question: string
  state: ChatJobState
  done: Promise<ChatJobState>
  subscribe: (listener: (state: ChatJobState) => void) => () => void
  stop: () => void
}

export interface ChatSenderHandlers {
  onProgress?: (progress: any) => void
  onText?: (delta: string) => void
  onReset?: () => void
}

export interface ChatReply {
  reply: any
  conversationId?: string
}

export interface ChatSendHandle {
  promise: Promise<ChatReply>
  stop?: () => void
}

export type ChatSender = (payload: {
  memberId: string
  question: string
  context: ChatContext
  conversationId?: string
  contextRevision?: number
}, handlers: ChatSenderHandlers) => ChatSendHandle

export interface StartChatJobInput {
  memberId: string
  question: string
  context: ChatContext
  conversationId?: string
  contextRevision?: number
  userMessage?: any
}

interface Clock {
  setTimeout: (fn: () => void, ms: number) => any
  clearTimeout: (handle: any) => void
}

const defaultClock: Clock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: handle => clearTimeout(handle)
}

export function createChatJobManager(send: ChatSender, clock: Clock = defaultClock) {
  const jobs = new Map<string, ChatJob>()
  const recent = new Map<string, ChatJob>()
  let sequence = 0

  function baseState(input: StartChatJobInput): ChatJobState {
    return {
      phase: 'running',
      streamingText: '',
      progressText: '小诺收到了，正在想…',
      progressHint: '',
      progressSteps: [],
      progressSources: [],
      error: '',
      question: input.question,
      conversationId: input.conversationId || '',
      context: input.context
    }
  }

  function running(memberId: string): ChatJob | null {
    const job = recent.get(memberId)
    return job && jobs.get(job.id) === job && job.state.phase === 'running' ? job : null
  }

  function latest(memberId: string): ChatJob | null {
    const job = recent.get(memberId)
    return job && jobs.get(job.id) === job ? job : null
  }

  function start(input: StartChatJobInput): ChatJob {
    const active = running(input.memberId)
    if (active) return active

    const listeners = new Set<(state: ChatJobState) => void>()
    let settled = false
    let resolveDone!: (state: ChatJobState) => void
    const done = new Promise<ChatJobState>(resolve => { resolveDone = resolve })
    let draft = ''
    let flushTimer: any = null
    let handle: ChatSendHandle | undefined

    const job: ChatJob = {
      id: input.memberId + '|' + (input.conversationId || 'new') + '|' + (++sequence),
      memberId: input.memberId,
      conversationId: input.conversationId || '',
      question: input.question,
      state: baseState(input),
      done,
      subscribe(listener) {
        listeners.add(listener)
        listener(job.state)
        return () => listeners.delete(listener)
      },
      stop() {
        handle?.stop?.()
      }
    }

    const publish = (patch: Partial<ChatJobState>) => {
      job.state = { ...job.state, ...patch }
      for (const listener of listeners) listener(job.state)
    }

    const flush = () => {
      flushTimer = null
      publish({ streamingText: draft })
    }

    const finish = (patch: Partial<ChatJobState>) => {
      if (settled) return
      settled = true
      if (flushTimer) clock.clearTimeout(flushTimer)
      flushTimer = null
      publish(patch)
      resolveDone(job.state)
    }

    try {
      handle = send(
        {
          memberId: input.memberId,
          question: input.question,
          context: input.context,
          ...(input.conversationId ? { conversationId: input.conversationId, contextRevision: input.contextRevision || 0 } : {})
        },
        {
          onProgress: (progress: any) => {
            if (settled || !progress) return
            const sources = Array.isArray(progress.progressSources) ? progress.progressSources : job.state.progressSources
            const steps = Array.isArray(progress.progressSteps) ? progress.progressSteps : job.state.progressSteps
            publish({
              progressText: progress.progressText || job.state.progressText,
              progressHint: progress.progressHint || '',
              progressSteps: steps,
              progressSources: sources
            })
          },
          onText: (delta: string) => {
            if (settled) return
            draft += delta
            if (!flushTimer) flushTimer = clock.setTimeout(flush, 50)
          },
          onReset: () => {
            draft = ''
            if (flushTimer) { clock.clearTimeout(flushTimer); flushTimer = null }
            publish({ streamingText: '' })
          }
        }
      )
      handle.promise.then(
        reply => finish({
          phase: 'completed',
          streamingText: '',
          reply: reply.reply,
          conversationId: reply.conversationId || job.conversationId
        }),
        error => finish({
          phase: 'failed',
          streamingText: '',
          error: (error && error.message) || '回答生成失败，请重试'
        })
      )
    } catch (error: any) {
      finish({ phase: 'failed', streamingText: '', error: (error && error.message) || '回答生成失败，请重试' })
    }

    jobs.set(job.id, job)
    for (const [key, value] of jobs) {
      if (value.memberId === input.memberId && value !== job && value.state.phase !== 'running') jobs.delete(key)
    }
    recent.set(input.memberId, job)
    return job
  }

  function forget(id: string) {
    const job = jobs.get(id)
    jobs.delete(id)
    if (job && recent.get(job.memberId)?.id === id) recent.delete(job.memberId)
  }

  return { start, get: (id: string) => jobs.get(id), running, latest, forget }
}

export type ChatJobManager = ReturnType<typeof createChatJobManager>
