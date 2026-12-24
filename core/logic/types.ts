// 端无关的数据模型（与小程序同名接口字段保持一致，避免双端口径漂移）。
import type { Visit } from './visit-sheet'

export type GeneralContext = { type: 'general' }
export type ReportContext = { type: 'report'; reportId: string }
export type DocumentContext = { type: 'document'; documentId: string }
export type TermContext = { type: 'term'; termName: string }
export type ArticleContext = { type: 'article'; articleId: string }
export type AssessmentContext = { type: 'assessment'; assessmentId: string }
export type PathologyContext = { type: 'pathology'; shareCode: string }

export type ChatContext =
  | GeneralContext
  | ReportContext
  | DocumentContext
  | TermContext
  | ArticleContext
  | AssessmentContext
  | PathologyContext

export type Member = {
  id: string
  name: string
  relation: string
  age?: number | null
}

export type TumorInfo = {
  name: string
  source: string
}

export type UserProfile = {
  name: string
  identity: string
  tumors: TumorInfo[]
  onboarded: boolean
}

export type ReportFileInfo = {
  sizeBytes?: number
  mime?: string
  ext?: string
}

export type ReportTerm = {
  name?: string
}

export type ReportRecommendedTerm = {
  name: string
  done?: boolean
}

export type Report = {
  id: string
  title: string
  text: string
  date?: string
  createdAt?: string
  sourceType?: string
  sourceDeleted?: boolean
  expiresAt?: string | null
  file?: ReportFileInfo | null
  terms?: ReportTerm[]
  recommendedTerms?: ReportRecommendedTerm[]
  analysis?: string
}

export type VaultRecord = {
  id: string
  title?: string
  text?: string
  date?: string
  createdAt?: string
  deletedAt?: string | null
}

export type BootstrapStats = {
  reports: number
  diary: number
  questions: number
  records: number
}

export type Bootstrap = {
  profile: UserProfile
  members: Member[]
  memberId: string
  reports: Report[]
  report?: Report | null
  documents: any[]
  records: VaultRecord[]
  stats?: BootstrapStats
  capabilities?: Record<string, any>
}

export type VisitList = {
  memberId: string
  current: Visit | null
  visits: Visit[]
}

export type CompleteVisitResult = {
  visit: Visit
  nextVisit: Visit
  created: boolean
}
