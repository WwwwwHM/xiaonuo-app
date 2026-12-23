import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractLinks, plainText, shareCodeOf, MAX_LINKS } from '../core/logic/qr-links'

test('整段内容本身就是一个网址时直接返回规范化结果', () => {
  assert.deepEqual(extractLinks('https://example.com/a/b?x=1#top'), ['https://example.com/a/b?x=1#top'])
  assert.deepEqual(extractLinks('  http://example.com  '), ['http://example.com/'])
})

test('二维码文案里夹带网址也能提取，句末标点不进入链接', () => {
  assert.deepEqual(extractLinks('详情见 https://example.com/report。'), ['https://example.com/report'])
  assert.deepEqual(extractLinks('两处：https://a.com/x，以及https://b.com/y！'), ['https://a.com/x', 'https://b.com/y'])
})

test('重复链接只保留一份，且数量封顶', () => {
  assert.deepEqual(extractLinks('https://a.com/x https://a.com/x'), ['https://a.com/x'])
  const many = Array.from({ length: MAX_LINKS + 4 }, (_, i) => 'https://site' + i + '.com/p').join(' ')
  assert.equal(extractLinks(many).length, MAX_LINKS)
})

test('非 http/https 一律不认', () => {
  for (const value of ['javascript:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'file:///etc/passwd', 'weixin://wxpay/bizpayurl?pr=abc', 'WIFI:S:mywifi;T:WPA;P:12345678;;', 'BEGIN:VCARD\nVERSION:3.0\nN:Zhang\nEND:VCARD', '6901234567892', '', '   ', 'not a url at all'])
    assert.deepEqual(extractLinks(value), [], value)
})

test('非字符串与畸形输入不抛错', () => {
  for (const value of [null, undefined, 42, {}, [], true]) assert.deepEqual(extractLinks(value), [])
  assert.deepEqual(extractLinks('https://'), [])
  assert.deepEqual(extractLinks('http://'), [])
})

test('链接内含中文与查询参数时保持可用', () => {
  assert.deepEqual(extractLinks('https://example.com/报告?id=12&from=qr'), ['https://example.com/%E6%8A%A5%E5%91%8A?id=12&from=qr'])
})

test('二维码文本里夹带零宽字符时仍能识别链接', () => {
  const link = 'http://43.143.93.92/#/share/slice?code=' + 'a'.repeat(32)
  assert.deepEqual(extractLinks('\uFEFF' + link + '\u200B'), [link])
})

test('plainText 按码点截断并加省略号，不切断代理对', () => {
  assert.equal(plainText('abc'), 'abc')
  assert.equal(plainText('   '), '')
  const long = '😀'.repeat(400), out = plainText(long)
  assert.equal([...out].length, 301)
  assert.ok(out.endsWith('…'))
  for (const value of [null, undefined, 7]) assert.equal(plainText(value), '')
})

test('智诺分享链接与分享码识别口径与后端一致', () => {
  const link = 'http://43.143.93.92/#/share/slice?code=' + 'a'.repeat(32)
  assert.equal(shareCodeOf(link), 'a'.repeat(32))
  assert.equal(shareCodeOf('A'.repeat(32)), 'a'.repeat(32))
  assert.equal(shareCodeOf('https://xnpath.com/share?code=' + 'b'.repeat(20)), 'b'.repeat(20))
  assert.equal(shareCodeOf('https://evil.com/share?code=' + 'b'.repeat(20)), '')
  assert.equal(shareCodeOf('https://example.com/'), '')
  assert.equal(shareCodeOf(null), '')
})
