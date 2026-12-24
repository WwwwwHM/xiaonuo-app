#!/usr/bin/env node
// uni-app x 蒸汽模式静态门禁：
// 1) pages.json / manifest.json / App.uvue / main.uts 完整性；
// 2) .uvue 模板只允许 uni-app x 内置标签，文字必须在 <text> 内，单根节点，v-for 必带 key；
// 3) 页面/核心逻辑禁止浏览器全局（window/document/localStorage/fetch/XMLHttpRequest/new URL）与 HTML5+（plus.）；
// 4) 样式只允许 uvue CSS 子集（无 z-index/background-image/pointer-events/!important/复杂关系选择器/属性选择器/伪元素）。
// 用法：node tools/validate-uvue.mjs  （退出码 0 = 全部通过）

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const errors = []
const warnings = []
const stats = { pages: 0, templates: 0, scripts: 0, styles: 0 }

const rel = file => path.relative(ROOT, file).replace(/\\/g, '/')
const fail = (file, line, message) => errors.push(`${rel(file)}${line ? ':' + line : ''}  ${message}`)
const warn = (file, line, message) => warnings.push(`${rel(file)}${line ? ':' + line : ''}  ${message}`)
const lineOf = (text, index) => text.slice(0, index).split('\n').length

function readJson(relPath) {
  const file = path.join(ROOT, relPath)
  if (!fs.existsSync(file)) { fail(file, 0, '文件不存在'); return null }
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (error) { fail(file, 0, 'JSON 解析失败：' + error.message); return null }
}

// ---------- 1. 工程清单 ----------
const pagesJson = readJson('pages.json')
const manifest = readJson('manifest.json')
const appUvue = path.join(ROOT, 'App.uvue')
const mainUts = path.join(ROOT, 'main.uts')
if (!fs.existsSync(appUvue)) fail(appUvue, 0, '缺少 App.uvue')
if (!fs.existsSync(mainUts)) fail(mainUts, 0, '缺少 main.uts')

if (manifest) {
  const android = manifest['app-android'] || {}
  if (!android.package) fail(path.join(ROOT, 'manifest.json'), 0, 'app-android.package 为空')
  if (!manifest.appid) warn(path.join(ROOT, 'manifest.json'), 0, 'appid 为空：真机构建前需在 HBuilderX 重新获取 DCloud AppID')
  if (!manifest['uniStatistics'] || manifest['uniStatistics'].enable !== false) fail(path.join(ROOT, 'manifest.json'), 0, 'uniStatistics.enable 必须为 false（同意前不初始化统计 SDK）')
  if (Number(android.minSdkVersion || 0) < 28) fail(path.join(ROOT, 'manifest.json'), 0, 'minSdkVersion 低于 28')
  const perms = Array.isArray(android.permissions) ? android.permissions : []
  for (const required of ['android.permission.INTERNET']) if (!perms.includes(required)) fail(path.join(ROOT, 'manifest.json'), 0, '缺少权限 ' + required)
}

let pagePaths = []
if (pagesJson) {
  if (!Array.isArray(pagesJson.pages) || pagesJson.pages.length === 0) fail(path.join(ROOT, 'pages.json'), 0, 'pages 为空')
  pagePaths = (pagesJson.pages || []).map(page => page.path)
  const seen = new Set()
  for (const p of pagePaths) {
    if (seen.has(p)) fail(path.join(ROOT, 'pages.json'), 0, '重复页面 ' + p)
    seen.add(p)
    const file = path.join(ROOT, p + '.uvue')
    if (!fs.existsSync(file)) fail(file, 0, 'pages.json 声明的页面文件不存在')
    if (pagePaths.indexOf(p) === 0 && p !== 'pages/launch/launch') warn(path.join(ROOT, 'pages.json'), 0, '首页不是隐私启动页 pages/launch/launch')
  }
  const tab = pagesJson.tabBar && pagesJson.tabBar.list
  if (tab) for (const item of tab) {
    if (!pagePaths.includes(item.pagePath)) fail(path.join(ROOT, 'pages.json'), 0, 'tabBar 指向未声明页面 ' + item.pagePath)
    if (item.iconPath) fail(path.join(ROOT, 'pages.json'), 0, 'tabBar 图标文件缺失检查：' + item.iconPath)
  }
}

// ---------- 2. 模板校验 ----------
const UNI_TAGS = new Set(['view', 'text', 'image', 'input', 'textarea', 'scroll-view', 'list-view', 'list-item', 'navigator', 'button', 'switch', 'slider', 'canvas', 'web-view'])
const HTML_TAGS = new Set(['div', 'span', 'p', 'a', 'ul', 'ol', 'li', 'img', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'table', 'tr', 'td', 'th', 'section', 'header', 'footer', 'main', 'nav', 'form', 'label', 'select', 'option', 'video', 'audio', 'iframe'])
const VOID_TAGS = new Set(['input', 'image', 'img', 'br', 'hr'])

function validateTemplate(file, template, offsetLine) {
  stats.templates++
  // 去掉注释，把 {{ ... }} 占位，避免其中的 > < 干扰标签扫描
  let source = template.replace(/<!--[\s\S]*?-->/g, match => match.replace(/[^\n]/g, ' '))
  source = source.replace(/\{\{[\s\S]*?\}\}/g, match => '⟦' + ' '.repeat(Math.max(0, match.length - 2)) + '⟧')

  const tagRe = /<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g
  const stack = []
  let rootCount = 0
  let lastIndex = 0
  const textNodes = []
  let match
  while ((match = tagRe.exec(source))) {
    const between = source.slice(lastIndex, match.index)
    if (between.trim()) textNodes.push({ text: between, index: lastIndex })
    lastIndex = tagRe.lastIndex
    const closing = match[1] === '/'
    const tag = match[2]
    const attrs = match[3] || ''
    const line = offsetLine + lineOf(source, match.index) - 1

    if (HTML_TAGS.has(tag)) { fail(file, line, `禁止 HTML 标签 <${tag}>，改用 uni-app x 内置组件（<view>/<text>/<image> 等）`); continue }
    if (!UNI_TAGS.has(tag)) { fail(file, line, `未知标签 <${tag}>：不在 uni-app x 内置组件白名单内`); continue }
    if (closing) {
      const top = stack.pop()
      if (!top) fail(file, line, `多余的闭合标签 </${tag}>`)
      else if (top.tag !== tag) fail(file, line, `标签未正确闭合：<${top.tag}>（第 ${top.line} 行）被 </${tag}> 关闭`)
      continue
    }
    if (stack.length === 0) rootCount++
    const selfClosing = /\/\s*$/.test(attrs) || VOID_TAGS.has(tag)

    if (/\bv-html\b/.test(attrs)) fail(file, line, '<' + tag + '> 禁止 v-html（uvue 不支持）')
    if (/\bv-for\s*=/.test(attrs) && !/(^|\s)(:key|key)\s*=/.test(attrs)) fail(file, line, `v-for 必须带 :key（<${tag}>）`)
    if (/@click\s*=\s*(""|'')/.test(attrs)) fail(file, line, '@click 绑定为空')
    if (/\sstyle\s*=/.test(attrs)) warn(file, line, `<${tag}> 使用内联 style，uvue 建议改为 class`)
    if (tag === 'image' && !/(^|\s):?src\s*=/.test(attrs)) warn(file, line, '<image> 缺少 src')
    if (tag === 'input' && !/\bv-model\b/.test(attrs) && !/\b:value\b/.test(attrs) && !/\bvalue\b/.test(attrs)) warn(file, line, '<input> 没有绑定值')

    if (!selfClosing) stack.push({ tag, line })
  }
  if (source.slice(lastIndex).trim()) textNodes.push({ text: source.slice(lastIndex), index: lastIndex })
  for (const top of stack) fail(file, top.line, `<${top.tag}> 未闭合`)

  // 裸文字：文本节点若含非空白内容，父标签必须是 <text>
  // 用第二个扫描重建父子栈（仅含文本检查），简化：按出现顺序重扫
  const scanRe = /<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|\{\{[^}]*\}\}|([^<]+)/g
  const raw = template.replace(/<!--[\s\S]*?-->/g, match => match.replace(/[^\n]/g, ' '))
  const parents = []
  let m
  while ((m = scanRe.exec(raw))) {
    if (m[2]) {
      const closing = m[1] === '/', tag = m[2]
      if (!UNI_TAGS.has(tag)) continue
      const selfClosing = /\/\s*$/.test(m[3] || '') || VOID_TAGS.has(tag)
      if (closing) { parents.pop() }
      else if (!selfClosing) parents.push(tag)
    } else if (m[4] !== undefined) {
      const text = m[4].replace(/\{\{[\s\S]*?\}\}/g, '⟦⟧').trim()
      if (!text) continue
      const parent = parents[parents.length - 1]
      if (parent !== 'text') {
        const line = offsetLine + lineOf(raw, m.index) - 1
        fail(file, line, `裸文字必须包在 <text> 内（当前父标签 <${parent || 'template'}>）："${text.slice(0, 24)}"`)
      }
    }
  }

  if (rootCount !== 1) fail(file, offsetLine, `<template> 必须只有一个根节点，实际 ${rootCount} 个`)
}

// ---------- 3. 脚本/样式与浏览器全局 ----------
const ALLOWED_IMPORT = /^(vue|@dcloudio\/uni-app|\.\.?\/)/
const BANNED_GLOBAL = [
  [/\bwindow\./, 'window.* 浏览器全局'],
  [/\bdocument\./, 'document.* 浏览器全局'],
  [/\blocalStorage\b/, 'localStorage 浏览器全局'],
  [/\bsessionStorage\b/, 'sessionStorage 浏览器全局'],
  [/\bnavigator\b/, 'navigator 浏览器全局'],
  [/\bnew\s+URL\s*\(/, 'new URL()（真机 JSCore 无全局 URL）'],
  [/\bfetch\s*\(/, 'fetch()（统一走 uni.request 封装）'],
  [/\bXMLHttpRequest\b/, 'XMLHttpRequest'],
  [/\bplus\./, 'HTML5+ API（uni-app x 不支持）'],
  [/\bgetApp\s*\(/, 'getApp()（uni-app x 不支持）'],
  [/\beval\s*\(/, 'eval()'],
  [/\binnerHTML\b/, 'innerHTML'],
  [/\bdelete\s+[A-Za-z_$]/, 'delete 运算符（UTS 不支持，改为复制剔除字段）']
]

function scanBanned(file, code, baseLine, isScript) {
  const cleaned = code.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '').replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, match => match.replace(/[^\n]/g, ' '))
  for (const [re, label] of BANNED_GLOBAL) {
    const flags = re.flags.includes('g') ? re.flags : re.flags + 'g'
    const rx = new RegExp(re.source, flags)
    let hit
    while ((hit = rx.exec(cleaned))) fail(file, baseLine + lineOf(cleaned, hit.index) - 1, '禁止使用 ' + label)
  }
  if (isScript) {
    const importRe = /^\s*import\s[\s\S]*?from\s*['"]([^'"]+)['"]/gm
    let im
    while ((im = importRe.exec(code))) {
      if (!ALLOWED_IMPORT.test(im[1])) fail(file, baseLine + lineOf(code, im.index) - 1, `脚本只能从 vue/@dcloudio/uni-app/相对路径导入，发现 "${im[1]}"`)
    }
    const sideEffectImportRe = /^\s*import\s+['"]([^'"]+)['"]/gm
    while ((im = sideEffectImportRe.exec(code))) {
      if (!ALLOWED_IMPORT.test(im[1])) fail(file, baseLine + lineOf(code, im.index) - 1, `脚本只能从相对路径导入副作用模块，发现 "${im[1]}"`)
    }
  }
}

const BANNED_CSS = [
  [/\bz-index\s*:/, 'z-index（uvue 不支持）'],
  [/\bbackground-image\s*:/, 'background-image（uvue 不支持）'],
  [/\bpointer-events\s*:/, 'pointer-events（uvue 不支持）'],
  [/!important/, '!important'],
  [/\bposition\s*:\s*sticky\b/, 'position: sticky（uvue 不支持）'],
  [/\btransform\s*:/, 'transform（uvue 支持有限，避免使用）'],
  [/\btransition\s*:/, 'transition（uvue 支持有限，避免使用）'],
  [/\banimation\s*:/, 'animation（uvue 支持有限，避免使用）'],
  [/\bgrid-template|\bdisplay\s*:\s*grid\b/, 'CSS Grid（uvue 仅支持 flex）'],
  [/\bfilter\s*:/, 'filter（uvue 不支持）'],
  [/\b(?:min-height|max-height|min-width|max-width)\s*:\s*[\d.]+%/, '百分比 min/max 尺寸（uvue App 仅支持 number|pixel）'],
  [/\b(?:min-height|max-height|height|min-width|max-width|width)\s*:\s*[^;{}]*[\d.]+(?:vh|vw|vmin|vmax)\b/, 'vh/vw 视口单位（uvue 不支持，页面根改用 flex: 1）']
]

function validateCss(file, css, baseLine) {
  stats.styles++
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '))
  for (const [re, label] of BANNED_CSS) {
    const rx = new RegExp(re.source, 'g')
    let hit
    while ((hit = rx.exec(cleaned))) fail(file, baseLine + lineOf(cleaned, hit.index) - 1, '样式禁止 ' + label)
  }
  // 选择器检查：花括号前的内容
  const blockRe = /([^{}]+)\{([^{}]*)\}/g
  let b
  while ((b = blockRe.exec(cleaned))) {
    const selector = b[1].trim()
    if (!selector || selector.startsWith('@')) continue
    const line = baseLine + lineOf(cleaned, b.index) - 1
    for (const part of selector.split(',')) {
      const sel = part.trim()
      if (!sel) continue
      if (/\s/.test(sel) || /[>+~]/.test(sel)) fail(file, line, `禁止后代/复杂关系选择器 "${sel}"（uvue 仅支持单个类选择器）`)
      if (/\[[^\]]*\]/.test(sel)) fail(file, line, `禁止属性选择器 "${sel}"`)
      if (/::/.test(sel)) fail(file, line, `禁止伪元素 "${sel}"`)
      if (/:(hover|active|focus|first-child|last-child|nth-child)/.test(sel)) fail(file, line, `不支持的伪类 "${sel}"`)
      if (/^page$/i.test(sel)) fail(file, line, 'uvue 不支持 page 选择器（页面背景改由 pages.json 或根类控制）')
    }
  }
}

// ---------- 4. 遍历 .uvue ----------
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

const uvueFiles = [...walk(path.join(ROOT, 'pages')), appUvue].filter(file => fs.existsSync(file) && file.endsWith('.uvue'))
for (const file of uvueFiles) {
  stats.pages++
  const code = fs.readFileSync(file, 'utf8')
  if (code.includes('rpx')) warn(file, 0, '使用了 rpx：预览壳按 px 渲染，建议统一 px 或确认真机换算')

  const templateStart = code.indexOf('<template>')
  if (templateStart < 0) {
    // App.uvue 只有脚本与全局样式，没有模板；页面页面必须含 <template>
    if (file !== appUvue) fail(file, 0, '缺少 <template>')
  } else {
    const templateEnd = code.lastIndexOf('</template>')
    if (templateEnd < 0) { fail(file, 0, '缺少 </template>'); continue }
    if (code.slice(0, templateStart).trim() !== '') warn(file, 0, '<template> 不是文件首个块（uvue 建议 <template> 在最前）')
    const template = code.slice(templateStart + '<template>'.length, templateEnd)
    validateTemplate(file, template, lineOf(code, templateStart))
    // 模板中不得引用浏览器全局对象
    if (/\bwindow\b|\bdocument\b|localStorage/.test(template)) fail(file, lineOf(code, templateStart), '模板中不得引用浏览器全局对象')
  }

  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/g
  let scriptCount = 0, sm
  while ((sm = scriptRe.exec(code))) {
    scriptCount++
    stats.scripts++
    if (file !== appUvue && !/setup/.test(sm[1]) && !/lang\s*=\s*["']ts["']/.test(sm[1])) fail(file, lineOf(code, sm.index), '<script> 需使用 <script setup lang="ts">')
    if (!/lang\s*=\s*["']ts["']/.test(sm[1])) fail(file, lineOf(code, sm.index), '<script> 缺少 lang="ts"')
    scanBanned(file, sm[2], lineOf(code, sm.index) + 1, true)
  }
  if (scriptCount === 0) warn(file, 0, '没有 <script> 块')

  const styleRe = /<style\b([^>]*)>([\s\S]*?)<\/style>/g
  let stm
  while ((stm = styleRe.exec(code))) {
    if (/\bscoped\b/.test(stm[1])) warn(file, lineOf(code, stm.index), '<style scoped>：uvue 只支持页面级样式，建议去掉 scoped')
    validateCss(file, stm[2], lineOf(code, stm.index) + 1)
  }
}

// ---------- 5. core / composables 纯逻辑层禁止浏览器全局 ----------
const logicFiles = [
  ...walk(path.join(ROOT, 'core')).filter(file => file.endsWith('.ts')),
  ...walk(path.join(ROOT, 'composables')).filter(file => file.endsWith('.ts'))
]
for (const file of logicFiles) {
  const code = fs.readFileSync(file, 'utf8')
  scanBanned(file, code, 1, false)
  // core/api 与 composables 必须只通过 uni.* 访问端能力；core/logic 与 storage 的依赖方向：logic 不 import api/uni
  if (file.includes(path.join('core', 'logic'))) {
    if (/from\s*['"][^'"]*\/api\//.test(code)) fail(file, 0, 'core/logic 不应依赖 core/api（保持纯函数可测）')
    if (/\buni\./.test(code)) fail(file, 0, 'core/logic 不应直接调用 uni.*（保持纯函数可测）')
  }
}

// 全局样式
const appCss = path.join(ROOT, 'styles', 'app.css')
if (fs.existsSync(appCss)) validateCss(appCss, fs.readFileSync(appCss, 'utf8'), 1)
else fail(appCss, 0, '缺少 styles/app.css')

// ---------- 6. 输出 ----------
for (const item of warnings) console.log('WARN  ' + item)
for (const item of errors) console.log('ERROR ' + item)
console.log(`\nvalidate-uvue: 页面 ${stats.pages} 个（模板 ${stats.templates} / 脚本 ${stats.scripts} / 样式块 ${stats.styles}）· 错误 ${errors.length} · 警告 ${warnings.length}`)
if (errors.length) {
  console.log('结果：FAIL')
  process.exit(1)
}
console.log('结果：PASS')
