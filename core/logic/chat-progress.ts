// 生成进度文案（对齐 xiaonuo-demo/utils/chat-progress.js）：把服务端 progress 事件翻译成用户能看懂的步骤文案。
export interface ProgressEvent {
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

export interface ProgressView {
  progressText: string
  progressStage: string
  progressKey: string
  progressTitle: string
  progressUrl: string
  progressSteps: ProgressEvent[]
  progressSources: any[]
  progressHint?: string
}

export function visibleEvents(events: ProgressEvent[] = []): ProgressEvent[] {
  const report = events.some(event => ['report_received', 'terms_extracting', 'ocr_done'].includes(event.stage || ''))
  let page: number | undefined, pages: number | undefined
  return events.map(event => {
    if (event.page) page = event.page
    if (event.pages) pages = event.pages
    if (['model_request', 'model_connected', 'model_receiving', 'selecting_sources'].includes(event.stage || '')) {
      return { ...event, stage: report ? 'terms_extracting' : 'analyzing_sources', status: 'running', message: report ? '小诺在细读报告，整理里面的术语…' : '小诺在看查到的资料，想怎么回答你…' }
    }
    if (['ocr_starting', 'ocr_pages', 'ocr_rendering', 'ocr_engine_loading', 'ocr_engine_ready', 'ocr_page_start', 'pdf_text'].includes(event.stage || '')) {
      const suffix = page ? '（第' + page + (pages ? '/' + pages : '') + '页）' : pages ? '（共' + pages + '页）' : ''
      return { ...event, stage: 'ocr_reading', page, status: 'running', message: '正在识别报告文字' + suffix + '…' }
    }
    const messages: Record<string, string> = {
      report_received: (event.message || '').includes('文件') ? '报告已上传' : '报告文字已提交',
      file_validating: '正在准备识别报告…',
      file_validated: '正在准备识别报告…',
      ocr_done: '报告文字识别完成',
      terms_validating: '小诺在核对报告里的术语…',
      recommending_terms: '小诺在挑最值得先了解的术语…',
      page_read: (event.message || '').includes('部分') ? '已读取部分网页资料' : '已读取网页资料',
      organizing: (event.message || '').replace(/^正在生成回答/, '小诺正在生成回答'),
      answer_validating: '小诺在核对回答里引用的出处…',
      answer_validated: event.sourceCount ? '已核对' + event.sourceCount + '个引用来源' : '回答整理完成'
    }
    if (messages[event.stage || '']) {
      const base = { ...event, message: messages[event.stage || ''] }
      return ['file_validating', 'file_validated'].includes(event.stage || '') ? { ...base, stage: 'preparing_report', status: 'running' } : base
    }
    return event
  })
}

export function completedSteps(events: ProgressEvent[]): ProgressEvent[] {
  const visible = visibleEvents(events)
  const ocrFinished = visible.some(event => event.stage === 'ocr_done' && event.status === 'done')
  return visible
    .filter(event => event.status === 'done' && !['completed', 'failed'].includes(event.stage || '') && !(ocrFinished && event.stage === 'ocr_page_done'))
    .slice(-8)
    .reverse()
}

export function progressView(progress: any): ProgressView {
  const events: ProgressEvent[] = (progress && progress.events) || []
  const visible = visibleEvents(events)
  const current = visible[visible.length - 1]
  const sources: any[] = []
  const urls = new Set<string>()
  for (const event of events) {
    for (const source of event.sources || []) {
      if (source && source.url && !urls.has(source.url)) {
        urls.add(source.url)
        sources.push(source)
      }
    }
  }
  return {
    progressText: (current && current.message) || '小诺在想这个问题…',
    progressStage: (current && current.stage) || '',
    progressKey: [current && current.stage, current && current.page, current && current.url].join(':'),
    progressTitle: (current && current.title) || '',
    progressUrl: (current && current.url) || '',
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
