// 从二维码内容里提取可复制的网址链接（纯本地处理，不上传、不落库）。
// 从 xiaonuo-demo/utils/qr-links.js 逐条移植：不依赖全局 URL，JSCore 与网页/Node 行为一致。
export const MAX_LINKS = 5
export const MAX_RAW_CHARS = 300
const TRAILING_PUNCTUATION = /[.,;:!?'"、，。；：！？」』）)》】]+$/
const SEPARATOR = /[\s<>"'`　-〿＀-￯]/
const CANDIDATE = /https?:\/\/[^\s<>"'`　-〿＀-￯]+/gi
const INVISIBLE = /[\u200B-\u200D\uFEFF]/g

function pickText(value: any, fallback: string): string {
  if (value === null || value === undefined) return fallback
  const text = String(value)
  return text !== '' ? text : fallback
}

function encodeNonAscii(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const code = text.codePointAt(i) ?? 0
    const ch = String.fromCodePoint(code)
    out += code <= 0x7f ? ch : encodeURIComponent(ch)
    i += code > 0xffff ? 2 : 1
  }
  return out
}

export function normalizeLink(value: any): string {
  if (typeof value !== 'string') return ''
  const candidate = value.replace(INVISIBLE, '').trim().replace(TRAILING_PUNCTUATION, '')
  if (candidate === '') return ''
  const match = /^(https?):\/\/([^/?#]*)(.*)$/i.exec(candidate)
  if (match === null) return ''
  const scheme = match[1].toLowerCase()
  const authority = match[2]
  const tail = match[3]
  if (authority === '') return ''
  const at = authority.lastIndexOf('@')
  const userinfo = at >= 0 ? authority.slice(0, at + 1) : ''
  const hostport = at >= 0 ? authority.slice(at + 1) : authority
  const parts = /^(\[[^\]]+\]|[^:]+)(?::(\d*))?$/.exec(hostport)
  if (parts === null) return ''
  const host = parts[1].toLowerCase()
  if (!/^(?:\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)$/.test(host)) return ''
  let port = pickText(parts[2], '')
  if ((scheme === 'http' && port === '80') || (scheme === 'https' && port === '443')) port = ''
  const encodedTail = encodeNonAscii(tail)
  let path = '/'
  if (encodedTail !== '') path = encodedTail.charAt(0) === '/' ? encodedTail : '/' + encodedTail
  return scheme + '://' + userinfo + host + (port !== '' ? ':' + port : '') + path
}

export function extractLinks(raw: any): string[] {
  const text = typeof raw === 'string' ? raw.replace(INVISIBLE, '').trim() : ''
  if (text === '') return []
  const links: string[] = []
  const push = (value: string) => {
    const url = normalizeLink(value)
    if (url !== '' && !links.includes(url) && links.length < MAX_LINKS) links.push(url)
  }
  if (!SEPARATOR.test(text)) push(text)
  const matches = text.match(CANDIDATE)
  if (matches !== null) {
    for (let i = 0; i < matches.length; i++) push(matches[i])
  }
  return links
}

export function plainText(raw: any): string {
  const text = typeof raw === 'string' ? raw.trim() : ''
  const chars: string[] = []
  let i = 0
  while (i < text.length) {
    const code = text.codePointAt(i) ?? 0
    chars.push(String.fromCodePoint(code))
    i += code > 0xffff ? 2 : 1
  }
  const end = chars.length > MAX_RAW_CHARS ? MAX_RAW_CHARS : chars.length
  let out = ''
  for (let j = 0; j < end; j++) out += chars[j]
  return out + (chars.length > MAX_RAW_CHARS ? '…' : '')
}

// 识别智诺（希诺 MSAC）只读分享链接并取出分享码（与后端 services/pathology-share.js 同口径）。
const SHARE_HOSTS = ['43.143.93.92', 'xnpath.com', 'www.xnpath.com']
const SHARE_CODE = /^[a-f0-9]{16,64}$/i

export function shareCodeOf(value: any): string {
  const text = typeof value === 'string' ? value.replace(INVISIBLE, '').trim() : ''
  if (text === '') return ''
  if (SHARE_CODE.test(text)) return text.toLowerCase()
  if (!/^https?:\/\//i.test(text)) return ''
  const hostMatch = /^https?:\/\/(?:[^@/?#]+@)?([^/?#]+)/i.exec(text)
  let host = ''
  if (hostMatch !== null) host = hostMatch[1]
  host = host.toLowerCase().replace(/:\d+$/, '')
  if (!SHARE_HOSTS.includes(host)) return ''
  const match = /[?&#]code=([^&#\s]+)/i.exec(text)
  const code = match !== null ? match[1] : ''
  return SHARE_CODE.test(code) ? code.toLowerCase() : ''
}
