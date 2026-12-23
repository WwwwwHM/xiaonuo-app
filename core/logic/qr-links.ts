// 从二维码内容里提取可复制的网址链接（纯本地处理，不上传、不落库）。
// 从 xiaonuo-demo/utils/qr-links.js 逐条移植：不依赖全局 URL，JSCore 与网页/Node 行为一致。
export const MAX_LINKS = 5
export const MAX_RAW_CHARS = 300
const TRAILING_PUNCTUATION = /[.,;:!?'"、，。；：！？」』）)》】]+$/
const SEPARATOR = /[\s<>"'`　-〿＀-￯]/
const CANDIDATE = /https?:\/\/[^\s<>"'`　-〿＀-￯]+/gi
const INVISIBLE = /[\u200B-\u200D\uFEFF]/g

function encodeNonAscii(text: string): string {
  let out = ''
  for (const char of text) out += char.codePointAt(0)! <= 0x7f ? char : encodeURIComponent(char)
  return out
}

export function normalizeLink(value: unknown): string {
  if (typeof value !== 'string') return ''
  const candidate = value.replace(INVISIBLE, '').trim().replace(TRAILING_PUNCTUATION, '')
  if (!candidate) return ''
  const match = /^(https?):\/\/([^/?#]*)(.*)$/i.exec(candidate)
  if (!match) return ''
  const scheme = match[1].toLowerCase(), authority = match[2], tail = match[3]
  if (!authority) return ''
  const at = authority.lastIndexOf('@')
  const userinfo = at >= 0 ? authority.slice(0, at + 1) : ''
  const hostport = at >= 0 ? authority.slice(at + 1) : authority
  const parts = /^(\[[^\]]+\]|[^:]+)(?::(\d*))?$/.exec(hostport)
  if (!parts) return ''
  const host = parts[1].toLowerCase()
  if (!/^(?:\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)$/.test(host)) return ''
  let port = parts[2] || ''
  if ((scheme === 'http' && port === '80') || (scheme === 'https' && port === '443')) port = ''
  const encodedTail = encodeNonAscii(tail)
  const path = !encodedTail ? '/' : encodedTail[0] === '/' ? encodedTail : '/' + encodedTail
  return scheme + '://' + userinfo + host + (port ? ':' + port : '') + path
}

export function extractLinks(raw: unknown): string[] {
  const text = typeof raw === 'string' ? raw.replace(INVISIBLE, '').trim() : ''
  if (!text) return []
  const links: string[] = []
  const push = (value: string) => {
    const url = normalizeLink(value)
    if (url && !links.includes(url) && links.length < MAX_LINKS) links.push(url)
  }
  if (!SEPARATOR.test(text)) push(text)
  for (const match of text.match(CANDIDATE) || []) push(match)
  return links
}

export function plainText(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : ''
  const chars = [...text]
  return chars.slice(0, MAX_RAW_CHARS).join('') + (chars.length > MAX_RAW_CHARS ? '…' : '')
}

// 识别智诺（希诺 MSAC）只读分享链接并取出分享码（与后端 services/pathology-share.js 同口径）。
const SHARE_HOSTS = ['43.143.93.92', 'xnpath.com', 'www.xnpath.com']
const SHARE_CODE = /^[a-f0-9]{16,64}$/i

export function shareCodeOf(value: unknown): string {
  const text = typeof value === 'string' ? value.replace(INVISIBLE, '').trim() : ''
  if (!text) return ''
  if (SHARE_CODE.test(text)) return text.toLowerCase()
  if (!/^https?:\/\//i.test(text)) return ''
  const host = ((/^https?:\/\/(?:[^@/?#]+@)?([^/?#]+)/i.exec(text) || [])[1] || '').toLowerCase().replace(/:\d+$/, '')
  if (!SHARE_HOSTS.includes(host)) return ''
  const match = /[?&#]code=([^&#\s]+)/i.exec(text)
  const code = match ? match[1] : ''
  return SHARE_CODE.test(code) ? code.toLowerCase() : ''
}
