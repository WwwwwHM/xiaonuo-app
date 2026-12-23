import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addMaterial, appointmentLabel, carryOverQuestions, clinicQuestions, createQuestion, formatDateCN,
  isQuestionCarryOver, isQuestionResolved, materialKindLabel, materialStatusLabel, moveQuestion, nextVisitLabel,
  removeQuestion, setQuestionKey, validateAppointmentDate, visitCounts, visitSummaryLine, visitTitle
} from '../core/logic/visit-sheet'
import type { VisitQuestion } from '../core/logic/visit-sheet'

function visit(questions: VisitQuestion[], overrides: any = {}) {
  return {
    id: 'visit-1', memberId: 'm1', title: '', appointmentDate: '2027-01-10', appointmentTime: '',
    hospital: '', department: '', state: 'preparing' as const, questions, materials: [], notes: '',
    nextVisitDate: '', completedAt: null, nextVisitId: null, ...overrides
  }
}

test('最想问的问题最多勾选三个，取消勾选后可以再选', () => {
  let questions = ['A', 'B', 'C', 'D'].map(text => createQuestion(text))
  for (const index of [0, 1, 2]) {
    const result = setQuestionKey(questions, questions[index].id, true)
    assert.equal(result.error, '')
    questions = result.questions
  }
  assert.equal(visitCounts(visit(questions)).key, 3)
  const rejected = setQuestionKey(questions, questions[3].id, true)
  assert.equal(rejected.error, '最多标记 3 个最想问的问题')
  assert.equal(rejected.questions.filter(q => q.key).length, 3)
  const cleared = setQuestionKey(questions, questions[0].id, false)
  assert.equal(cleared.error, '')
  const accepted = setQuestionKey(cleared.questions, questions[3].id, true)
  assert.equal(accepted.error, '')
  assert.equal(accepted.questions.find(q => q.id === questions[3].id)!.key, true)
})

test('问题可上下移动、删除，越界移动不改变列表', () => {
  const questions = ['A', 'B', 'C'].map(text => createQuestion(text))
  assert.deepEqual(moveQuestion(questions, 0, 1).map(q => q.text), ['B', 'A', 'C'])
  assert.deepEqual(moveQuestion(questions, 2, 1).map(q => q.text), ['A', 'B', 'C'])
  assert.deepEqual(moveQuestion(questions, -1, 1).map(q => q.text), ['A', 'B', 'C'])
  assert.deepEqual(removeQuestion(questions, questions[1].id).map(q => q.text), ['A', 'C'])
})

test('结转规则：没问到的、问了但没记答复的都带到下次；已问且有答复的不带', () => {
  const answered = { ...createQuestion('已问已答'), asked: true, answer: '三个月后复查', key: true }
  const askedNoAnswer = { ...createQuestion('问了没记'), asked: true, answer: '   ', key: true }
  const unasked = createQuestion('没问到')
  assert.equal(isQuestionResolved(answered), true)
  assert.equal(isQuestionResolved(askedNoAnswer), false)
  assert.equal(isQuestionCarryOver(askedNoAnswer), true)
  const carried = carryOverQuestions({ id: 'visit-old', questions: [answered, askedNoAnswer, unasked] })
  assert.deepEqual(carried.map(q => q.text), ['问了没记', '没问到'])
  assert.ok(carried.every(q => q.source === 'carry' && q.carriedFrom === 'visit-old' && q.asked === false && q.answer === ''))
  assert.equal(carried.find(q => q.text === '问了没记')!.key, true)
  assert.notEqual(carried[0].id, askedNoAnswer.id)
})

test('诊室模式排序：最想问的排前面，其余保持原顺序', () => {
  const questions = [
    createQuestion('普通1'), { ...createQuestion('重点1'), key: true },
    createQuestion('普通2'), { ...createQuestion('重点2'), key: true }
  ]
  assert.deepEqual(clinicQuestions(visit(questions)).map(q => q.text), ['重点1', '重点2', '普通1', '普通2'])
})

test('资料去重、上限与状态文案', () => {
  const base: any[] = []
  const first = addMaterial(base, { kind: 'report', refId: 'r1', title: '胃镜病理', source: 'report' })
  assert.equal(first.added, true)
  assert.equal(first.materials.length, 1)
  const duplicate = addMaterial(first.materials, { kind: 'report', refId: 'r1', title: '胃镜病理（重复）', source: 'report' })
  assert.equal(duplicate.added, false)
  assert.equal(duplicate.error, '')
  assert.equal(duplicate.materials.length, 1)
  const noTitle = addMaterial(first.materials, { kind: 'note', title: '  ' })
  assert.equal(noTitle.error, '资料需要标题')
  assert.equal(materialStatusLabel('available'), '原文可查看')
  assert.equal(materialStatusLabel('text_only'), '原文件已过期，仅保留电子版文字')
  assert.equal(materialStatusLabel('expired'), '原文件已过期，仅有记录')
  assert.equal(materialStatusLabel('missing'), '原始资料已不存在')
  assert.equal(materialStatusLabel('note'), '随准备单保存')
  assert.notEqual(materialStatusLabel('note'), materialKindLabel('note'), '便签资料的类型与状态文案不应重复')
  assert.equal(materialStatusLabel('link'), '智诺结果 · 需重新打开查看')
})

test('日期、标题与摘要口径', () => {
  assert.equal(formatDateCN('2027-01-10'), '2027年1月10日')
  assert.equal(formatDateCN('2027-01-10T00:00:00Z'), '')
  assert.equal(validateAppointmentDate('2027-02-28'), true)
  assert.equal(validateAppointmentDate('2027-02-30'), false)
  assert.equal(validateAppointmentDate(''), true)
  assert.equal(validateAppointmentDate('2027-1-1'), false)
  const empty = visit([])
  assert.equal(visitTitle(empty), '2027年1月10日复诊准备单')
  assert.equal(appointmentLabel(empty), '2027年1月10日')
  assert.equal(visitTitle({ ...empty, title: '春节前复查', appointmentDate: '' }), '春节前复查')
  assert.equal(appointmentLabel({ ...empty, appointmentDate: '' }), '还没填写复诊日期')
  assert.equal(nextVisitLabel({ state: 'preparing', nextVisitDate: '' }), '')
  assert.equal(nextVisitLabel({ state: 'completed', nextVisitDate: '2027-04-10' }), '医生安排的下次复诊：2027年4月10日')
  assert.equal(nextVisitLabel({ state: 'completed', nextVisitDate: '' }), '还没记下次复诊日期')
  const summary = visit([{ ...createQuestion('重点'), key: true }, createQuestion('普通')])
  assert.equal(visitSummaryLine({ questions: summary.questions, materials: [{ id: 'x', kind: 'note', title: '便签' }] }), '1 份资料 · 2 个问题（1 个最想问）')
  assert.equal(visitSummaryLine({ questions: [], materials: [] }), '还没添加资料和问题')
})
