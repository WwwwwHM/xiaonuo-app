// 预览壳 / Node 联调用的后端模拟：按真实 /v1 契约实现（游客登录、bootstrap、复诊单、报告、病理、流式对话、账号）。
// 仅用于浏览器演示与自动化测试：所有内容为虚构演示数据，不连接真实模型、不上传任何资料。
import type { Report } from '../../core/logic/types'
import type { Reminder, ReminderDraftStatus, ReminderKind, ReminderMessage, ReminderRule } from '../../core/logic/reminders'
import type { Visit, VisitMaterial, VisitQuestion } from '../../core/logic/visit-sheet'
import { isQuestionCarryOver, makeId, validateAppointmentDate } from '../../core/logic/visit-sheet'

export interface MockResponse { status: number; data: any }
export interface MockChunkHandlers { onChunk: (chunk: string) => void; onEnd: () => void; onError?: (message: string) => void }

const DEMO_PATHOLOGY_MARKDOWN = [
  '> 本结果由智诺（希诺 MSAC）提供，问小诺仅作整理与展示；不替代医生诊断，请以正式病理报告和主管医生意见为准',
  '',
  '# 病理分析结果（演示数据）',
  '',
  '**病理号** DEMO-2026-001 · **部位** 胃',
  '',
  '## 诊断结论',
  '',
  '（演示）黏膜慢性炎伴轻度不典型增生，局灶肠上皮化生。',
  '',
  '## 分期说明',
  '',
  '**pTNM** pT1N0M0',
  '',
  '## 其他要点',
  '',
  '- **切缘** 阴性：未见肿瘤累及',
  '- **淋巴结** 阴性：0/12 枚',
  '- **脉管侵犯** 未见',
  '',
  '## 说明',
  '',
  '- 本页为预览用虚构材料，所有编号、结论均为演示文本'
].join('\n')

const DEMO_TERMS = ['免疫组化', '不典型增生', '肠上皮化生', '淋巴结', '脉管侵犯', '切缘']

interface MockUser {
  id: string
  tier: 'guest' | 'member'
  profile: any
  members: { id: string; name: string; relation: string; age: number | null }[]
  reports: Record<string, Report[]>
  records: Record<string, any[]>
  visits: Record<string, Visit[]>
  reminders: Reminder[]
  reminderDraft: MockReminderDraft | null
  reminderDeliveries: MockReminderDelivery[]
  conversations: MockConversation[]
}

interface MockConversation {
  id: string
  memberId: string
  title: string
  titleSource: string
  titleRevision: number
  context: any
  contextRevision: number
  messages: any[]
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

interface MockReminderDelivery {
  id: string
  reminderId: string
  title: string
  dueAt: string
  dueLabel: string
  kind: string
  details: string
  location: string
  conversationId?: string
  readAt: string | null
  createdAt: string
}

interface MockReminderDraft {
  id: string
  status: ReminderDraftStatus
  revision: number
  messages: ReminderMessage[]
  fields: ReminderRule
  requests: { id: string; text: string }[]
  reminderId?: string
}

// ---------- 定时提醒 mock 规划（仅用于预览演示：规则确定性解析，不连接模型） ----------
const WEEKDAY_TEXT: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }

function pad2(value: number): string { return String(value).padStart(2, '0') }
function beijingDate(ms: number): string { return new Date(ms + 8 * 3600000).toISOString().slice(0, 10) }
function beijingLabel(iso: string): string { return new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ') }
function addDays(date: string, days: number): string { return beijingDate(Date.parse(date + 'T00:00:00+08:00') + days * 86400000) }

function emptyReminderFields(): ReminderRule {
  return { kind: null, title: null, details: null, location: null, date: null, times: [], repeat: null, weekdays: [], endDate: null }
}

function parseReminderTime(text: string): { hour: number; minute: number } | null {
  const colon = /(\d{1,2}):(\d{2})/.exec(text)
  const point = /(上午|早上|早晨|中午|下午|晚上|傍晚)?\s*(\d{1,2})\s*[点时](?:\s*(\d{1,2})\s*分?)?/.exec(text)
  let hour = -1, minute = 0, period = ''
  if (colon) { hour = Number(colon[1]); minute = Number(colon[2]) }
  else if (point) { period = point[1] || ''; hour = Number(point[2]); minute = point[3] ? Number(point[3]) : 0 }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  if ((period === '下午' || period === '晚上' || period === '傍晚') && hour < 12) hour += 12
  if (period === '中午' && hour < 11) hour += 12
  return { hour, minute }
}

function detectReminderKind(text: string): ReminderKind | null {
  if (/吃药|服药|用药|胶囊|片剂|药/.test(text)) return 'medication'
  if (/复诊|复查|就诊|门诊|挂号|去医院|检查|化疗|放疗|输液|体检/.test(text)) return 'appointment'
  if (/记录|测量|测血压|测血糖|喝水|运动|散步|锻炼|体重|血压|血糖/.test(text)) return 'health'
  return null
}

function planReminderMock(fields: ReminderRule, text: string, nowMs: number): ReminderRule {
  const next: ReminderRule = { ...fields, times: [...fields.times], weekdays: [...fields.weekdays] }
  const today = beijingDate(nowMs)
  const kind = detectReminderKind(text)
  if (kind) next.kind = kind
  const titleMatch = /提醒(?:我|一下)?\s*([^，。,.!?！？]+)/.exec(text)
  if (titleMatch) {
    let title = titleMatch[1].trim()
    title = title.replace(/^(?:在|到|去)[^，。,\s]{1,18}?(?=复诊|复查|就诊|门诊|检查|做|$)/, '').replace(/^(?:要|记得)/, '').trim() || title
    next.title = title.slice(0, 80)
  }
  const location = /(?:在|到|去)([\u4e00-\u9fa5A-Za-z0-9]{1,18}(?:医院|门诊|诊所|卫生院|院区))/.exec(text)
  if (location) next.location = location[1]
  const time = parseReminderTime(text)
  if (time) next.times = [pad2(time.hour) + ':' + pad2(time.minute)]
  if (/每天|每日|每晚|每早/.test(text)) next.repeat = 'daily'
  else if (/每周/.test(text)) {
    next.repeat = 'weekly'
    const days: number[] = []
    const weekdays = /周([一二三四五六日天])/g
    let weekdayMatch: RegExpExecArray | null
    while ((weekdayMatch = weekdays.exec(text))) {
      const value = WEEKDAY_TEXT[weekdayMatch[1]]
      if (value && !days.includes(value)) days.push(value)
    }
    if (days.length) next.weekdays = days.sort((a, b) => a - b)
  } else if (/明天|明早|明晚|后天|今天|今晚|\d{1,2}月\d{1,2}[日号]?|\d{4}-\d{1,2}-\d{1,2}/.test(text)) {
    if (!next.repeat) next.repeat = 'once'
  }
  if (/今天|今晚/.test(text)) next.date = today
  else if (/明天|明早|明晚/.test(text)) next.date = addDays(today, 1)
  else if (/后天/.test(text)) next.date = addDays(today, 2)
  else {
    const isoDate = /(\d{4})-(\d{2})-(\d{2})/.exec(text)
    const monthDay = /(\d{1,2})月(\d{1,2})[日号]?/.exec(text)
    if (isoDate) next.date = isoDate[1] + '-' + isoDate[2] + '-' + isoDate[3]
    else if (monthDay) next.date = today.slice(0, 4) + '-' + pad2(Number(monthDay[1])) + '-' + pad2(Number(monthDay[2]))
  }
  return next
}

function nextReminderOccurrence(rule: ReminderRule, afterMs: number): string | null {
  const from = beijingDate(afterMs)
  const start = rule.date && rule.date > from ? rule.date : from
  if (rule.repeat === 'once' && rule.date && rule.date < from) return null
  const base = rule.repeat === 'once' ? (rule.date || from) : start
  const first = Date.parse(base + 'T00:00:00+08:00')
  for (let day = 0; day < (rule.repeat === 'once' ? 1 : 8); day++) {
    const ms = first + day * 86400000
    const current = beijingDate(ms)
    if (rule.endDate && current > rule.endDate) return null
    const weekday = new Date(ms + 8 * 3600000).getUTCDay() || 7
    if (rule.repeat === 'weekly' && !rule.weekdays.includes(weekday)) continue
    for (const time of rule.times) {
      const at = Date.parse(current + 'T' + time + '+08:00')
      if (at > afterMs) return new Date(at).toISOString()
    }
  }
  return null
}

function readyReminderMock(fields: ReminderRule, nowMs: number): { ready: boolean; missing: string[]; rule: ReminderRule; nextAt: string | null } {
  const rule: ReminderRule = {
    ...fields,
    times: [...new Set(fields.times.map(value => value.length === 5 ? value + ':00' : value))].sort(),
    weekdays: [...new Set(fields.weekdays)].sort((a, b) => a - b)
  }
  const missing: string[] = []
  if (!rule.title || !rule.kind) missing.push('提醒事项')
  if (!rule.repeat) missing.push('提醒一次、每天还是每周')
  if (!rule.times.length) missing.push('具体几点几分提醒')
  if (!rule.date && rule.repeat === 'once') missing.push('提醒日期')
  if (!rule.date && (rule.repeat === 'daily' || rule.repeat === 'weekly')) rule.date = beijingDate(nowMs)
  if (rule.repeat === 'weekly' && !rule.weekdays.length) missing.push('每周哪几天提醒')
  if (rule.kind === 'appointment' && !rule.location) missing.push('就诊地点（尚未确定也可以告诉我）')
  if (rule.endDate && rule.date && rule.endDate < rule.date) missing.push('晚于开始日期的结束日期')
  if (missing.length) return { ready: false, missing, rule, nextAt: null }
  const nextAt = nextReminderOccurrence(rule, nowMs)
  if (!nextAt) return { ready: false, missing: ['一个尚未过去的提醒时间'], rule, nextAt: null }
  return { ready: true, missing: [], rule, nextAt }
}

function describeReminderRule(rule: ReminderRule): string {
  const weekdays = rule.weekdays.map(n => ['', '一', '二', '三', '四', '五', '六', '日'][n] || '').join('、')
  const repeat = rule.repeat === 'daily' ? '每天' : rule.repeat === 'weekly' ? '每周' + weekdays : '仅一次'
  return [
    (rule.date || '') + '起',
    repeat,
    rule.times.map(time => time.endsWith(':00') ? time.slice(0, 5) : time).join('、'),
    rule.endDate ? '至' + rule.endDate : rule.repeat === 'once' ? '' : '持续至取消'
  ].filter(Boolean).join(' · ') + '（北京时间）'
}

interface ProgressState { state: 'running' | 'done'; revision: number; events: any[] }

export function createMockBackend(options: { clock?: () => Date } = {}) {
  const clock = options.clock || (() => new Date())
  const usersByDevice = new Map<string, MockUser>()
  const tokens = new Map<string, MockUser>()
  const progress = new Map<string, ProgressState>()

  function iso() { return clock().toISOString() }
  function fail(status: number, code: string, message: string): MockResponse { return { status, data: { code, message } } }

  function newUser(deviceId: string, tier: 'guest' | 'member'): MockUser {
    const memberId = makeId()
    const user: MockUser = {
      id: makeId(), tier,
      profile: { name: '默认用户', identity: '', tumors: [], onboarded: true },
      members: [{ id: memberId, name: '本人', relation: 'self', age: null }],
      reports: {}, records: {}, visits: {}, reminders: [], reminderDraft: null, reminderDeliveries: [], conversations: []
    }
    usersByDevice.set(deviceId, user)
    return user
  }

  function issueToken(user: MockUser): MockResponse {
    const token = 'mock_' + makeId().replace(/-/g, '')
    tokens.set(token, user)
    return { status: 200, data: { token, expiresAt: new Date(clock().getTime() + 30 * 86400000).toISOString(), mode: 'mock', tier: user.tier } }
  }

  function authUser(headers?: Record<string, string>): MockUser | null {
    const raw = (headers && (headers.Authorization || headers.authorization)) || ''
    const token = raw.replace(/^Bearer\s+/i, '')
    return tokens.get(token) || null
  }

  function publicReport(report: Report) { return { ...report } }

  function ensureMember(user: MockUser, memberId: string) {
    return user.members.find(member => member.id === memberId) || null
  }

  function bootstrap(user: MockUser, query: URLSearchParams): MockResponse {
    const requested = query.get('memberId') || ''
    const selected = ensureMember(user, requested) || user.members.find(member => member.relation === 'self') || user.members[0]
    const reports = [...(user.reports[selected.id] || [])].reverse()
    const records = (user.records[selected.id] || []).filter(item => !item.deletedAt)
    return {
      status: 200,
      data: {
        profile: user.profile,
        members: user.members.map(member => ({ ...member })),
        memberId: selected.id,
        documents: [],
        reports: reports.map(publicReport),
        report: reports[0] || null,
        diary: [],
        savedQuestions: [],
        records,
        conversations: [],
        favorites: [],
        vaultConsent: false,
        stats: { reports: reports.length, diary: 0, questions: 0, records: records.length },
        capabilities: { authMode: 'mock', aiMode: 'demo', demoContent: true, speech: { input: false, output: false } }
      }
    }
  }

  function materialStatus(user: MockUser, memberId: string, material: VisitMaterial) {
    if (material.kind === 'note') return 'note'
    if (material.kind === 'pathology') return material.shareCode || material.refId ? 'link' : 'missing'
    if (material.kind === 'report') {
      const report = (user.reports[memberId] || []).find(item => item.id === material.refId)
      if (!report) return 'missing'
      if (report.sourceType === 'paste') return 'available'
      if (report.sourceDeleted || (report.expiresAt && report.expiresAt <= iso())) return report.text ? 'text_only' : 'expired'
      return 'available'
    }
    return 'missing'
  }

  function presentVisit(user: MockUser, memberId: string, visit: Visit): Visit {
    return { ...visit, materials: visit.materials.map(material => ({ ...material, status: materialStatus(user, memberId, material) as any })) }
  }

  function makeVisit(memberId: string, values: Partial<Visit> = {}): Visit {
    const stamp = iso()
    return {
      id: makeId(), memberId, title: values.title || '', appointmentDate: values.appointmentDate || '',
      appointmentTime: values.appointmentTime || '', hospital: values.hospital || '', department: values.department || '',
      state: 'preparing', questions: values.questions || [], materials: values.materials || [], notes: values.notes || '',
      nextVisitDate: values.nextVisitDate || '', completedAt: null, nextVisitId: null, createdAt: stamp, updatedAt: stamp
    }
  }

  function normalizeQuestion(question: Partial<VisitQuestion> & { text: string }): VisitQuestion {
    return {
      id: question.id || makeId(), text: String(question.text || '').trim(), asked: question.asked === true,
      answer: String(question.answer || '').trim(), key: question.key === true,
      source: question.source || 'manual', carriedFrom: question.carriedFrom || null, createdAt: question.createdAt || iso()
    }
  }

  function normalizeMaterial(material: VisitMaterial): VisitMaterial {
    return { ...material, id: material.id || makeId(), title: String(material.title || '').trim(), addedAt: material.addedAt || iso(), carriedFrom: material.carriedFrom || null }
  }

  function listVisits(user: MockUser, memberId: string): MockResponse {
    if (!ensureMember(user, memberId)) return fail(404, 'MEMBER_NOT_FOUND', '家庭成员不存在')
    const visits = (user.visits[memberId] || []).map(visit => presentVisit(user, memberId, visit))
    visits.sort((a, b) => {
      if ((a.state === 'preparing') !== (b.state === 'preparing')) return a.state === 'preparing' ? -1 : 1
      if (a.appointmentDate !== b.appointmentDate) return a.appointmentDate < b.appointmentDate ? 1 : -1
      return String(b.updatedAt).localeCompare(String(a.updatedAt))
    })
    const all = user.visits[memberId] || []
    const current = all.find(visit => visit.state === 'preparing') || null
    return { status: 200, data: { memberId, current: current ? presentVisit(user, memberId, current) : null, visits } }
  }

  function patchVisit(user: MockUser, memberId: string, id: string, body: any): MockResponse {
    const visit = (user.visits[memberId] || []).find(item => item.id === id)
    if (!visit) return fail(404, 'NOT_FOUND', '记录不存在或已删除')
    for (const field of ['title', 'appointmentDate', 'appointmentTime', 'hospital', 'department', 'notes', 'nextVisitDate'] as const) {
      if (body[field] !== undefined) {
        if ((field === 'appointmentDate' || field === 'nextVisitDate') && !validateAppointmentDate(body[field])) return fail(400, 'VALIDATION_ERROR', '日期无效')
        ;(visit as any)[field] = body[field]
      }
    }
    if (body.questions !== undefined) {
      const questions: VisitQuestion[] = body.questions.map(normalizeQuestion)
      if (questions.some(q => !q.text)) return fail(400, 'VISIT_QUESTION_EMPTY', '问题内容不能为空')
      if (questions.filter(q => q.key).length > 3) return fail(400, 'VISIT_KEY_LIMIT', '最多标记 3 个最想问的问题')
      visit.questions = questions
    }
    if (body.materials !== undefined) {
      const materials: VisitMaterial[] = body.materials.map(normalizeMaterial)
      if (materials.some(m => !m.title)) return fail(400, 'VISIT_MATERIAL_TITLE_REQUIRED', '资料需要标题')
      visit.materials = materials
    }
    visit.updatedAt = iso()
    return { status: 200, data: presentVisit(user, memberId, visit) }
  }

  function completeVisit(user: MockUser, memberId: string, id: string, body: any): MockResponse {
    const list = user.visits[memberId] || []
    const visit = list.find(item => item.id === id)
    if (!visit) return fail(404, 'NOT_FOUND', '记录不存在或已删除')
    if (visit.state === 'completed' && visit.nextVisitId) {
      const next = list.find(item => item.id === visit.nextVisitId)
      if (next) return { status: 200, data: { visit: presentVisit(user, memberId, visit), nextVisit: presentVisit(user, memberId, next), created: false } }
    }
    if (body.nextVisitDate !== undefined && !validateAppointmentDate(body.nextVisitDate)) return fail(400, 'VALIDATION_ERROR', '日期无效')
    visit.questions = visit.questions.map(question => {
      const patch = (body.answers || []).find((item: any) => item.id === question.id)
      if (!patch) return question
      return { ...question, asked: patch.asked === undefined ? question.asked : patch.asked === true, answer: patch.answer === undefined ? question.answer : String(patch.answer).trim() }
    })
    if (body.notes !== undefined) visit.notes = body.notes
    visit.state = 'completed'
    visit.completedAt = iso()
    visit.nextVisitDate = body.nextVisitDate !== undefined ? body.nextVisitDate : visit.nextVisitDate
    visit.updatedAt = iso()
    const carriedQuestions = visit.questions.filter(isQuestionCarryOver).map(question => normalizeQuestion({
      text: question.text, source: 'carry', key: question.key, carriedFrom: visit.id, asked: false, answer: '', createdAt: question.createdAt
    }))
    let nextVisit = list.find(item => item.state === 'preparing' && item.id !== id)
    if (!nextVisit) {
      nextVisit = makeVisit(memberId, { appointmentDate: body.nextVisitDate !== undefined ? body.nextVisitDate : '' })
      list.push(nextVisit)
    }
    const existingTexts = new Set(nextVisit.questions.map(q => q.text))
    for (const q of carriedQuestions) if (!existingTexts.has(q.text)) nextVisit.questions.push(q)
    const existingKeys = new Set(nextVisit.materials.map(m => m.kind + '|' + (m.refId || m.id)))
    for (const material of visit.materials) {
      const key = material.kind + '|' + (material.refId || material.id)
      if (existingKeys.has(key)) continue
      existingKeys.add(key)
      nextVisit.materials.push(normalizeMaterial({ ...material, id: makeId(), carriedFrom: visit.id }))
    }
    visit.nextVisitId = nextVisit.id
    user.visits[memberId] = list
    return { status: 200, data: { visit: presentVisit(user, memberId, visit), nextVisit: presentVisit(user, memberId, nextVisit), created: true } }
  }

  function reminderDraftView(draft: MockReminderDraft): any {
    const checked = readyReminderMock(draft.fields, clock().getTime())
    const blocked = draft.status === 'confirmed' || draft.status === 'unsupported'
    const candidate = checked.ready && !blocked
      ? { ...checked.rule, nextAt: checked.nextAt, nextLabel: beijingLabel(checked.nextAt as string), scheduleLabel: describeReminderRule(checked.rule) }
      : null
    return {
      id: draft.id,
      status: blocked ? draft.status : checked.ready ? 'ready' : 'clarify',
      revision: draft.revision,
      messages: draft.messages.map(message => ({ ...message })),
      candidate
    }
  }

  function planReminderTurn(draft: MockReminderDraft, text: string) {
    const nowMs = clock().getTime()
    draft.fields = planReminderMock(draft.fields, text, nowMs)
    const checked = readyReminderMock(draft.fields, nowMs)
    draft.status = checked.ready ? 'ready' : 'clarify'
    draft.revision += 1
    const reply = checked.ready
      ? '提醒信息已整理好，请核对下面的时间和事项，点击“创建提醒”后才会生效。'
      : '还需要确认：' + checked.missing.join('、') + '。'
    draft.messages.push({ role: 'user', text, at: iso() })
    draft.messages.push({ role: 'assistant', text: reply, at: iso() })
  }

  function cloneConversation(conversation: MockConversation) {
    return { ...conversation, messages: conversation.messages.map(message => ({ ...message })) }
  }

  function conversationMeta(conversation: MockConversation) {
    const lastUser = [...conversation.messages].reverse().find(message => message.role === 'user')
    return {
      id: conversation.id, memberId: conversation.memberId, title: conversation.title, titleSource: conversation.titleSource,
      titleRevision: conversation.titleRevision, context: conversation.context, createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt, archivedAt: conversation.archivedAt || null,
      preview: lastUser ? String(lastUser.text || '').slice(0, 100) : '', titlePending: false
    }
  }

  function encodeCursor(item: MockConversation): string {
    return btoa(JSON.stringify({ id: item.id, updatedAt: item.updatedAt })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
  }

  function decodeCursor(cursor: string): { id: string; updatedAt: string } | null {
    try {
      const parsed = JSON.parse(atob(cursor.replace(/-/g, '+').replace(/_/g, '/')))
      return parsed && typeof parsed.id === 'string' && typeof parsed.updatedAt === 'string' ? parsed : null
    } catch { return null }
  }

  function listConversations(user: MockUser, query: URLSearchParams): MockResponse {
    const memberId = query.get('memberId') || ''
    if (!ensureMember(user, memberId)) return fail(404, 'MEMBER_NOT_FOUND', '家庭成员不存在')
    const limit = Math.min(50, Math.max(1, Number(query.get('limit') || 30)))
    const archived = query.get('archived') === 'true'
    const search = (query.get('search') || '').trim().toLowerCase()
    const cursor = query.get('cursor') || ''
    let items = user.conversations.filter(item => item.memberId === memberId && !!item.archivedAt === archived)
    if (search) {
      items = items.filter(item => {
        const lastUser = [...item.messages].reverse().find(message => message.role === 'user')
        return (String(item.title || '') + ' ' + String(lastUser?.text || '')).toLowerCase().includes(search)
      })
    }
    items = items.slice().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || b.id.localeCompare(a.id))
    if (cursor) {
      const boundary = decodeCursor(cursor)
      if (!boundary) return fail(400, 'INVALID_CURSOR', '对话列表游标无效，请刷新')
      items = items.filter(item => item.updatedAt < boundary.updatedAt || (item.updatedAt === boundary.updatedAt && item.id < boundary.id))
    }
    const page = items.slice(0, limit)
    const last = page.at(-1)
    return { status: 200, data: { items: page.map(conversationMeta), nextCursor: items.length > limit && last ? encodeCursor(last) : null } }
  }

  function checkChatTurn(user: MockUser, payload: any): { status: number; code: string; message: string } | null {
    const memberId = String(payload.memberId || '')
    const context = payload.context || { type: 'general' }
    if (!ensureMember(user, memberId)) return { status: 404, code: 'MEMBER_NOT_FOUND', message: '家庭成员不存在' }
    if (!String(payload.question || '').trim()) return { status: 400, code: 'VALIDATION_ERROR', message: '问题不能为空' }
    if (!payload.conversationId) return null
    const conversation = user.conversations.find(item => item.id === payload.conversationId && item.memberId === memberId)
    if (!conversation) return { status: 404, code: 'NOT_FOUND', message: '对话不存在或已删除' }
    if (conversation.archivedAt) return { status: 409, code: 'CONVERSATION_ARCHIVED', message: '请先恢复已归档对话' }
    if (JSON.stringify(conversation.context) !== JSON.stringify(context)) return { status: 409, code: 'CONTEXT_CHANGED', message: '参考内容已变化，请先更新当前对话的上下文' }
    if (payload.contextRevision !== undefined && Number(payload.contextRevision) !== (conversation.contextRevision || 0)) return { status: 409, code: 'CONVERSATION_CHANGED', message: '会话已更新，请刷新后重试' }
    return null
  }

  function recordChatTurn(user: MockUser, payload: any): { reply?: any; error?: { status: number; code: string; message: string } } {
    const error = checkChatTurn(user, payload)
    if (error) return { error }
    const memberId = String(payload.memberId || '')
    const question = String(payload.question || '').trim()
    const context = payload.context || { type: 'general' }
    let conversation: MockConversation | undefined
    if (payload.conversationId) conversation = user.conversations.find(item => item.id === payload.conversationId && item.memberId === memberId)
    const replyBody = buildDemoReply(question, context)
    const stamp = iso()
    if (!conversation) {
      conversation = {
        id: makeId(), memberId, title: question.slice(0, 20), titleSource: 'auto', titleRevision: 1,
        context, contextRevision: 0, messages: [], createdAt: stamp, updatedAt: stamp, archivedAt: null
      }
      user.conversations.unshift(conversation)
    } else if (!conversation.title || conversation.title === '新对话') {
      conversation.title = question.slice(0, 20)
      conversation.titleSource = 'auto'
      conversation.titleRevision = (conversation.titleRevision || 0) + 1
    }
    conversation.messages.push({ role: 'user', text: question })
    conversation.messages.push({ role: 'assistant', text: replyBody.text })
    conversation.updatedAt = stamp
    return { reply: { ...replyBody, conversationId: conversation.id } }
  }

  // 到期提醒：与后端调度一致，到点的提醒生成投递记录并推进下次提醒时间。
  function deliverDueReminders(user: MockUser, nowMs: number) {
    for (const reminder of user.reminders) {
      if (reminder.status !== 'active' || !reminder.nextAt || Date.parse(reminder.nextAt) > nowMs) continue
      const dueAt = reminder.nextAt
      const deliveryId = reminder.id + '-' + dueAt
      if (!user.reminderDeliveries.some(item => item.id === deliveryId)) {
        user.reminderDeliveries.unshift({
          id: deliveryId, reminderId: reminder.id, title: reminder.title, dueAt, dueLabel: beijingLabel(dueAt),
          kind: reminder.rule?.kind || '', details: reminder.rule?.details || '', location: reminder.rule?.location || '',
          readAt: null, createdAt: iso()
        })
      }
      reminder.nextAt = nextReminderOccurrence(reminder.rule, nowMs)
      reminder.deliveredCount = (reminder.deliveredCount || 0) + 1
      if (!reminder.nextAt) reminder.status = 'completed'
    }
  }

  function handleChatProgress(user: MockUser, progressId: string, memberId: string): MockResponse {
    const state = progress.get(progressId)
    if (!state) return { status: 404, data: { code: 'NOT_FOUND', message: '进度不存在' } }
    return { status: 200, data: { state: state.state, revision: state.revision, events: state.events } }
  }

  async function request(req: { method?: string; url: string; data?: any; headers?: Record<string, string> }): Promise<MockResponse> {
    const method = (req.method || 'GET').toUpperCase()
    const rawUrl = req.url || ''
    const url = new URL(rawUrl, 'https://xiaonuo.cloud')
    const path = url.pathname.replace(/^\/xiaonuo/, '')
    const body = req.data || {}
    const user = authUser(req.headers)
    const needAuth = () => user ? null : fail(401, 'UNAUTHORIZED', '登录已过期，请重新登录')

    if (method === 'POST' && path === '/v1/auth/login') {
      const deviceId = String(body.deviceId || '')
      if (!deviceId) return fail(400, 'VALIDATION_ERROR', '缺少设备标识')
      if (body.mode === 'guest') {
        const existing = usersByDevice.get(deviceId) || newUser(deviceId, 'guest')
        return issueToken(existing)
      }
      const existing = usersByDevice.get(deviceId) || newUser(deviceId, 'member')
      return issueToken(existing)
    }
    const denied = needAuth()
    if (denied) return denied
    const current = user as MockUser

    if (method === 'POST' && path === '/v1/auth/logout') return { status: 204, data: null }
    if (method === 'GET' && path === '/v1/bootstrap') {
      const result = bootstrap(current, url.searchParams)
      if (!url.searchParams.get('memberId')) {
        // 无 memberId 时回到本人成员
      }
      return result
    }
    if (method === 'GET' && path === '/v1/visits') return listVisits(current, url.searchParams.get('memberId') || '')
    if (method === 'POST' && path === '/v1/visits') {
      const memberId = String(body.memberId || '')
      if (!ensureMember(current, memberId)) return fail(404, 'MEMBER_NOT_FOUND', '家庭成员不存在')
      if (body.appointmentDate !== undefined && !validateAppointmentDate(body.appointmentDate)) return fail(400, 'VALIDATION_ERROR', '日期无效')
      current.visits[memberId] = current.visits[memberId] || []
      const existing = current.visits[memberId].find(visit => visit.state === 'preparing')
      if (existing) return { status: 200, data: presentVisit(current, memberId, existing) }
      const visit = makeVisit(memberId, { title: body.title, appointmentDate: body.appointmentDate, appointmentTime: body.appointmentTime, hospital: body.hospital, department: body.department })
      current.visits[memberId].push(visit)
      return { status: 201, data: presentVisit(current, memberId, visit) }
    }
    let match = /^\/v1\/visits\/([a-f0-9-]{36})$/.exec(path)
    if (match) {
      const memberId = url.searchParams.get('memberId') || String(body.memberId || '')
      const list = current.visits[memberId] || []
      const visit = list.find(item => item.id === match![1])
      if (method === 'GET') return visit ? { status: 200, data: presentVisit(current, memberId, visit) } : fail(404, 'NOT_FOUND', '记录不存在或已删除')
      if (method === 'PATCH') return patchVisit(current, memberId, match[1], body)
      if (method === 'DELETE') {
        if (!visit) return fail(404, 'NOT_FOUND', '记录不存在或已删除')
        current.visits[memberId] = list.filter(item => item.id !== match![1])
        return { status: 204, data: null }
      }
    }
    match = /^\/v1\/visits\/([a-f0-9-]{36})\/complete$/.exec(path)
    if (match && method === 'POST') return completeVisit(current, String(body.memberId || ''), match[1], body)

    if (method === 'GET' && path === '/v1/members') return { status: 200, data: current.members }
    if (method === 'POST' && path === '/v1/members') {
      const name = String(body.name || '').trim()
      if (!name) return fail(400, 'VALIDATION_ERROR', '请填写成员称呼')
      const member = { id: makeId(), name, relation: String(body.relation || '家属'), age: body.age ?? null }
      current.members.push(member)
      return { status: 200, data: member }
    }

    if (method === 'GET' && path === '/v1/reports') {
      const memberId = url.searchParams.get('memberId') || ''
      return { status: 200, data: [...(current.reports[memberId] || [])].reverse().map(publicReport) }
    }
    if (method === 'POST' && path === '/v1/reports') {
      const memberId = String(body.memberId || '')
      if (!ensureMember(current, memberId)) return fail(404, 'MEMBER_NOT_FOUND', '家庭成员不存在')
      const text = String(body.text || '').trim()
      if (!text) return fail(400, 'TEXT_REQUIRED', '请粘贴报告文字或选择报告文件')
      const stamp = iso()
      const terms = DEMO_TERMS.filter(term => text.includes(term))
      const report: Report = {
        id: makeId(), title: String(body.title || '').trim() || '报告解读', text, date: stamp.slice(0, 10), createdAt: stamp,
        sourceType: body.sourceType || 'paste', sourceDeleted: body.sourceType !== 'paste', expiresAt: null, file: null,
        terms: terms.map(name => ({ name })), recommendedTerms: terms.slice(0, 3).map(name => ({ name }))
      }
      current.reports[memberId] = current.reports[memberId] || []
      current.reports[memberId].push(report)
      return { status: 201, data: publicReport(report) }
    }
    match = /^\/v1\/reports\/([a-f0-9-]{36})$/.exec(path)
    if (match && method === 'GET') {
      for (const memberId of Object.keys(current.reports)) {
        const report = current.reports[memberId].find(item => item.id === match![1])
        if (report) return { status: 200, data: publicReport(report) }
      }
      return fail(404, 'NOT_FOUND', '记录不存在或已删除')
    }
    match = /^\/v1\/reports\/progress\/([a-f0-9-]{36})$/.exec(path)
    if (match && method === 'GET') return { status: 200, data: { state: 'succeeded', revision: 3 } }
    match = /^\/v1\/reports\/([a-f0-9-]{36})\/opened-terms$/.exec(path)
    if (match && method === 'POST') return { status: 204, data: null }

    if (method === 'POST' && path === '/v1/pathology/shares') {
      const link = String(body.link || '')
      if (!link.trim()) return fail(400, 'PATHOLOGY_SHARE_LINK_REQUIRED', '请粘贴智诺分享链接或分享码')
      return {
        status: 200,
        data: {
          source: 'zhinuo', sourceName: '智诺（希诺 MSAC）', shareCode: 'demo' + '0'.repeat(28), fetchedAt: iso(),
          caseCount: 1, slideCount: 2, evidenceImagesAvailable: false,
          cases: [{ caseCode: 'DEMO-2026-001', organ: '胃', conclusion: '（演示）黏膜慢性炎伴轻度不典型增生', findings: [], evidence: [], slides: [] }],
          markdown: DEMO_PATHOLOGY_MARKDOWN
        }
      }
    }

    if (method === 'GET' && /^\/v1\/chat\/progress\/[a-f0-9-]{36}$/.test(path)) {
      return handleChatProgress(current, path.split('/').pop() || '', url.searchParams.get('memberId') || '')
    }
    if (method === 'POST' && path === '/v1/chat') {
      const turn = recordChatTurn(current, body)
      if (turn.error) return fail(turn.error.status, turn.error.code, turn.error.message)
      const progressId = String(body.progressId || '')
      if (progressId) progress.set(progressId, { state: 'running', revision: 1, events: [{ stage: 'analyzing_sources', status: 'running', message: '小诺在看查到的资料，想怎么回答你…' }] })
      return { status: 200, data: { reply: turn.reply, conversationId: turn.reply.conversationId } }
    }

    if (method === 'GET' && path === '/v1/conversations') return listConversations(current, url.searchParams)
    if (method === 'POST' && path === '/v1/conversations') {
      const memberId = String(body.memberId || '')
      if (!ensureMember(current, memberId)) return fail(404, 'MEMBER_NOT_FOUND', '家庭成员不存在')
      const stamp = iso()
      const conversation: MockConversation = {
        id: makeId(), memberId, title: '新对话', titleSource: 'default', titleRevision: 0,
        context: { type: 'general' }, contextRevision: 0, messages: [], createdAt: stamp, updatedAt: stamp, archivedAt: null
      }
      current.conversations.unshift(conversation)
      return { status: 201, data: cloneConversation(conversation) }
    }
    if (method === 'POST' && path === '/v1/conversations/clear') {
      if (body.confirmation !== '清空历史对话') return fail(400, 'VALIDATION_ERROR', '请输入完整确认文字')
      const deletedCount = current.conversations.length
      current.conversations = []
      return { status: 200, data: { deletedCount } }
    }
    match = /^\/v1\/conversations\/([a-f0-9-]{36})(?:\/(context|resume|archive))?$/.exec(path)
    if (match) {
      const conversation = current.conversations.find(item => item.id === match![1])
      if (!conversation) return fail(404, 'NOT_FOUND', '对话不存在或已删除')
      const action = match[2]
      if (!action) {
        if (method === 'GET') return { status: 200, data: cloneConversation(conversation) }
        if (method === 'PATCH') {
          const title = String(body.title || '').trim()
          if (!title) return fail(400, 'VALIDATION_ERROR', '请填写对话名称')
          conversation.title = title.slice(0, 40)
          conversation.titleSource = 'manual'
          conversation.titleRevision = (conversation.titleRevision || 0) + 1
          conversation.updatedAt = iso()
          return { status: 200, data: { id: conversation.id, title: conversation.title, titleSource: conversation.titleSource, titleRevision: conversation.titleRevision, titlePending: false, updatedAt: conversation.updatedAt } }
        }
        if (method === 'DELETE') {
          current.conversations = current.conversations.filter(item => item.id !== conversation.id)
          return { status: 204, data: null }
        }
      }
      if (action === 'context' && method === 'POST') {
        if (conversation.archivedAt) return fail(409, 'CONVERSATION_ARCHIVED', '请先恢复已归档对话')
        if (body.contextRevision !== undefined && Number(body.contextRevision) !== (conversation.contextRevision || 0)) {
          return fail(409, 'CONVERSATION_CHANGED', '会话已更新，请刷新后重试')
        }
        const context = body.context || { type: 'general' }
        let report: Report | undefined
        if (context.type === 'report') {
          report = (current.reports[conversation.memberId] || []).find(item => item.id === context.reportId)
          if (!report) return fail(404, 'NOT_FOUND', '记录不存在或已删除')
        }
        if (JSON.stringify(conversation.context) === JSON.stringify(context)) return { status: 200, data: cloneConversation(conversation) }
        conversation.context = context
        conversation.contextRevision = (conversation.contextRevision || 0) + 1
        if (report && !conversation.messages.some(message => message.type === 'report_attachment' && message.reportId === report!.id)) {
          conversation.messages.push({ role: 'assistant', type: 'report_attachment', reportId: report.id, reportTitle: report.title, text: '已关联报告：' + report.title })
        }
        conversation.updatedAt = iso()
        return { status: 200, data: cloneConversation(conversation) }
      }
      if (action === 'resume' && method === 'POST') {
        if (conversation.archivedAt) return fail(409, 'CONVERSATION_ARCHIVED', '请先恢复已归档对话')
        return { status: 200, data: cloneConversation(conversation) }
      }
      if (action === 'archive' && method === 'POST') {
        conversation.archivedAt = body.archived ? (conversation.archivedAt || iso()) : null
        conversation.contextRevision = (conversation.contextRevision || 0) + 1
        return { status: 200, data: cloneConversation(conversation) }
      }
    }

    if (method === 'GET' && path === '/v1/account/export') {
      return { status: 200, data: { exportedAt: iso(), profile: current.profile, reports: [], visits: current.visits } }
    }
    if (method === 'DELETE' && path === '/v1/account') {
      if (body.confirmation !== '注销小诺账户') return fail(400, 'VALIDATION_ERROR', '请输入完整确认文字')
      // 与真实后端一致：注销后令牌立即失效、设备与账号解绑，再用同一设备登录是新账号。
      for (const [token, owner] of [...tokens.entries()]) if (owner === current) tokens.delete(token)
      for (const [deviceId, owner] of [...usersByDevice.entries()]) if (owner === current) usersByDevice.delete(deviceId)
      return { status: 204, data: null }
    }
    if (method === 'POST' && path === '/v1/feedback') return { status: 200, data: { ok: true } }

    if (method === 'GET' && path === '/v1/reminders') {
      const draft = current.reminderDraft && current.reminderDraft.status !== 'confirmed' && current.reminderDraft.messages.length
        ? reminderDraftView(current.reminderDraft) : null
      return { status: 200, data: { items: current.reminders.map(item => ({ ...item })), draft } }
    }
    if (method === 'POST' && path === '/v1/reminders/drafts') {
      const requestId = String(body.requestId || '')
      if (!requestId) return fail(400, 'VALIDATION_ERROR', '缺少请求标识')
      if (current.reminderDraft && current.reminderDraft.id === requestId) return { status: 201, data: reminderDraftView(current.reminderDraft) }
      current.reminderDraft = { id: requestId, status: 'clarify', revision: 0, messages: [], fields: emptyReminderFields(), requests: [] }
      return { status: 201, data: reminderDraftView(current.reminderDraft) }
    }
    match = /^\/v1\/reminders\/drafts\/([^/]+)\/messages$/.exec(path)
    if (match && method === 'POST') {
      const draft = current.reminderDraft
      if (!draft || draft.id !== match[1]) return fail(404, 'NOT_FOUND', '提醒草稿不存在，请重新开始')
      if (draft.status === 'confirmed') return fail(409, 'REMINDER_ALREADY_CREATED', '这份提醒已创建，请新建另一份提醒')
      const requestId = String(body.requestId || '')
      const text = String(body.text || '').trim()
      if (!requestId) return fail(400, 'VALIDATION_ERROR', '缺少请求标识')
      if (!text) return fail(400, 'VALIDATION_ERROR', '请告诉我提醒事项')
      const duplicate = draft.requests.find(turn => turn.id === requestId)
      if (duplicate) {
        if (duplicate.text !== text) return fail(409, 'REMINDER_REQUEST_CHANGED', '本次内容已修改，请重新发送')
        return { status: 200, data: reminderDraftView(draft) }
      }
      planReminderTurn(draft, text)
      draft.requests.push({ id: requestId, text })
      return { status: 200, data: reminderDraftView(draft) }
    }
    match = /^\/v1\/reminders\/drafts\/([^/]+)\/confirm$/.exec(path)
    if (match && method === 'POST') {
      const draft = current.reminderDraft
      if (!draft || draft.id !== match[1]) return fail(404, 'NOT_FOUND', '提醒草稿不存在，请重新开始')
      if (draft.status === 'confirmed' && draft.reminderId) {
        const existing = current.reminders.find(item => item.id === draft.reminderId)
        if (existing) return { status: 201, data: { ...existing } }
      }
      if (draft.revision !== Number(body.revision)) return fail(409, 'REMINDER_DRAFT_CHANGED', '提醒内容已更新，请重新核对')
      const checked = readyReminderMock(draft.fields, clock().getTime())
      if (!checked.ready) return fail(400, 'REMINDER_INCOMPLETE', '还需要确认：' + checked.missing.join('、'))
      const task: Reminder = {
        id: makeId(), title: checked.rule.title || '', scheduleLabel: describeReminderRule(checked.rule), rule: checked.rule,
        nextAt: checked.nextAt, status: 'active', deliveredCount: 0, createdAt: iso()
      }
      current.reminders.unshift(task)
      draft.status = 'confirmed'
      draft.reminderId = task.id
      draft.revision += 1
      draft.messages.push({ role: 'assistant', text: '已生成提醒任务：' + task.title + '。' + task.scheduleLabel + '。', at: iso() })
      return { status: 201, data: { ...task } }
    }
    match = /^\/v1\/reminders\/([a-f0-9-]{36})\/cancel$/.exec(path)
    if (match && method === 'POST') {
      const task = current.reminders.find(item => item.id === match![1])
      if (!task) return fail(404, 'NOT_FOUND', '提醒任务不存在')
      if (task.status === 'active') { task.status = 'cancelled'; task.nextAt = null }
      return { status: 200, data: { ...task } }
    }
    if (method === 'POST' && path === '/v1/reminders/inbox/sync') {
      const conversation = current.conversations.find(item => item.id === body.conversationId)
      if (!conversation) return fail(404, 'NOT_FOUND', '对话不存在或已删除')
      if (conversation.archivedAt) return fail(409, 'CONVERSATION_ARCHIVED', '请先恢复已归档对话')
      deliverDueReminders(current, clock().getTime())
      const unread = current.reminderDeliveries.filter(item => !item.readAt)
      if (!unread.length) return { status: 200, data: { conversation: null, deliveryIds: [] } }
      let added = false
      for (const item of unread) {
        if (!conversation.messages.some(message => message.type === 'reminder' && message.deliveryId === item.id)) {
          conversation.messages.push({
            role: 'assistant', type: 'reminder', deliveryId: item.id, reminderId: item.reminderId,
            title: item.title, dueAt: item.dueAt, dueLabel: item.dueLabel, location: item.location, details: item.details, kind: item.kind,
            text: '定时提醒：' + item.title, context: { type: 'general' }
          })
          added = true
        }
        item.conversationId = conversation.id
      }
      if (added) conversation.updatedAt = iso()
      return { status: 200, data: { conversation: cloneConversation(conversation), deliveryIds: unread.map(item => item.id) } }
    }
    if (method === 'POST' && path === '/v1/reminders/inbox/read') {
      const ids: string[] = Array.isArray(body.ids) ? body.ids.map(String) : []
      for (const item of current.reminderDeliveries) {
        if (ids.includes(item.id) && item.conversationId && !item.readAt) item.readAt = iso()
      }
      return { status: 204, data: null }
    }

    return fail(404, 'NOT_FOUND', '接口不存在')
  }

  function buildDemoReply(question: string, context: any): any {
    const q = question.trim()
    const contextNote = context && context.type === 'pathology'
      ? '这份智诺结果仅作整理展示（本回答为演示文本）。'
      : context && context.type === 'report'
        ? '就你上传的这份报告（演示）：'
        : ''
    const text = contextNote + '针对「' + (q.length > 40 ? q.slice(0, 40) + '…' : q) + '」，复诊时可以先把自己的疑问按条写下来，见面时逐条问医生；\n\n' +
      '1. 带上最近一次的报告和这次要对比的旧报告；\n2. 把最想确认的三个问题排在前面；\n3. 医生答复时逐条记下，不确定的地方当场复述确认。\n\n' +
      '以上为预览演示内容，不构成诊断、治疗或用药建议；报告结论请以医生解读为准。'
    return { text, citations: [] }
  }

  // 流式对话：按 NDJSON 逐块回调（先 progress 再 text 再 done）。
  // 预校验与落盘分开：生成中取消（abort）不会留下半截回答或整条已取消的提问。
  function openChat(payload: any, headers: Record<string, string> | undefined, handlers: MockChunkHandlers) {
    const user = authUser(headers)
    let aborted = false
    const timers: any[] = []
    const progressId = String(payload.progressId || '')
    const replyBody = buildDemoReply(String(payload.question || ''), payload.context)
    const events: any[] = [{ stage: 'analyzing_sources', status: 'running', message: '小诺在看查到的资料，想怎么回答你…' }]
    if (progressId) progress.set(progressId, { state: 'running', revision: 1, events: [...events] })
    // 与真实后端一致：NDJSON 把非 ASCII 转义成 \uXXXX，跨字节块的 UTF-8 字符边界不会切坏。
    const asciiJson = (event: any) => JSON.stringify(event).replace(/[\u0080-\uffff]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'))
    const emit = (event: any) => { if (!aborted) handlers.onChunk(asciiJson(event) + '\n') }
    const push = (fn: () => void, delay: number) => { const timer = setTimeout(fn, delay); timers.push(timer) }
    push(() => {
      if (!user) { emit({ type: 'error', code: 'UNAUTHORIZED', message: '登录已过期，请重新登录' }); handlers.onEnd(); return }
      const invalid = checkChatTurn(user, payload)
      if (invalid) { emit({ type: 'error', code: invalid.code, message: invalid.message }); handlers.onEnd(); return }
      emit({ type: 'progress', progress: { events } })
      const text = String(replyBody.text)
      let index = 0
      const step = () => {
        if (aborted) return
        if (index >= text.length) {
          const turn = recordChatTurn(user, payload)
          if (turn.error || !turn.reply) {
            emit({ type: 'error', code: turn.error?.code || 'INTERNAL_ERROR', message: turn.error?.message || '服务暂不可用，请稍后重试' })
            handlers.onEnd()
            return
          }
          if (progressId) progress.set(progressId, { state: 'done', revision: 4, events })
          emit({ type: 'done', reply: turn.reply })
          handlers.onEnd()
          return
        }
        emit({ type: 'text', delta: text.slice(index, index + 12) })
        index += 12
        push(step, 28)
      }
      push(step, 140)
    }, 60)
    return { abort() { aborted = true; for (const timer of timers) clearTimeout(timer) } }
  }

  return { request, openChat, tokens, usersByDevice, DEMO_PATHOLOGY_MARKDOWN, DEMO_TERMS }
}

export type MockBackend = ReturnType<typeof createMockBackend>
