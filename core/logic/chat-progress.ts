// 生成进度文案（对齐 xiaonuo-demo/utils/chat-progress.js）：把服务端 progress 事件翻译成用户能看懂的步骤文案。
export type ProgressEvent = {
  stage?: string
  status?: string
  message?: string
  page?: number
  pages?: number
  sources?: any[]
  url?: string
  title?: string
  sourceCount?: number
}

export type ProgressView = {
  progressText: string
  progressStage: string
  progressKey: string
  progressTitle: string
  progressUrl: string
  progressSteps: ProgressEvent[]
  progressSources: any[]
  progressHint?: string
}

function pickText(value: any, fallback: string): string {
  if (value === null || value === undefined) return fallback
  const text = String(value)
  return text !== '' ? text : fallback
}

export function visibleEvents(events: ProgressEvent[] = []): ProgressEvent[] {
  const report = events.some(event => ['report_received', 'terms_extracting', 'ocr_done'].includes(event.stage ?? ''))
  let page: number | undefined = undefined
  let pages: number | undefined = undefined
  return events.map(event => {
    if (event.page !== undefined && event.page !== null) page = event.page
    if (event.pages !== undefined && event.pages !== null) pages = event.pages
    const stage = pickText(event.stage, '')
    if (['model_request', 'model_connected', 'model_receiving', 'selecting_sources'].includes(stage)) {
      const next: ProgressEvent = { ...event, stage: report ? 'terms_extracting' : 'analyzing_sources', status: 'running', message: report ? '小诺在细读报告，整理里面的术语…' : '小诺在看查到的资料，想怎么回答你…' }
      return next
    }
    if (['ocr_starting', 'ocr_pages', 'ocr_rendering', 'ocr_engine_loading', 'ocr_engine_ready', 'ocr_page_start', 'pdf_text'].includes(stage)) {
      let suffix = ''
      if (page !== undefined) {
        suffix = '（第' + page + (pages !== undefined ? '/' + pages : '') + '页）'
      } else if (pages !== undefined) {
        suffix = '（共' + pages + '页）'
      }
      const next: ProgressEvent = { ...event, stage: 'ocr_reading', page, status: 'running', message: '正在识别报告文字' + suffix + '…' }
      return next
    }
    const messages: Record<string, string> = {
      report_received: (event.message ?? '').includes('文件') ? '报告已上传' : '报告文字已提交',
      file_validating: '正在准备识别报告…',
      file_validated: '正在准备识别报告…',
      ocr_done: '报告文字识别完成',
      terms_validating: '小诺在核对报告里的术语…',
      recommending_terms: '小诺在挑最值得先了解的术语…',
      page_read: (event.message ?? '').includes('部分') ? '已读取部分网页资料' : '已读取网页资料',
      organizing: (event.message ?? '').replace(/^正在生成回答/, '小诺正在生成回答'),
      answer_validating: '小诺在核对回答里引用的出处…',
      answer_validated: event.sourceCount !== undefined && event.sourceCount > 0 ? '已核对' + event.sourceCount + '个引用来源' : '回答整理完成'
    }
    const mapped = pickText(messages[stage], '')
    if (mapped !== '') {
      const base: ProgressEvent = { ...event, message: mapped }
      if (['file_validating', 'file_validated'].includes(stage)) {
        const next: ProgressEvent = { ...base, stage: 'preparing_report', status: 'running' }
        return next
      }
      return base
    }
    return event
  })
}

export function completedSteps(events: ProgressEvent[]): ProgressEvent[] {
  const visible = visibleEvents(events)
  const ocrFinished = visible.some(event => event.stage === 'ocr_done' && event.status === 'done')
  return visible
    .filter(event => event.status === 'done' && !['completed', 'failed'].includes(event.stage ?? '') && !(ocrFinished && event.stage === 'ocr_page_done'))
    .slice(-8)
    .reverse()
}

export function progressView(progress: any): ProgressView {
  const events: ProgressEvent[] = progress !== null && progress !== undefined && Array.isArray(progress.events) ? progress.events : []
  const visible = visibleEvents(events)
  const current: ProgressEvent | null = visible.length > 0 ? visible[visible.length - 1] : null
  const sources: any[] = []
  const urls = new Set<string>()
  for (let i = 0; i < events.length; i++) {
    const event = events[i]
    const list: any[] = Array.isArray(event.sources) ? event.sources : []
    for (let j = 0; j < list.length; j++) {
      const source: any = list[j]
      if (source !== null && source !== undefined && typeof source.url === 'string' && source.url !== '' && !urls.has(source.url)) {
        urls.add(source.url)
        sources.push(source)
      }
    }
  }
  const progressText = current !== null ? pickText(current.message, '小诺在想这个问题…') : '小诺在想这个问题…'
  const progressStage = current !== null ? pickText(current.stage, '') : ''
  const progressKey = [current !== null ? current.stage : '', current !== null ? current.page : '', current !== null ? current.url : ''].join(':')
  const progressTitle = current !== null ? pickText(current.title, '') : ''
  const progressUrl = current !== null ? pickText(current.url, '') : ''
  return {
    progressText,
    progressStage,
    progressKey,
    progressTitle,
    progressUrl,
    progressSteps: completedSteps(events),
    progressSources: sources.slice(0, 16)
  }
}

export function progressHint(seconds: number, stage: string): string {
  if (seconds < 8) return ''
  if (stage === 'analyzing_sources') return '资料有点多，小诺还在整理，答案马上就好。'
  if (stage === 'terms_extracting') return '术语还在逐条提取，结果出来会马上显示。'
  if (stage === 'ocr_reading') return '报告文字还在识别，完成后会自动更新。'
  return ''
}
