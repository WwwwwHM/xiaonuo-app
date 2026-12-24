// 复诊准备单状态：当前成员的「进行中准备单」与历史就诊记录；切成员自动重置，防串档。
import { reactive } from 'vue'
import { api } from '../core/api/client'
import { addMaterial, createQuestion, makeId } from '../core/logic/visit-sheet'
import type { Visit, VisitMaterial, VisitMaterialInput, VisitQuestion, QuestionSource } from '../core/logic/visit-sheet'
import type { CompleteVisitResult } from '../core/logic/types'

export const visitStore = reactive({
  memberId: '',
  loaded: false,
  loading: false,
  current: null as Visit | null,
  visits: [] as Visit[],
  error: ''
})

type QuestionAddResult = { visit: Visit; added: boolean; error: string }

export type VisitCreateFields = {
  title?: string
  appointmentDate?: string
  appointmentTime?: string
  hospital?: string
  department?: string
}

export type VisitPatchFields = {
  title?: string
  appointmentDate?: string
  appointmentTime?: string
  hospital?: string
  department?: string
  notes?: string
  nextVisitDate?: string
}

function pickText(value: any, fallback: string): string {
  if (value === null || value === undefined) return fallback
  const text = String(value)
  return text !== '' ? text : fallback
}

export function resetVisitStore() {
  visitStore.memberId = ''
  visitStore.loaded = false
  visitStore.loading = false
  visitStore.current = null
  visitStore.visits = []
  visitStore.error = ''
}

export async function loadVisits(memberId: string, force: boolean = false) {
  if (memberId === '') return
  if (!force && visitStore.loaded && visitStore.memberId === memberId) return
  if (visitStore.memberId !== memberId) resetVisitStore()
  visitStore.memberId = memberId
  visitStore.loading = true
  visitStore.error = ''
  try {
    const data = await api.visits.list(memberId)
    if (visitStore.memberId !== memberId) return // 成员已切换，丢弃过期响应
    visitStore.current = data.current !== null && data.current !== undefined ? data.current : null
    visitStore.visits = data.visits !== null && data.visits !== undefined ? data.visits : []
    visitStore.loaded = true
  } catch (error: any) {
    if (visitStore.memberId === memberId) visitStore.error = pickText(error?.message, '复诊单加载失败，请重试')
    throw error
  } finally {
    if (visitStore.memberId === memberId) visitStore.loading = false
  }
}

function applyVisit(visit: Visit) {
  const index = visitStore.visits.findIndex(item => item.id === visit.id)
  if (index >= 0) visitStore.visits.splice(index, 1, visit)
  else visitStore.visits.unshift(visit)
  if (visit.state === 'preparing') visitStore.current = visit
  else if (visitStore.current && visitStore.current.id === visit.id) visitStore.current = null
}

// 幂等创建/取回当前准备单；重复点击、断网重试都由服务端保证只有一张进行中。
export async function ensureCurrentVisit(memberId: string, fields: VisitCreateFields = {}): Promise<Visit> {
  const visit = await api.visits.create(memberId, fields)
  if (visitStore.memberId !== '' && visitStore.memberId !== memberId) resetVisitStore()
  visitStore.memberId = memberId
  applyVisit(visit)
  return visit
}

export async function saveVisitFields(visit: Visit, fields: VisitPatchFields): Promise<Visit> {
  const saved = await api.visits.patch(visit.id, visit.memberId, fields)
  applyVisit(saved)
  return saved
}

export async function saveQuestions(visit: Visit, questions: VisitQuestion[]): Promise<Visit> {
  const saved = await api.visits.patch(visit.id, visit.memberId, { questions })
  applyVisit(saved)
  return saved
}

export async function saveMaterials(visit: Visit, materials: VisitMaterial[]): Promise<Visit> {
  const saved = await api.visits.patch(visit.id, visit.memberId, { materials })
  applyVisit(saved)
  return saved
}

export async function addQuestionToCurrent(memberId: string, text: string, source: QuestionSource = 'manual'): Promise<QuestionAddResult> {
  const trimmed = String(text ?? '').trim()
  if (trimmed === '') return { visit: visitStore.current as Visit, added: false, error: '请先写下想问医生的问题' }
  const visit = visitStore.current !== null && visitStore.memberId === memberId ? visitStore.current : await ensureCurrentVisit(memberId)
  const existing = visit.questions.find(question => question.text === trimmed)
  if (existing) return { visit, added: false, error: '' }
  if (visit.questions.length >= 50) return { visit, added: false, error: '问题最多保存 50 条' }
  const saved = await saveQuestions(visit, [...visit.questions, createQuestion(trimmed, source)])
  return { visit: saved, added: true, error: '' }
}

export async function addMaterialToCurrent(memberId: string, material: VisitMaterialInput): Promise<QuestionAddResult> {
  const visit = visitStore.current !== null && visitStore.memberId === memberId ? visitStore.current : await ensureCurrentVisit(memberId)
  const result = addMaterial(visit.materials, material)
  if (!result.added) return { visit, added: false, error: result.error }
  const saved = await saveMaterials(visit, result.materials)
  return { visit: saved, added: true, error: '' }
}

export async function completeCurrentVisit(visit: Visit, body: any): Promise<CompleteVisitResult> {
  const result = await api.visits.complete(visit.id, visit.memberId, body)
  applyVisit(result.visit)
  applyVisit(result.nextVisit)
  visitStore.current = result.nextVisit
  return result
}

export async function removeVisit(visit: Visit): Promise<void> {
  await api.visits.remove(visit.id, visit.memberId)
  visitStore.visits = visitStore.visits.filter(item => item.id !== visit.id)
  if (visitStore.current !== null && visitStore.current.id === visit.id) visitStore.current = null
}

export function newProgressId(): string { return makeId() }
