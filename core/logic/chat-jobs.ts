// 对话任务单例：生成放在页面之外，离开页面只退订不取消，回来重新订阅即续上。
// 语义对齐 xiaonuo-demo/utils/chat-jobs.js：同成员同时只跑一个 job；正文 50ms 节流发布；
// 失败保留原问题；停止后不落半截答案（由服务端只在 done 时保存会话）。
import type { ChatContext } from './types'

export type ChatJobState = {
  phase: 'running' | 'completed' | 'failed'
  streamingText: string
  progressText: string
  progressHint: string
  progressSteps: string[]
  progressSources: any[]
  error: string
  errorCode: string
  errorStatus: number
  question: string
  conversationId: string
  context?: ChatContext
  reply?: any
}

export type ChatJob = {
  id: string
  memberId: string
  conversationId: string
  question: string
  state: ChatJobState
  done: Promise<ChatJobState>
  subscribe: (listener: (state: ChatJobState) => void) => () => void
  stop: () => void
}

export type ChatSenderHandlers = {
  onProgress?: (progress: any) => void
  onText?: (delta: string) => void
  onReset?: () => void
}

export type ChatReply = {
  reply: any
  conversationId?: string
}

export type ChatSendHandle = {
  promise: Promise<ChatReply>
  stop?: () => void
}

export type ChatPayload = {
  memberId: string
  question: string
  context: ChatContext
  conversationId?: string
  contextRevision?: number
}

export type ChatSender = (payload: ChatPayload, handlers: ChatSenderHandlers) => ChatSendHandle

export type StartChatJobInput = {
  memberId: string
  question: string
  context: ChatContext
  conversationId?: string
  contextRevision?: number
  userMessage?: any
}

type Clock = {
  setTimeout: (fn: () => void, ms: number) => any
  clearTimeout: (handle: any) => void
}

const defaultClock: Clock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: handle => clearTimeout(handle)
}

function pickText(value: any, fallback: string): string {
  if (value === null || value === undefined) return fallback
  const text = String(value)
  return text !== '' ? text : fallback
}

function errorMessage(error: any): string {
  if (error !== null && error !== undefined) {
    const text = pickText(error.message, '')
    if (text !== '') return text
  }
  return '回答生成失败，请重试'
}

export type ChatJobManager = {
  start: (input: StartChatJobInput) => ChatJob
  get: (id: string) => ChatJob | undefined
  running: (memberId: string) => ChatJob | null
  latest: (memberId: string) => ChatJob | null
  forget: (id: string) => void
}

export function createChatJobManager(send: ChatSender, clock: Clock = defaultClock): ChatJobManager {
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
      errorCode: '',
      errorStatus: 0,
      question: input.question,
      conversationId: pickText(input.conversationId, ''),
      context: input.context
    }
  }

  function running(memberId: string): ChatJob | null {
    const job = recent.get(memberId)
    if (job === undefined) return null
    if (jobs.get(job.id) !== job) return null
    return job.state.phase === 'running' ? job : null
  }

  function latest(memberId: string): ChatJob | null {
    const job = recent.get(memberId)
    if (job === undefined) return null
    return jobs.get(job.id) === job ? job : null
  }

  function start(input: StartChatJobInput): ChatJob {
    const active = running(input.memberId)
    if (active !== null) return active

    const listeners: Array<(state: ChatJobState) => void> = []
    let settled = false
    let resolveDone: (state: ChatJobState) => void = (state: ChatJobState) => {}
    const done = new Promise<ChatJobState>(resolve => { resolveDone = resolve })
    let draft = ''
    let flushTimer: any = null
    let handle: ChatSendHandle | undefined

    const job: ChatJob = {
      id: input.memberId + '|' + pickText(input.conversationId, 'new') + '|' + (++sequence),
      memberId: input.memberId,
      conversationId: pickText(input.conversationId, ''),
      question: input.question,
      state: baseState(input),
      done,
      subscribe(listener) {
        listeners.push(listener)
        listener(job.state)
        return () => {
          const index = listeners.indexOf(listener)
          if (index >= 0) listeners.splice(index, 1)
        }
      },
      stop() {
        if (handle !== undefined) {
          const stopper = handle.stop
          if (stopper !== undefined) stopper()
        }
      }
    }

    const publish = (patch: any) => {
      job.state = { ...job.state, ...patch }
      for (let i = 0; i < listeners.length; i++) listeners[i](job.state)
    }

    const flush = () => {
      flushTimer = null
      publish({ streamingText: draft })
    }

    const finish = (patch: any) => {
      if (settled) return
      settled = true
      if (flushTimer !== null) clock.clearTimeout(flushTimer)
      flushTimer = null
      publish(patch)
      resolveDone(job.state)
    }

    const payload: ChatPayload = {
      memberId: input.memberId,
      question: input.question,
      context: input.context
    }
    if (input.conversationId !== undefined && input.conversationId !== '') {
      payload.conversationId = input.conversationId
      const revision = Number(input.contextRevision ?? 0)
      payload.contextRevision = Number.isNaN(revision) ? 0 : revision
    }

    const handlers: ChatSenderHandlers = {
      onProgress: (progress: any) => {
        if (settled || progress === null || progress === undefined) return
        const sources = Array.isArray(progress.progressSources) ? progress.progressSources : job.state.progressSources
        const steps = Array.isArray(progress.progressSteps) ? progress.progressSteps : job.state.progressSteps
        publish({
          progressText: pickText(progress.progressText, job.state.progressText),
          progressHint: pickText(progress.progressHint, ''),
          progressSteps: steps,
          progressSources: sources
        })
      },
      onText: (delta: string) => {
        if (settled) return
        draft += delta
        if (flushTimer === null) flushTimer = clock.setTimeout(flush, 50)
      },
      onReset: () => {
        draft = ''
        if (flushTimer !== null) {
          clock.clearTimeout(flushTimer)
          flushTimer = null
        }
        publish({ streamingText: '' })
      }
    }

    try {
      handle = send(payload, handlers)
      handle.promise.then(
        reply => finish({
          phase: 'completed',
          streamingText: '',
          reply: reply.reply,
          conversationId: pickText(reply.conversationId, job.conversationId)
        }),
        error => finish({
          phase: 'failed',
          streamingText: '',
          error: errorMessage(error),
          errorCode: pickText(error?.code, ''),
          errorStatus: Number(error?.status ?? 0) || 0
        })
      )
    } catch (error: any) {
      finish({
        phase: 'failed',
        streamingText: '',
        error: errorMessage(error),
        errorCode: pickText(error?.code, ''),
        errorStatus: Number(error?.status ?? 0) || 0
      })
    }

    jobs.set(job.id, job)
    const stale: string[] = []
    jobs.forEach((value: ChatJob, key: string) => {
      if (value.memberId === input.memberId && value !== job && value.state.phase !== 'running') stale.push(key)
    })
    for (let i = 0; i < stale.length; i++) jobs.delete(stale[i])
    recent.set(input.memberId, job)
    return job
  }

  function forget(id: string) {
    const job = jobs.get(id)
    jobs.delete(id)
    if (job !== undefined) {
      const head = recent.get(job.memberId)
      if (head !== undefined && head.id === id) recent.delete(job.memberId)
    }
  }

  return { start, get: (id: string) => jobs.get(id), running, latest, forget }
}
