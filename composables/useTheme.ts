// 主题状态（模块级单例）：读取本地偏好、切换主题并同步原生 tabBar / 状态栏颜色。
// 页面根节点绑定 themeClass（定义 CSS 变量），图片素材走 themeAssetsOf 指向对应主题目录。
import { computed, ref } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import {
  DEFAULT_THEME_ID,
  THEMES,
  THEME_STORAGE_KEY,
  getTheme,
  normalizeThemeId,
  themeAssetsOf,
  themeClassOf
} from '../core/theme'
import type { ThemeAssets, ThemeDef } from '../core/theme'
import { readString, writeStorage } from '../core/storage'

function readInitialTheme(): string {
  return normalizeThemeId(readString(THEME_STORAGE_KEY))
}

// 延迟到首次 useTheme() 时再读本地存储：uni 全局可能晚于模块求值才就绪（预览壳先注入 mock uni）。
let themeIdRef: Ref<string> | null = null
let chromeApplied = false

function currentThemeId(): Ref<string> {
  if (themeIdRef === null) themeIdRef = ref(readInitialTheme())
  return themeIdRef
}

// 原生外壳（tabBar / 状态栏）跟随主题；预览壳与不支持的环境静默跳过。
function applyChrome(id: string): void {
  const theme = getTheme(id)
  try {
    if (typeof uni !== 'undefined' && uni !== null) {
      if (typeof uni.setTabBarStyle === 'function') {
        uni.setTabBarStyle({ color: theme.tabInactive, selectedColor: theme.primary, backgroundColor: '#ffffff', borderStyle: 'white' })
      }
      if (typeof uni.setNavigationBarColor === 'function') {
        uni.setNavigationBarColor({ frontColor: '#000000', backgroundColor: theme.bg })
      }
    }
  } catch (e) { /* 忽略平台差异 */ }
}

export interface UseThemeResult {
  themeId: Ref<string>
  theme: ComputedRef<ThemeDef>
  themeClass: ComputedRef<string>
  assets: ComputedRef<ThemeAssets>
  themes: ThemeDef[]
  defaultThemeId: string
  setTheme: (id: string) => void
}

export function useTheme(): UseThemeResult {
  const themeId = currentThemeId()
  if (!chromeApplied) {
    chromeApplied = true
    applyChrome(themeId.value)
  }
  const theme = computed(() => getTheme(themeId.value))
  const themeClass = computed(() => themeClassOf(themeId.value))
  const assets = computed(() => themeAssetsOf(themeId.value))

  function setTheme(id: string): void {
    const next = normalizeThemeId(id)
    if (next !== themeId.value) {
      themeId.value = next
      writeStorage(THEME_STORAGE_KEY, next)
    }
    applyChrome(next)
  }

  return { themeId, theme, themeClass, assets, themes: THEMES, defaultThemeId: DEFAULT_THEME_ID, setTheme }
}
