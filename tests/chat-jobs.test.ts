import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createChatJobManager } from '../core/logic/chat-jobs'

function manualClock() {
  let nextId = 1
  const timers = new Map<number, () => void>()
  return {
    setTimeout(fn: () => void) { const id = nextId++; timers.set(id, fn); return id },
    clearTimeout(id: number) { timers.delete(id) },
    flush() { const entries = [...timers.entries()]; timers.clear(); for (const [, fn] of entries) fn() },
    pending() { return timers.size }
  }
}

test('对话任务：同一成员运行中只启动一次，离开页面仍继续，重新订阅能拿到当前正文', async () => {
  const clock = manualClock()
  let handlers: any
  let resolveRequest: any
  let calls = 0
  const manager = createChatJobManager((_payload, h) => {
    calls++
    handlers = h
    return { promise: new Promise(resolve => { resolveRequest = resolve }) }
  }, clock)
  const job = manager.start({ memberId: 'm1', question: '这份报告怎么看？', context: { type: 'general' }, userMessage: { role: 'user' } })
  const duplicate = manager.start({ memberId: 'm1', question: '重复点击', context: { type: 'general' } })
  assert.equal(duplicate.id, job.id)
  assert.equal(calls, 1)
  handlers.onProgress({ progressText: '小诺在细读报告…', progressSteps: ['提交问题'] })
  handlers.onText('你好，')
  handlers.onText('这是回答。')
  // 50ms 节流：尚未 flush 前只保留在草稿里
  assert.equal(job.state.streamingText, '')
  clock.flush()
  assert.equal(job.state.streamingText, '你好，这是回答。')
  assert.equal(job.state.progressText, '小诺在细读报告…')
  // 退订后重新订阅仍拿到当前状态
  const received: string[] = []
  const unsubscribe = job.subscribe(state => received.push(state.phase + ':' + state.streamingText))
  assert.deepEqual(received, ['running:你好，这是回答。'])
  unsubscribe()
  resolveRequest({ reply: { text: '最终回答' }, conversationId: 'conv-1' })
  const state = await job.done
  assert.equal(state.phase, 'completed')
  assert.deepEqual(state.reply, { text: '最终回答' })
  assert.equal(state.conversationId, 'conv-1')
  assert.equal(state.streamingText, '')
  assert.equal(manager.running('m1'), null)
  assert.equal(manager.latest('m1')!.id, job.id)
})

test('对话任务：reset 清空草稿、失败保留原问题、停止调用底层取消', async () => {
  const clock = manualClock()
  let handlers: any
  let rejectRequest: any
  let stopped = 0
  const manager = createChatJobManager((_payload, h) => {
    handlers = h
    return {
      promise: new Promise((_, reject) => { rejectRequest = reject }),
      stop: () => { stopped++ }
    }
  }, clock)
  const job = manager.start({ memberId: 'm2', question: '需要治疗吗？', context: { type: 'report', reportId: 'r1' } })
  handlers.onText('半截')
  clock.flush()
  handlers.onReset()
  assert.equal(job.state.streamingText, '')
  handlers.onText('重新开始')
  clock.flush()
  job.stop()
  assert.equal(stopped, 1)
  rejectRequest(new Error('回答连接中断，请检查网络后重试'))
  const state = await job.done
  assert.equal(state.phase, 'failed')
  assert.equal(state.error, '回答连接中断，请检查网络后重试')
  assert.equal(state.question, '需要治疗吗？')
  assert.equal(state.streamingText, '')
})

test('对话任务：发送同步抛错也落为 failed 且保留问题', async () => {
  const manager = createChatJobManager(() => { throw new Error('网络连接失败') })
  const job = manager.start({ memberId: 'm3', question: '怎么复查？', context: { type: 'general' } })
  const state = await job.done
  assert.equal(state.phase, 'failed')
  assert.equal(state.error, '网络连接失败')
  assert.equal(state.question, '怎么复查？')
})

test('对话任务：只保留最近一个已结束任务，不同成员互不影响', async () => {
  const manager = createChatJobManager(() => ({ promise: Promise.resolve({ reply: { text: 'ok' } }) }))
  const first = manager.start({ memberId: 'm4', question: 'q1', context: { type: 'general' } })
  await first.done
  const second = manager.start({ memberId: 'm4', question: 'q2', context: { type: 'general' } })
  await second.done
  assert.equal(manager.get(first.id), undefined)
  assert.equal(manager.latest('m4')!.id, second.id)
  const other = manager.start({ memberId: 'm5', question: 'q3', context: { type: 'general' } })
  await other.done
  assert.equal(manager.latest('m4')!.id, second.id)
  assert.equal(manager.latest('m5')!.id, other.id)
})

test('对话任务：失败保留错误码与状态，供界面区分权限类失败', async () => {
  const manager = createChatJobManager(() => ({
    promise: Promise.reject(Object.assign(new Error('请先完成微信登录后使用'), { status: 403, code: 'LOGIN_REQUIRED' }))
  }))
  const job = manager.start({ memberId: 'm6', question: '怎么整理问题？', context: { type: 'general' } })
  const state = await job.done
  assert.equal(state.phase, 'failed')
  assert.equal(state.errorCode, 'LOGIN_REQUIRED')
  assert.equal(state.errorStatus, 403)
  assert.equal(state.error, '请先完成微信登录后使用')
})
