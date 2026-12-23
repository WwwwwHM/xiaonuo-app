// 端无关的数据模型（与小程序同名接口字段保持一致，避免双端口径漂移）。
export type ChatContext =
  | { type: 'general' }
  | { type: 'report'; reportId: string }
  | { type: 'document'; documentId: string }
  | { type: 'term'; termName: string }
  | { type: 'article'; articleId: string }
  | { type: 'assessment'; assessmentId: string }
  | { type: 'pathology'; shareCode: string }

export interface Member {
  id: string
  name: string
  relation: string
  age?: number | null
}

export interface UserProfile {
  name: string
  identity: string
  tumors: { name: string; source: string }[]
  onboarded: boolean
}

export interface ReportFileInfo {
  sizeBytes?: number
  mime?: string
  ext?: string
}

export interface Report {
  id: string
  title: string
  text: string
  date?: string
  createdAt?: string
  sourceType?: string
  sourceDeleted?: boolean
  expiresAt?: string | null
  file?: ReportFileInfo | null
  terms?: { name?: string }[]
  recommendedTerms?: { name: string; done?: boolean }[]
  analysis?: string
}

export interface VaultRecord {
  id: string
  title?: string
  text?: string
  date?: string
  createdAt?: string
  deletedAt?: string | null
}

export interface Bootstrap {
  profile: UserProfile
  members: Member[]
  memberId: string
  reports: Report[]
  report?: Report | null
  documents: any[]
  records: VaultRecord[]
  stats?: { reports: number; diary: number; questions: number; records: number }
  capabilities?: Record<string, any>
}

export interface VisitList {
  memberId: string
  current: import('./visit-sheet').Visit | null
  visits: import('./visit-sheet').Visit[]
}

export interface CompleteVisitResult {
  visit: import('./visit-sheet').Visit
  nextVisit: import('./visit-sheet').Visit
  created: boolean
}
