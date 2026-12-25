import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markdownBlocks, inline } from '../core/logic/markdown-blocks'
import { mapSpeechError } from '../core/logic/speech-errors'
import { createNdjsonReader, MAX_STREAM_CHARS } from '../core/logic/stream-events'
import { hasPrivacyConsent, resolveBootRoute, PRIVACY_VERSION, isGuestTier, classifyLoginRequired } from '../core/logic/session-flow'

test('markdown 块解析：标题、引用、列表、图片与段落', () => {
  const blocks = markdownBlocks([
    '> 本结果由第三方提供，仅作整理展示',
    '# 病理分析结果',
    '**病理号** 123 · **部位** 胃',
    '- **切缘** 阴性：未见癌',
    '## 切片预览',
    '![切片 S1](https://example.com/s1.jpg)',
    '普通段落 **重点** 结尾'
  ].join('\n'))
  assert.deepEqual(blocks.map(b => b.type), ['quote', 'heading', 'paragraph', 'bullet', 'heading', 'image', 'paragraph'])
  assert.equal(blocks[1].type === 'heading' && blocks[1].level, 1)
  const paragraph = blocks[2]
  assert.ok(paragraph.type === 'paragraph' && paragraph.segments.some(s => s.strong && s.text === '病理号'))
  const image = blocks[5]
  assert.ok(image.type === 'image' && image.url === 'https://example.com/s1.jpg' && image.alt === '切片 S1')
  assert.deepEqual(markdownBlocks(''), [])
  // 非 http(s) 图片不当作图片块，按普通段落展示
  const blocked = markdownBlocks('![x](javascript:alert(1))')
  assert.equal(blocked[0].type, 'paragraph')
  assert.deepEqual(inline('无加粗'), [{ id: 0, text: '无加粗', strong: false }])
})

test('NDJSON 读取器：跨块拼接、多行、空行与超限', () => {
  const events: any[] = []
  const consume = createNdjsonReader(event => events.push(event))
  consume('{"type":"progress","progress":{"progressText":"阅读报告"}}\n{"type":"te')
  consume('xt","delta":"你好"}\n\n')
  const bytes = new TextEncoder().encode('{"type":"done","reply":{"text":"好"}}\n')
  consume(bytes)
  assert.deepEqual(events.map(e => e.type), ['progress', 'text', 'done'])
  assert.equal(events[1].delta, '你好')
  assert.throws(() => {
    const big = createNdjsonReader(() => {})
    big('x'.repeat(MAX_STREAM_CHARS + 1))
  }, /服务响应过大/)
})

test('语音错误文案不泄露插件/厂商/模型，且静默码正确', () => {
  const forbidden = /插件|同声传译|厂商|模型|微信|Wechat|vendor/i
  const asrCodes = [-30001, -30002, -30003, -30004, -30005, -30006, -30007, -30008, -30009, -30010, -30012, -30013, -40001]
  for (const code of asrCodes) {
    const mapped = mapSpeechError(code, 'asr')
    assert.ok(!forbidden.test(mapped.text), code + ' -> ' + mapped.text)
    assert.ok(mapped.text.length > 0 || mapped.silent)
  }
  assert.equal(mapSpeechError(-30011, 'asr').silent, true)
  assert.equal(mapSpeechError(-40001, 'asr').report, true)
  assert.equal(mapSpeechError(-99999, 'asr').text, '语音暂不可用，请稍后再试')
  assert.equal(mapSpeechError('AUTH_DENIED').text, '没有录音权限，仍可打字提问')
})

test('启动路由：隐私同意门先于登录与首页', () => {
  assert.equal(resolveBootRoute({}), 'privacy')
  assert.equal(resolveBootRoute({ privacyVersion: 'old', token: 't' }), 'privacy')
  assert.equal(hasPrivacyConsent({ privacyVersion: PRIVACY_VERSION }), true)
  assert.equal(resolveBootRoute({ privacyVersion: PRIVACY_VERSION }), 'login')
  assert.equal(resolveBootRoute({ privacyVersion: PRIVACY_VERSION, token: 't' }), 'visits')
  assert.equal(isGuestTier('guest'), true)
  assert.equal(isGuestTier('member'), false)
})

test('登录引导分类：区分微信未登录（功能未开放）与游客额度用尽', () => {
  assert.equal(classifyLoginRequired('请先完成微信登录后使用'), 'wechat')
  assert.equal(classifyLoginRequired('免费体验额度已用完，登录后可继续使用'), 'quota')
  assert.equal(classifyLoginRequired(''), 'quota')
})
