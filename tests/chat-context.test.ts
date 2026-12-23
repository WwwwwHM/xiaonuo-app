import { test } from 'node:test'
import assert from 'node:assert/strict'

// 回归：从报告/病理页设置上下文后首次进入问小诺（chatState.memberId 还是空），
// ensureChatFor 里的 resetChat 不能把刚写入存储的上下文清掉；切换成员时也不能串用其他成员的上下文。
const memory = new Map<string, string>()
;(globalThis as any).uni = {
  getStorageSync: (key: string) => memory.get(key) ?? '',
  setStorageSync: (key: string, value: any) => { memory.set(key, typeof value === 'string' ? value : JSON.stringify(value)) },
  removeStorageSync: (key: string) => { memory.delete(key) }
}

const { session } = await import('../composables/useSession')
const { chatState, ensureChatFor, setChatContext, clearChatContext } = await import('../composables/useChat')

test('首次进入问小诺保留报告上下文；切换成员隔离上下文', () => {
  session.memberId = 'member-a'
  setChatContext({ type: 'report', reportId: 'report-1' }, '报告：胃镜病理报告')
  ensureChatFor('member-a')
  assert.equal(chatState.memberId, 'member-a')
  assert.equal(chatState.context.type, 'report')
  assert.equal(chatState.context.reportId, 'report-1')
  assert.equal(chatState.contextLabel, '报告：胃镜病理报告')

  // 同一成员再次进入保持上下文
  ensureChatFor('member-a')
  assert.equal(chatState.context.type, 'report')

  // 切到成员 B：不能继承 A 的报告上下文
  session.memberId = 'member-b'
  ensureChatFor('member-b')
  assert.equal(chatState.memberId, 'member-b')
  assert.equal(chatState.context.type, 'general')
  assert.equal(chatState.contextLabel, '')

  // 成员 B 设置病理上下文后再次进入仍保留
  setChatContext({ type: 'pathology', shareCode: 'abc' }, '智诺病理结果')
  ensureChatFor('member-b')
  assert.equal(chatState.context.type, 'pathology')
  assert.equal(chatState.context.shareCode, 'abc')

  // 切回成员 A：B 的上下文不会串给 A
  ensureChatFor('member-a')
  assert.equal(chatState.memberId, 'member-a')
  assert.equal(chatState.context.type, 'general')

  clearChatContext()
  assert.equal(chatState.context.type, 'general')
})
