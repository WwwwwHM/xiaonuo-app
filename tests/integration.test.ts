import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMockBackend } from '../preview/mock/backend'
import { createMockUni } from '../preview/mock/uni-adapter'
import { api } from '../core/api/client'
import { markdownBlocks } from '../core/logic/markdown-blocks'

test('端到端（模拟后端）：游客登录→复诊准备单→完成就诊结转→流式对话→病理结果', async () => {
  const backend = createMockBackend()
  ;(globalThis as any).uni = createMockUni(backend)
  const { session, installSessionHandlers, loginGuest, switchMember } = await import('../composables/useSession')
  const store = await import('../composables/useVisitStore')
  installSessionHandlers()
  const data = await loginGuest()
  assert.equal(session.guest, true)
  assert.equal(session.memberId, data.memberId)
  assert.equal(session.members.length, 1)

  // 1) 准备单幂等创建 + 修改日期
  const visit = await store.ensureCurrentVisit(session.memberId, { appointmentDate: '2027-01-10', hospital: '肿瘤医院' })
  const again = await store.ensureCurrentVisit(session.memberId, { appointmentDate: '2027-02-02' })
  assert.equal(again.id, visit.id)
  assert.equal(again.appointmentDate, '2027-01-10')
  assert.equal(store.visitStore.visits.length, 1)

  // 2) 报告加入资料、问题加入准备单
  const report = await api.reports.createPaste(session.memberId, '胃镜病理：黏膜慢性炎伴不典型增生，免疫组化待补。', '胃镜病理', store.newProgressId())
  const material = await store.addMaterialToCurrent(session.memberId, { kind: 'report', refId: report.id, title: report.title, date: report.date, source: 'report' })
  assert.equal(material.added, true)
  assert.equal(material.visit.materials[0].status, 'available')
  const duplicate = await store.addMaterialToCurrent(session.memberId, { kind: 'report', refId: report.id, title: '重复添加', source: 'report' })
  assert.equal(duplicate.added, false)
  const q1 = await store.addQuestionToCurrent(session.memberId, '这两份报告能直接比较吗？', 'manual')
  const q2 = await store.addQuestionToCurrent(session.memberId, '下次复查要查哪些项目？', 'chat')
  const q3 = await store.addQuestionToCurrent(session.memberId, '这个免疫组化是什么意思？', 'report')
  assert.equal(q1.added && q2.added && q3.added, true)
  const dupQuestion = await store.addQuestionToCurrent(session.memberId, '这两份报告能直接比较吗？')
  assert.equal(dupQuestion.added, false)
  await store.addQuestionToCurrent(session.memberId, '饮食上要注意什么？', 'manual')

  // 3) 最想问最多三个：直接保存四个勾选应被服务端拒绝
  const current = store.visitStore.current!
  const questions = current.questions.map((q, index) => ({ ...q, key: index < 3 }))
  await store.saveQuestions(current, questions)
  const tooMany = await api.visits.patch(current.id, session.memberId, { questions: current.questions.map(q => ({ ...q, key: true })) }).catch((error: any) => error)
  assert.equal(tooMany.code, 'VISIT_KEY_LIMIT')

  // 4) 完成就诊：已问且有答复的留下，其他问题与资料结转到下一张准备单
  const latest = store.visitStore.current!
  const answeredId = latest.questions[0].id
  const result = await store.completeCurrentVisit(latest, {
    nextVisitDate: '2027-04-10', notes: '医生说三个月后复查',
    answers: [{ id: answeredId, asked: true, answer: '可以带上原件让医生对照' }]
  })
  assert.equal(result.visit.state, 'completed')
  assert.equal(result.nextVisit.state, 'preparing')
  assert.equal(result.nextVisit.appointmentDate, '2027-04-10')
  assert.deepEqual(result.nextVisit.questions.map(q => q.text), ['下次复查要查哪些项目？', '这个免疫组化是什么意思？', '饮食上要注意什么？'])
  assert.ok(result.nextVisit.questions.every(q => q.carriedFrom === latest.id))
  assert.equal(result.nextVisit.questions[0].key, true)
  assert.equal(result.nextVisit.materials.length, 1)
  assert.equal(store.visitStore.current!.id, result.nextVisit.id)
  assert.equal(store.visitStore.visits.length, 2)

  // 5) 流式对话（NDJSON 分块）：进度、逐字文本与最终回答一致
  const progressCalls: any[] = []
  let streamed = ''
  const handle = api.chat({ memberId: session.memberId, question: '复诊前怎么整理问题？', context: { type: 'general' } }, {
    onProgress: view => progressCalls.push(view),
    onText: delta => { streamed += delta }
  })
  const reply = await handle.promise
  assert.match(reply.reply.text, /演示/)
  assert.ok(streamed.length > 10)
  assert.equal(streamed, reply.reply.text)
  assert.ok(progressCalls.length >= 1)

  // 6) 停止生成：不落半截答案
  const stopHandle = api.chat({ memberId: session.memberId, question: '会被停止的问题', context: { type: 'general' } }, { onText: () => {} })
  stopHandle.stop()
  const stopped = await stopHandle.promise.catch((error: any) => error)
  assert.equal(stopped.code, 'CHAT_CANCELLED')

  // 7) 病理分享结果按块渲染
  const pathology = await api.pathology.resolve('http://43.143.93.92/#/share/slice?code=' + 'a'.repeat(32))
  const blocks = markdownBlocks(pathology.markdown)
  assert.ok(blocks.some(block => block.type === 'heading'))
  assert.ok(blocks.some(block => block.type === 'quote'))
  assert.ok(blocks.some(block => block.type === 'bullet'))

  // 8) 切换成员后数据隔离（新成员没有复诊单）
  const family = await api.members.create({ name: '母亲', relation: '母亲', age: 63 })
  session.members.push(family)
  await switchMember(family.id)
  await store.loadVisits(family.id, true)
  assert.equal(store.visitStore.current, null)
  assert.equal(store.visitStore.visits.length, 0)
})
