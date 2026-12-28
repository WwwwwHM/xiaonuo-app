// 界面主题定义：纯数据与纯函数，不依赖 uni / 浏览器环境，便于测试与预览壳共用。
// 六套主题来自「小诺 APP 配色四屏实景」（2026-12-28），默认 03 薄荷 · 青雾。
// 具体 CSS 变量值见 styles/app.css 的 .xn-theme-* 类；这里的色值与那边保持一致（tests/theme.test.ts 会校验）。

export interface ThemeDef {
  id: string
  no: string
  name: string
  tagline: string
  primary: string
  primaryDeep: string
  primarySoft: string
  bg: string
  tabInactive: string
}

export interface ThemeAssets {
  bg: string
  btn: string
  logo: string
  card: string
}

export const THEME_STORAGE_KEY = 'xn.theme.v1'
export const DEFAULT_THEME_ID = 'mint'

export const THEMES: ThemeDef[] = [
  { id: 'sky', no: '01', name: '晴空 · 海盐蓝', tagline: '清爽通透', primary: '#1678C8', primaryDeep: '#0F63A8', primarySoft: '#E6F3FD', bg: '#F4F9FE', tabInactive: '#7A8FA6' },
  { id: 'peach', no: '02', name: '蜜桃 · 珊瑚橙', tagline: '温暖亲切', primary: '#C64A2D', primaryDeep: '#A63A21', primarySoft: '#FDEDE6', bg: '#FFF8F4', tabInactive: '#A0867C' },
  { id: 'mint', no: '03', name: '薄荷 · 青雾', tagline: '治愈低刺激', primary: '#0A8279', primaryDeep: '#07675F', primarySoft: '#E5F6F3', bg: '#F5FBF9', tabInactive: '#7D9491' },
  { id: 'aurora', no: '04', name: '极光 · 蓝紫', tagline: '品牌光谱', primary: '#5564E8', primaryDeep: '#3E4ACC', primarySoft: '#ECEEFE', bg: '#F6F7FE', tabInactive: '#7D87A6' },
  { id: 'sino', no: '05', name: '希诺 · 晴蓝绿', tagline: '稳重可信', primary: '#2E6FD0', primaryDeep: '#1D5AB0', primarySoft: '#E9F2FD', bg: '#F5F9FD', tabInactive: '#7B8FA6' },
  { id: 'cloud', no: '06', name: '紫霞 · 云白', tagline: '原版靛蓝', primary: '#5B5BF0', primaryDeep: '#4B4BEA', primarySoft: '#F3F4FF', bg: '#F5F6FC', tabInactive: '#8A90AD' }
]

export function isThemeId(value: unknown): boolean {
  return typeof value === 'string' && THEMES.some(item => item.id === value)
}

export function normalizeThemeId(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return isThemeId(value) ? value : DEFAULT_THEME_ID
}

export function getTheme(id: unknown): ThemeDef {
  const safeId = normalizeThemeId(id)
  const found = THEMES.find(item => item.id === safeId)
  return found !== undefined ? found : THEMES[2]
}

export function themeClassOf(id: unknown): string {
  return 'xn-theme-' + normalizeThemeId(id)
}

export function themeAssetsOf(id: unknown): ThemeAssets {
  const safeId = normalizeThemeId(id)
  return {
    bg: '/static/theme/' + safeId + '/app-bg.webp',
    btn: '/static/theme/' + safeId + '/btn-gradient.png',
    logo: '/static/theme/' + safeId + '/fuximind-wordmark.png',
    card: '/static/theme/' + safeId + '/aurora-card.png'
  }
}
