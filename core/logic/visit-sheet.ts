// 问小诺 Android MVP 的复诊准备单模型与纯函数（端无关，Node 可直接单测）。
// 口径与服务端 backend/src/services/visits.js 保持一致：问题、资料、答复、下次日期都挂在「成员 + 一次就诊」上。

export type VisitState = 'preparing' | 'completed'
export type QuestionSource = 'manual' | 'chat' | 'report' | 'carry'
export type MaterialKind = 'report' | 'document' | 'pathology' | 'note'
export type MaterialStatus = 'available' | 'text_only' | 'expired' | 'missing' | 'note' | 'link'

export interface VisitQuestion {
  id: string
  text: string
  asked: boolean
  answer: string
  key: boolean
  source: QuestionSource
  carriedFrom: string | null
  createdAt?: string
}

export interface VisitMaterial {
  id: string
  kind: MaterialKind
  refId?: string
  shareCode?: string
  title: string
  date?: string
  source?: string
  note?: string
  addedAt?: string
  carriedFrom?: string | null
  status?: MaterialStatus
}

export interface Visit {
  id: string
  memberId: string
  title: string
  appointmentDate: string
  appointmentTime: string
  hospital: string
  department: string
  state: VisitState
  questions: VisitQuestion[]
  materials: VisitMaterial[]
  notes: string
  nextVisitDate: string
  completedAt: string | null
  nextVisitId: string | null
  createdAt?: string
  updatedAt?: string
}

export const MAX_KEY_QUESTIONS = 3
export const MAX_QUESTIONS = 50
export const MAX_MATERIALS = 40

export function makeId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
    const value = Math.floor(Math.random() * 16)
    return (char === 'x' ? value : (value & 3) | 8).toString(16)
  })
}

export function createQuestion(text: string, source: QuestionSource = 'manual', options: Partial<VisitQuestion> = {}): VisitQuestion {
  return {
    id: options.id || makeId(),
    text: String(text || '').trim(),
    asked: options.asked === true,
    answer: String(options.answer || ''),
    key: options.key === true,
    source: options.source || source,
    carriedFrom: options.carriedFrom ?? null,
    createdAt: options.createdAt || new Date().toISOString()
  }
}

export function isQuestionResolved(question: VisitQuestion): boolean {
  return question.asked === true && String(question.answer || '').trim().length > 0
}

// 结转规则（与服务端一致）：没问到的、问了但没记下答复的，都带到下一次复诊。
export function isQuestionCarryOver(question: VisitQuestion): boolean {
  return !isQuestionResolved(question)
}

export function setQuestionKey(questions: VisitQuestion[], id: string, key: boolean): { questions: VisitQuestion[]; error: string } {
  const target = questions.find(question => question.id === id)
  if (!target) return { questions, error: '问题不存在' }
  if (key && !target.key && questions.filter(question => question.key).length >= MAX_KEY_QUESTIONS) {
    return { questions, error: '最多标记 ' + MAX_KEY_QUESTIONS + ' 个最想问的问题' }
  }
  return { questions: questions.map(question => (question.id === id ? { ...question, key } : question)), error: '' }
}

export function moveQuestion(questions: VisitQuestion[], index: number, delta: number): VisitQuestion[] {
  const next = index + delta
  if (index < 0 || index >= questions.length || next < 0 || next >= questions.length) return questions
  const copy = [...questions]
  const [item] = copy.splice(index, 1)
  copy.splice(next, 0, item)
  return copy
}

export function removeQuestion(questions: VisitQuestion[], id: string): VisitQuestion[] {
  return questions.filter(question => question.id !== id)
}

export function visitCounts(visit: Pick<Visit, 'questions' | 'materials'>) {
  const questions = visit.questions || []
  const materials = visit.materials || []
  return {
    questions: questions.length,
    key: questions.filter(question => question.key).length,
    asked: questions.filter(question => question.asked).length,
    answered: questions.filter(isQuestionResolved).length,
    carryOver: questions.filter(isQuestionCarryOver).length,
    materials: materials.length,
    hasKey: questions.some(question => question.key)
  }
}

// 诊室模式排序：最想问的在前，其余保持用户原顺序。
export function clinicQuestions(visit: Pick<Visit, 'questions'>): VisitQuestion[] {
  const questions = visit.questions || []
  return [...questions.filter(question => question.key), ...questions.filter(question => !question.key)]
}

export function carryOverQuestions(visit: Pick<Visit, 'id' | 'questions'>): VisitQuestion[] {
  return (visit.questions || []).filter(isQuestionCarryOver).map(question =>
    createQuestion(question.text, 'carry', { key: question.key, carriedFrom: visit.id, createdAt: question.createdAt })
  )
}

export function materialStatusLabel(status?: MaterialStatus): string {
  switch (status) {
    case 'available': return '原文可查看'
    case 'text_only': return '原文件已过期，仅保留电子版文字'
    case 'expired': return '原文件已过期，仅有记录'
    case 'missing': return '原始资料已不存在'
    case 'note': return '随准备单保存'
    case 'link': return '智诺结果 · 需重新打开查看'
    default: return '来源待核对'
  }
}

export function materialKindLabel(kind: MaterialKind): string {
  switch (kind) {
    case 'report': return '报告'
    case 'document': return '病历资料'
    case 'pathology': return '智诺结果'
    case 'note': return '手写记录'
  }
}

export function materialKey(material: Pick<VisitMaterial, 'kind' | 'refId' | 'shareCode' | 'title'>): string {
  return material.kind + '|' + (material.refId || material.shareCode || material.title)
}

export function addMaterial(materials: VisitMaterial[], material: Omit<VisitMaterial, 'id'>): { materials: VisitMaterial[]; added: boolean; error: string } {
  if (!String(material.title || '').trim()) return { materials, added: false, error: '资料需要标题' }
  const key = materialKey(material)
  if (materials.some(item => materialKey(item) === key)) return { materials, added: false, error: '' }
  if (materials.length >= MAX_MATERIALS) return { materials, added: false, error: '本次资料最多保存 ' + MAX_MATERIALS + ' 份' }
  return {
    materials: [...materials, { ...material, id: makeId(), addedAt: new Date().toISOString() }],
    added: true,
    error: ''
  }
}

export function removeMaterial(materials: VisitMaterial[], id: string): VisitMaterial[] {
  return materials.filter(item => item.id !== id)
}

export function formatDateCN(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''))
  if (!match) return ''
  return match[1] + '年' + Number(match[2]) + '月' + Number(match[3]) + '日'
}

export function visitTitle(visit: Pick<Visit, 'title' | 'appointmentDate' | 'state'>): string {
  if (visit.title) return visit.title
  const date = formatDateCN(visit.appointmentDate)
  return date ? date + '复诊准备单' : '本次复诊准备单'
}

export function appointmentLabel(visit: Pick<Visit, 'appointmentDate' | 'appointmentTime'>): string {
  const date = formatDateCN(visit.appointmentDate)
  if (!date) return '还没填写复诊日期'
  return date + (visit.appointmentTime ? ' ' + visit.appointmentTime : '')
}

export function nextVisitLabel(visit: Pick<Visit, 'state' | 'nextVisitDate'>): string {
  if (visit.state !== 'completed') return ''
  const date = formatDateCN(visit.nextVisitDate)
  return date ? '医生安排的下次复诊：' + date : '还没记下次复诊日期'
}

export function visitSummaryLine(visit: Pick<Visit, 'questions' | 'materials'>): string {
  const counts = visitCounts(visit)
  const parts: string[] = []
  if (counts.materials) parts.push(counts.materials + ' 份资料')
  if (counts.questions) parts.push(counts.key ? counts.questions + ' 个问题（' + counts.key + ' 个最想问）' : counts.questions + ' 个问题')
  return parts.length ? parts.join(' · ') : '还没添加资料和问题'
}

export function validateAppointmentDate(value: string): boolean {
  if (!value) return true
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() === Number(match[2]) - 1 && date.getUTCDate() === Number(match[3])
}

export function questionSourceLabel(source: QuestionSource): string {
  switch (source) {
    case 'carry': return '上次带回'
    case 'chat': return '来自问小诺'
    case 'report': return '来自报告'
    default: return ''
  }
}
