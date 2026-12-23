import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  REMINDER_EXAMPLES, reminderActiveCount, reminderCanConfirm, reminderCanSend, reminderCreatedNotice,
  reminderKindLabel, reminderStatusLabel, reminderStatusPillClass, reminderTimeLabel
} from '../core/logic/reminders'
import type { ReminderDraft } from '../core/logic/reminders'
import { createMockBackend } from '../preview/mock/backend'

function draft(overrides: Partial<ReminderDraft> = {}): ReminderDraft {
  return { id: 'd1', status: 'clarify', revision: 0, messages: [], candidate: null, ...overrides }
}

test('提醒状态/类型文案与状态标签样式映射', () => {
  assert.equal(reminderStatusLabel('active'), '进行中')
  assert.equal(reminderStatusLabel('completed'), '已到期')
  assert.equal(reminderStatusLabel('cancelled'), '已取消')
  assert.equal(reminderStatusPillClass('active'), '')
  assert.equal(reminderStatusPillClass('completed'), 'xn-pill--warn')
  assert.equal(reminderStatusPillClass('cancelled'), 'xn-pill--danger')
  assert.equal(reminderKindLabel('medication'), '服药')
  assert.equal(reminderKindLabel('appointment'), '就诊')
  assert.equal(reminderKindLabel('health'), '健康')
  assert.equal(reminderKindLabel(null), '提醒')
})

test('提醒时间按北京时间显示，空值与非法值返回空字符串', () => {
  // 2026-12-16T12:00:00Z = 北京时间 2026-12-16 20:00
  assert.equal(reminderTimeLabel('2026-12-16T12:00:00.000Z'), '2026-12-16 20:00')
  // 跨日：UTC 16:30 = 北京时间次日 00:30
  assert.equal(reminderTimeLabel('2026-12-16T16:30:00.000Z'), '2026-12-17 00:30')
  assert.equal(reminderTimeLabel(''), '')
  assert.equal(reminderTimeLabel(null), '')
  assert.equal(reminderTimeLabel('not-a-date'), '')
})

test('草稿只有 ready 且带候选安排时可确认；已确认后不可再发送', () => {
  const candidate = { kind: 'medication' as const, title: '按医嘱服药', scheduleLabel: '每天', nextAt: '2026-12-16T12:00:00.000Z', nextLabel: '2026-12-16 20:00:00' }
  assert.equal(reminderCanConfirm(null), false)
  assert.equal(reminderCanConfirm(draft({ status: 'clarify' })), false)
  assert.equal(reminderCanConfirm(draft({ status: 'ready', candidate })), true)
  assert.equal(reminderCanConfirm(draft({ status: 'confirmed', candidate })), false)
  assert.equal(reminderCanSend(null), true)
  assert.equal(reminderCanSend(draft({ status: 'ready' })), true)
  assert.equal(reminderCanSend(draft({ status: 'confirmed' })), false)
})

test('进行中提醒计数与创建成功文案', () => {
  const items = [
    { id: 'a', title: 'A', scheduleLabel: '', status: 'active' as const, rule: {} as any },
    { id: 'b', title: 'B', scheduleLabel: '', status: 'cancelled' as const, rule: {} as any },
    { id: 'c', title: 'C', scheduleLabel: '', status: 'active' as const, rule: {} as any }
  ]
  assert.equal(reminderActiveCount(items), 2)
  assert.equal(reminderActiveCount([]), 0)
  assert.equal(REMINDER_EXAMPLES.length, 3)
  assert.equal(reminderCreatedNotice({ title: '按医嘱服药', scheduleLabel: '每天 · 20:00' }), '已生成提醒任务：按医嘱服药。每天 · 20:00。')
})

test('mock 后端提醒契约：示例直接可确认，缺少时间先追问、补充后创建，取消后不再提醒', async () => {
  const backend = createMockBackend({ clock: () => new Date('2026-12-16T02:00:00.000Z') }) // 北京时间 10:00
  const login = await backend.request({ method: 'POST', url: '/v1/auth/login', data: { deviceId: 'rem-test', mode: 'guest' } })
  const headers = { Authorization: 'Bearer ' + login.data.token }
  const call = (method: string, url: string, data?: any) => backend.request({ method, url, data: data || {}, headers })

  // 1) 示例句一次整理完成
  let res = await call('POST', '/v1/reminders/drafts', { requestId: 'draft-1' })
  assert.equal(res.status, 201)
  res = await call('POST', '/v1/reminders/drafts/draft-1/messages', { requestId: 'turn-1', text: '每天晚上8点提醒我按医嘱服药' })
  assert.equal(res.data.status, 'ready')
  assert.equal(res.data.candidate.title, '按医嘱服药')
  assert.ok(res.data.candidate.scheduleLabel.startsWith('2026-12-16起 · 每天 · 20:00'))
  const first = await call('POST', '/v1/reminders/drafts/draft-1/confirm', { revision: res.data.revision })
  assert.equal(first.status, 201)
  assert.equal(first.data.title, '按医嘱服药')
  assert.equal(first.data.status, 'active')

  // 2) 缺少时间先追问（clarify 无候选），补充后变 ready
  await call('POST', '/v1/reminders/drafts', { requestId: 'draft-2' })
  res = await call('POST', '/v1/reminders/drafts/draft-2/messages', { requestId: 'turn-2', text: '提醒我记录血压' })
  assert.equal(res.data.status, 'clarify')
  assert.equal(res.data.candidate, null)
  assert.ok(res.data.messages[1].text.includes('具体几点几分提醒'))
  res = await call('POST', '/v1/reminders/drafts/draft-2/messages', { requestId: 'turn-3', text: '每天早上7点' })
  assert.equal(res.data.status, 'ready')
  assert.equal(res.data.candidate.title, '记录血压')
  assert.ok(res.data.candidate.scheduleLabel.includes('每天 · 07:00'))
  // 重复提交同一 requestId 幂等
  const replay = await call('POST', '/v1/reminders/drafts/draft-2/messages', { requestId: 'turn-3', text: '每天早上7点' })
  assert.equal(replay.data.revision, res.data.revision)

  // 3) 列表 + 取消
  const second = await call('POST', '/v1/reminders/drafts/draft-2/confirm', { revision: res.data.revision })
  let list = await call('GET', '/v1/reminders')
  assert.equal(list.data.items.length, 2)
  assert.equal(list.data.draft, null)
  const cancelled = await call('POST', '/v1/reminders/' + second.data.id + '/cancel', {})
  assert.equal(cancelled.data.status, 'cancelled')
  assert.equal(cancelled.data.nextAt, null)
  list = await call('GET', '/v1/reminders')
  assert.equal(list.data.items.filter((item: any) => item.status === 'active').length, 1)
})
