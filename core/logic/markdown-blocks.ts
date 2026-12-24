// 轻量 Markdown 块解析（标题/引用/列表/图片/加粗），供病理结果等长文逐块渲染。
// 与 xiaonuo-demo/utils/markdown-blocks.js 同口径；纯函数、无平台依赖。
export type InlineSegment = {
  id: number
  text: string
  strong: boolean
}

export type MarkdownHeadingBlock = { id: number; type: 'heading'; level: number; segments: InlineSegment[] }
export type MarkdownQuoteBlock = { id: number; type: 'quote'; segments: InlineSegment[] }
export type MarkdownBulletBlock = { id: number; type: 'bullet'; segments: InlineSegment[] }
export type MarkdownImageBlock = { id: number; type: 'image'; url: string; alt: string }
export type MarkdownParagraphBlock = { id: number; type: 'paragraph'; segments: InlineSegment[] }

export type MarkdownBlock =
  | MarkdownHeadingBlock
  | MarkdownQuoteBlock
  | MarkdownBulletBlock
  | MarkdownImageBlock
  | MarkdownParagraphBlock

const MAX_BLOCKS = 400
const MAX_BLOCK_CHARS = 4000
const IMAGE = /^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)\s*$/
const HEADING = /^(#{1,3})\s+(.+)$/
const QUOTE = /^>\s?(.*)$/
const BULLET = /^[-*]\s+(.+)$/
const STRONG = /\*\*([^*]+)\*\*/g

export function inline(value: string): InlineSegment[] {
  const text = String(value ?? '')
  const segments: InlineSegment[] = []
  let last = 0
  STRONG.lastIndex = 0
  while (true) {
    const match = STRONG.exec(text)
    if (match === null) break
    if (match.index > last) segments.push({ id: segments.length, text: text.slice(last, match.index), strong: false })
    segments.push({ id: segments.length, text: match[1], strong: true })
    last = match.index + match[0].length
  }
  if (last < text.length) segments.push({ id: segments.length, text: text.slice(last), strong: false })
  if (segments.length === 0) segments.push({ id: 0, text, strong: false })
  return segments.map((segment, index) => ({ id: index, text: segment.text, strong: segment.strong }))
}

export function markdownBlocks(source: any): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = []
  const lines = String(source ?? '').split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim().slice(0, MAX_BLOCK_CHARS)
    if (line === '' || blocks.length >= MAX_BLOCKS) continue
    const image = IMAGE.exec(line)
    if (image !== null) {
      blocks.push({ id: blocks.length, type: 'image', url: image[2], alt: image[1] })
      continue
    }
    const heading = HEADING.exec(line)
    if (heading !== null) {
      blocks.push({ id: blocks.length, type: 'heading', level: heading[1].length, segments: inline(heading[2]) })
      continue
    }
    const quote = QUOTE.exec(line)
    if (quote !== null) {
      if (quote[1] !== '') blocks.push({ id: blocks.length, type: 'quote', segments: inline(quote[1]) })
      continue
    }
    const bullet = BULLET.exec(line)
    if (bullet !== null) {
      blocks.push({ id: blocks.length, type: 'bullet', segments: inline(bullet[1]) })
      continue
    }
    blocks.push({ id: blocks.length, type: 'paragraph', segments: inline(line) })
  }
  return blocks
}
