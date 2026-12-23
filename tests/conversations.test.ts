import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  beijingDateTime, conversationContextLabel, conversationTitle, displayMessages, newReminderMessages
} from '../core/logic/conversations'
import { createMockBackend } from '../preview/mock/backend'

test('会话消息映射：提醒卡片/报告关联/跳过未支持的资料消息', () => {
  const messages = displayMessages({ messages: [
    { role: 'user', text: '这个免疫组化是什么意思？' },
    { role: 'assistant', text: '免疫组化是…', followUpQuestions: ['要问医生吗？', '', 3] as any },
    { role: 'assistant', type: 'document_actions', text: '文档已处理' },
    { role: 'assistant', type: 'report_attachment', reportId: 'r1', reportTitle: '胃镜病理报告', text: '已关联报告：胃镜病理报告' },
    { role: 'assistant', type: 'reminder', deliveryId: 'd1', title: '按医嘱服药', dueAt: '2026-12-16T12:00:00.000Z', location: '家', details: '饭后', kind: 'medication', text: '定时提醒：按医嘱服药' },
    { role: 'assistant', type: 'reminder', deliveryId: 'd2', title: '记录血压' },
    { role: 'assistant', text: '   ' },
    { role: 'system', text: '不应出现' }
  ] })
  assert.equal(messages.length, 5)
  assert.equal(messages[0].role, 'user')
  assert.deepEqual(messages[1].followUps, ['要问医生吗？'])
  assert.equal(messages[2].text, '已关联报告：胃镜病理报告')
  assert.equal(messages[3].id, 'reminder-d1')
  assert.equal(messages[3].reminder!.title, '按医嘱服药')
  assert.equal(messages[3].reminder!.dueLabel, '2026-12-16 20:00')
  assert.equal(messages[3].reminder!.location, '家')
  assert.equal(messages[4].id, 'reminder-d2')
  assert.equal(messages[4].reminder!.title, '记录血压')
  assert.equal(messages[4].text, '定时提醒：记录血压')
})

test('收件箱只追加未展示过的提醒卡片', () => {
  const conversation = { messages: [
    { role: 'user', text: '你好' },
    { role: 'assistant', type: 'reminder', deliveryId: 'd1', title: '按医嘱服药', dueLabel: '2026-12-16 20:00' },
    { role: 'assistant', text: '普通回答' }
  ] }
  assert.equal(newReminderMessages(conversation, ['reminder-d1']).length, 0)
  const fresh = newReminderMessages(conversation, [])
  assert.equal(fresh.length, 1)
  assert.equal(fresh[0].reminder!.title, '按医嘱服药')
  assert.equal(displayMessages(null).length, 0)
})

test('会话上下文标签、标题与北京时间显示', () => {
  assert.equal(conversationContextLabel({ type: 'report' }), '报告')
  assert.equal(conversationContextLabel({ type: 'pathology' }), '病理')
  assert.equal(conversationContextLabel({ type: 'article' }), '科普')
  assert.equal(conversationContextLabel({ type: 'general' }), '通用')
  assert.equal(conversationContextLabel(null), '通用')
  assert.equal(conversationTitle({ title: '  ' }), '新对话')
  assert.equal(conversationTitle({ title: '复诊准备' }), '复诊准备')
  assert.equal(beijingDateTime('2026-12-16T16:30:00.000Z'), '2026-12-17 00:30')
  assert.equal(beijingDateTime(''), '')
  assert.equal(beijingDateTime('bad'), '')
})

test('mock 会话历史与到期提醒收件箱契约', async () => {
  let nowMs = Date.parse('2026-12-16T10:00:00+08:00')
  const backend = createMockBackend({ clock: () => new Date(nowMs) })
  const login = await backend.request({ method: 'POST', url: '/v1/auth/login', data: { deviceId: 'conv-test', mode: 'guest' } })
  const headers = { Authorization: 'Bearer ' + login.data.token }
  const call = (method: string, url: string, data?: any) => backend.request({ method, url, data: data || {}, headers })
  const bootstrap = await call('GET', '/v1/bootstrap')
  const memberId = bootstrap.data.memberId
  const report = await call('POST', '/v1/reports', { memberId, sourceType: 'paste', text: '免疫组化：CK7(+)', title: '胃镜病理', progressId: 'p-1' })

  // 1) 首问自动建会话；同会话续问追加消息
  const first = await call('POST', '/v1/chat', { memberId, question: '这份报告怎么看？', context: { type: 'general' } })
  const convId = first.data.reply.conversationId
  assert.ok(/^[a-f0-9-]{36}$/.test(convId), '应返回新会话 ID：' + convId)
  assert.equal(first.data.conversationId, convId)
  const second = await call('POST', '/v1/chat', { memberId, question: '复诊要带什么？', context: { type: 'general' }, conversationId: convId })
  assert.equal(second.status, 200)
  let conversation = await call('GET', '/v1/conversations/' + convId)
  assert.equal(conversation.data.messages.length, 4)
  assert.equal(conversation.data.title, '这份报告怎么看？')

  // 2) 切换上下文：/context 追加报告关联消息并升 contextRevision；旧 revision 再发被 409 拒绝
  const withReport = await call('POST', '/v1/conversations/' + convId + '/context', { context: { type: 'report', reportId: report.data.id }, contextRevision: 0 })
  assert.equal(withReport.status, 200)
  assert.equal(withReport.data.contextRevision, 1)
  assert.ok(withReport.data.messages.some((m: any) => m.type === 'report_attachment' && m.reportId === report.data.id))
  const stale = await call('POST', '/v1/chat', { memberId, question: '继续问', context: { type: 'report', reportId: report.data.id }, conversationId: convId, contextRevision: 0 })
  assert.equal(stale.status, 409)
  assert.equal(stale.data.code, 'CONVERSATION_CHANGED')
  // 上下文不一致直接发也会被拒绝
  const wrongContext = await call('POST', '/v1/chat', { memberId, question: '继续问', context: { type: 'general' }, conversationId: convId })
  assert.equal(wrongContext.status, 409)
  assert.equal(wrongContext.data.code, 'CONTEXT_CHANGED')
  const third = await call('POST', '/v1/chat', { memberId, question: '这个指标说明什么？', context: { type: 'report', reportId: report.data.id }, conversationId: convId, contextRevision: 1 })
  assert.equal(third.status, 200)
  assert.equal(third.data.reply.conversationId, convId)

  // 3) 历史列表：当前成员、按更新时间倒序、游标分页；改名、新建、删除
  // 时钟冻结时两次写入 updatedAt 相同，排序会退化成按随机 id；先推进 1 秒让“新建排最前”可确定复现。
  nowMs += 1000
  const secondConv = await call('POST', '/v1/conversations', { memberId })
  assert.equal(secondConv.status, 201)
  let list = await call('GET', '/v1/conversations?memberId=' + memberId)
  assert.equal(list.data.items.length, 2)
  assert.equal(list.data.items[0].id, secondConv.data.id) // 最新更新排前
  const paged = await call('GET', '/v1/conversations?memberId=' + memberId + '&limit=1')
  assert.equal(paged.data.items.length, 1)
  assert.ok(paged.data.nextCursor)
  const nextPage = await call('GET', '/v1/conversations?memberId=' + memberId + '&limit=1&cursor=' + encodeURIComponent(paged.data.nextCursor))
  assert.equal(nextPage.data.items.length, 1)
  assert.equal(nextPage.data.items[0].id, paged.data.items[0].id === convId ? secondConv.data.id : convId)
  assert.equal(nextPage.data.nextCursor, null)
  const renamed = await call('PATCH', '/v1/conversations/' + convId, { title: '报告咨询记录' })
  assert.equal(renamed.data.title, '报告咨询记录')
  assert.equal(renamed.data.titleSource, 'manual')
  const deleted = await call('DELETE', '/v1/conversations/' + secondConv.data.id)
  assert.equal(deleted.status, 204)
  list = await call('GET', '/v1/conversations?memberId=' + memberId)
  assert.equal(list.data.items.length, 1)
  assert.equal(list.data.items[0].title, '报告咨询记录')

  // 4) 到期提醒：时间前进到 20:01 → 同步收件箱把提醒送进会话，读回执后不再重复送达
  await call('POST', '/v1/reminders/drafts', { requestId: 'draft-conv-1' })
  await call('POST', '/v1/reminders/drafts/draft-conv-1/messages', { requestId: 'turn-conv-1', text: '每天晚上8点提醒我按医嘱服药' })
  const drafted = await call('GET', '/v1/reminders')
  const confirmed = await call('POST', '/v1/reminders/drafts/draft-conv-1/confirm', { revision: drafted.data.draft.revision })
  assert.equal(confirmed.data.status, 'active')
  nowMs = Date.parse('2026-12-16T20:01:00+08:00')
  const synced = await call('POST', '/v1/reminders/inbox/sync', { conversationId: convId })
  assert.equal(synced.status, 200)
  assert.equal(synced.data.deliveryIds.length, 1)
  const reminderMessage = synced.data.conversation.messages.find((m: any) => m.type === 'reminder')
  assert.ok(reminderMessage, '会话里应出现定时提醒消息')
  assert.equal(reminderMessage.title, '按医嘱服药')
  assert.equal(reminderMessage.dueLabel, '2026-12-16 20:00:00')
  assert.equal(reminderMessage.dueAt, '2026-12-16T12:00:00.000Z')
  await call('POST', '/v1/reminders/inbox/read', { ids: synced.data.deliveryIds })
  const again = await call('POST', '/v1/reminders/inbox/sync', { conversationId: convId })
  assert.deepEqual(again.data, { conversation: null, deliveryIds: [] })

  // 5) 清空全部历史对话需确认文字
  const wrongClear = await call('POST', '/v1/conversations/clear', { confirmation: '清空' })
  assert.equal(wrongClear.status, 400)
  const cleared = await call('POST', '/v1/conversations/clear', { confirmation: '清空历史对话' })
  assert.equal(cleared.data.deletedCount, 1)
  list = await call('GET', '/v1/conversations?memberId=' + memberId)
  assert.equal(list.data.items.length, 0)
})
