// 轻量 Markdown 块解析（标题/引用/列表/图片/加粗），供病理结果等长文逐块渲染。
// 与 xiaonuo-demo/utils/markdown-blocks.js 同口径；纯函数、无平台依赖。
export interface InlineSegment {
  id: number
  text: string
  strong: boolean
}

export type MarkdownBlock =
  | { id: number; type: 'heading'; level: number; segments: InlineSegment[] }
  | { id: number; type: 'quote'; segments: InlineSegment[] }
  | { id: number; type: 'bullet'; segments: InlineSegment[] }
  | { id: number; type: 'image'; url: string; alt: string }
  | { id: number; type: 'paragraph'; segments: InlineSegment[] }

const MAX_BLOCKS = 400
const MAX_BLOCK_CHARS = 4000
const IMAGE = /^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)\s*$/
const HEADING = /^(#{1,3})\s+(.+)$/
const QUOTE = /^>\s?(.*)$/
const BULLET = /^[-*]\s+(.+)$/
const STRONG = /\*\*([^*]+)\*\*/g

export function inline(value: string): InlineSegment[] {
  const text = String(value || '')
  const segments: InlineSegment[] = []
  let last = 0, match: RegExpExecArray | null
  STRONG.lastIndex = 0
  while ((match = STRONG.exec(text))) {
    if (match.index > last) segments.push({ id: segments.length, text: text.slice(last, match.index), strong: false })
    segments.push({ id: segments.length, text: match[1], strong: true })
    last = match.index + match[0].length
  }
  if (last < text.length) segments.push({ id: segments.length, text: text.slice(last), strong: false })
  if (!segments.length) segments.push({ id: 0, text, strong: false })
  return segments.map((segment, index) => ({ ...segment, id: index }))
}

export function markdownBlocks(source: unknown): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = []
  for (const raw of String(source || '').split(/\r?\n/)) {
    const line = raw.trim().slice(0, MAX_BLOCK_CHARS)
    if (!line || blocks.length >= MAX_BLOCKS) continue
    let match: RegExpExecArray | null
    if ((match = IMAGE.exec(line))) {
      blocks.push({ id: blocks.length, type: 'image', url: match[2], alt: match[1] })
    } else if ((match = HEADING.exec(line))) {
      blocks.push({ id: blocks.length, type: 'heading', level: match[1].length, segments: inline(match[2]) })
    } else if ((match = QUOTE.exec(line))) {
      if (match[1]) blocks.push({ id: blocks.length, type: 'quote', segments: inline(match[1]) })
    } else if ((match = BULLET.exec(line))) {
      blocks.push({ id: blocks.length, type: 'bullet', segments: inline(match[1]) })
    } else {
      blocks.push({ id: blocks.length, type: 'paragraph', segments: inline(line) })
    }
  }
  return blocks
}
