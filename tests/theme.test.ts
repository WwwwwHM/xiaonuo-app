import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  DEFAULT_THEME_ID,
  THEMES,
  THEME_STORAGE_KEY,
  getTheme,
  isThemeId,
  normalizeThemeId,
  themeAssetsOf,
  themeClassOf
} from '../core/theme'

const APP_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')

function readAppCss(): string {
  return fs.readFileSync(path.join(APP_ROOT, 'styles', 'app.css'), 'utf8')
}

function parseThemeBlocks(css: string): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {}
  const blockRe = /\.xn-theme-([a-z]+)\s*\{([^}]*)\}/g
  let match: RegExpExecArray | null
  while ((match = blockRe.exec(css)) !== null) {
    const vars: Record<string, string> = {}
    const lineRe = /(--xn-[a-z-]+)\s*:\s*([^;]+);/g
    let line: RegExpExecArray | null
    while ((line = lineRe.exec(match[2])) !== null) {
      vars[line[1]] = line[2].trim().toLowerCase()
    }
    out[match[1]] = vars
  }
  return out
}

test('默认主题是 03 薄荷 · 青雾，六套主题按 01–06 排列', () => {
  assert.equal(DEFAULT_THEME_ID, 'mint')
  assert.equal(THEMES.length, 6)
  assert.deepEqual(THEMES.map(item => item.id), ['sky', 'peach', 'mint', 'aurora', 'sino', 'cloud'])
  assert.deepEqual(THEMES.map(item => item.no), ['01', '02', '03', '04', '05', '06'])
  const mint = getTheme('mint')
  assert.equal(mint.no, '03')
  assert.equal(mint.name, '薄荷 · 青雾')
  assert.equal(mint.primary, '#0A8279')
  assert.equal(getTheme(undefined).id, 'mint')
  assert.equal(getTheme('not-a-theme').id, 'mint')
})

test('主题 id 校验与归一化：非法值一律回退默认主题', () => {
  assert.equal(isThemeId('mint'), true)
  assert.equal(isThemeId('cloud'), true)
  assert.equal(isThemeId('nope'), false)
  assert.equal(isThemeId(null), false)
  assert.equal(isThemeId(3), false)
  assert.equal(normalizeThemeId('  MINT '), 'mint')
  assert.equal(normalizeThemeId('sky'), 'sky')
  assert.equal(normalizeThemeId(''), 'mint')
  assert.equal(normalizeThemeId(null), 'mint')
  assert.equal(normalizeThemeId('__proto__'), 'mint')
  assert.equal(themeClassOf('peach'), 'xn-theme-peach')
  assert.equal(themeClassOf('evil'), 'xn-theme-mint')
})

test('主题素材路径指向 static/theme/<id>/ 且六套文件均存在', () => {
  for (const theme of THEMES) {
    const assets = themeAssetsOf(theme.id)
    assert.equal(assets.bg, `/static/theme/${theme.id}/app-bg.webp`)
    assert.equal(assets.btn, `/static/theme/${theme.id}/btn-gradient.png`)
    assert.equal(assets.logo, `/static/theme/${theme.id}/fuximind-wordmark.png`)
    assert.equal(assets.card, `/static/theme/${theme.id}/aurora-card.png`)
    for (const rel of [assets.bg, assets.btn, assets.logo, assets.card]) {
      const file = path.join(APP_ROOT, rel.replace(/^\//, ''))
      assert.equal(fs.existsSync(file), true, '缺少主题素材 ' + rel)
      assert.ok(fs.statSync(file).size > 100, '主题素材为空 ' + rel)
    }
  }
  assert.equal(themeAssetsOf('bogus').bg, '/static/theme/mint/app-bg.webp')
})

test('app.css 的 .xn-theme-* 变量与 core/theme.ts 元数据一致，且默认主题兜底素材同步 mint', () => {
  const blocks = parseThemeBlocks(readAppCss())
  assert.deepEqual(Object.keys(blocks).sort(), THEMES.map(item => item.id).sort())
  for (const theme of THEMES) {
    const vars = blocks[theme.id]
    assert.ok(vars, '缺少 .xn-theme-' + theme.id)
    assert.equal(vars['--xn-primary'], theme.primary.toLowerCase(), theme.id + ' primary')
    assert.equal(vars['--xn-primary-deep'], theme.primaryDeep.toLowerCase(), theme.id + ' primaryDeep')
    assert.equal(vars['--xn-primary-soft'], theme.primarySoft.toLowerCase(), theme.id + ' primarySoft')
    assert.equal(vars['--xn-bg'], theme.bg.toLowerCase(), theme.id + ' bg')
    assert.equal(vars['--xn-tab-inactive'], theme.tabInactive.toLowerCase(), theme.id + ' tabInactive')
  }
  const rootBg = path.join(APP_ROOT, 'static', 'theme', 'app-bg.webp')
  const mintBg = path.join(APP_ROOT, 'static', 'theme', 'mint', 'app-bg.webp')
  assert.equal(fs.existsSync(rootBg), true)
  assert.equal(fs.readFileSync(rootBg).equals(fs.readFileSync(mintBg)), true, '根目录兜底素材应为默认主题 mint')
})

test('所有页面根节点绑定 themeClass 并改用主题素材，不再写死主题图片路径', () => {
  const pagesDir = path.join(APP_ROOT, 'pages')
  const pageFiles: string[] = []
  for (const dir of fs.readdirSync(pagesDir)) {
    const full = path.join(pagesDir, dir)
    if (!fs.statSync(full).isDirectory()) continue
    for (const file of fs.readdirSync(full)) {
      if (file.endsWith('.uvue')) pageFiles.push(path.join(full, file))
    }
  }
  assert.equal(pageFiles.length, 16)
  for (const file of pageFiles) {
    const src = fs.readFileSync(file, 'utf8')
    const name = path.basename(file)
    assert.match(src, /useTheme\(\)/, name + ' 未接入 useTheme')
    assert.match(src, /:class="[^"]*themeClass/, name + ' 根节点未绑定 themeClass')
    assert.match(src, /const \{[^}]*themeClass[^}]*\} = useTheme\(\)/, name + ' 未从 useTheme 取 themeClass')
    // spectrum.png 是固定的透明占位图（不随主题变化），只禁止写死主题相关素材
    assert.equal(/src="\/static\/theme\/(?!spectrum\.png)/.test(src), false, name + ' 仍写死主题图片路径')
    assert.equal(src.includes('src="/static/btn-gradient.png"'), false, name + ' 仍写死按钮底图')
    assert.equal(src.includes('src="/static/fuximind-wordmark.png"'), false, name + ' 仍写死字标')
    assert.equal(src.includes('src="/static/aurora-card.png"'), false, name + ' 仍写死卡片底图')
  }
})

test('useTheme 默认 mint、切换后写入本地存储并同步原生外壳', async () => {
  const store = new Map<string, string>()
  const calls: string[] = []
  ;(globalThis as any).uni = {
    getStorageSync(key: string): string {
      return store.has(key) ? (store.get(key) as string) : ''
    },
    setStorageSync(key: string, value: string): void {
      store.set(key, value)
    },
    setTabBarStyle(options: Record<string, string>): void {
      calls.push('tab:' + options.selectedColor)
    },
    setNavigationBarColor(options: Record<string, string>): void {
      calls.push('nav:' + options.backgroundColor)
    }
  }
  const { useTheme } = await import('../composables/useTheme')
  const state = useTheme()
  assert.equal(state.themeId.value, 'mint')
  assert.equal(state.themeClass.value, 'xn-theme-mint')
  assert.equal(state.assets.value.bg, '/static/theme/mint/app-bg.webp')
  assert.equal(state.defaultThemeId, 'mint')
  assert.equal(state.themes.length, 6)
  state.setTheme('sky')
  assert.equal(state.themeId.value, 'sky')
  assert.equal(state.themeClass.value, 'xn-theme-sky')
  assert.equal(state.theme.value.primary, '#1678C8')
  assert.equal(store.get(THEME_STORAGE_KEY), 'sky')
  assert.ok(calls.includes('tab:#1678C8'))
  assert.ok(calls.includes('nav:#F4F9FE'))
  state.setTheme('invalid-theme')
  assert.equal(state.themeId.value, 'mint')
  assert.equal(store.get(THEME_STORAGE_KEY), 'mint')
})
