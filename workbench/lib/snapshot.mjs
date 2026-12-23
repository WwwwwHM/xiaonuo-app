// 在手机 iframe 内执行的页面快照函数（会被 Playwright frame.evaluate 序列化执行，必须自包含、不引用外部变量）。
// 产物：路由、可见文本、可交互元素（带临时 id，供 LLM 按 id 点击/输入）、提示条、弹层、滚动状态。
export function snapshotInPage() {
  const EID = 'data-xn-eid'
  const MAX_ELEMENTS = 70
  const doc = document
  const win = window
  doc.querySelectorAll('[' + EID + ']').forEach(el => el.removeAttribute(EID))

  const clean = (value, max) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max || 60)

  const isVisible = (el) => {
    if (!el || !el.isConnected) return false
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return false
    const style = win.getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none') return false
    if (parseFloat(style.opacity || '1') === 0) return false
    return true
  }

  // Vue 3 运行时把 @click 监听挂在元素的 Symbol('_vei') invokers 上，这是判断“真可点”的最可靠信号。
  const hasVueClick = (el) => {
    try {
      const symbols = Object.getOwnPropertySymbols(el)
      for (const sym of symbols) {
        const desc = String(sym.description || sym)
        if (!desc || desc.indexOf('vei') < 0) continue
        const invokers = el[sym]
        if (invokers && Object.keys(invokers).some(key => /^on(Click|Tap|Mousedown|Touchstart)/i.test(key))) return true
      }
      if (typeof el.onclick === 'function') return true
      if (el.hasAttribute && el.hasAttribute('data-tab')) return true
    } catch (error) { /* 忽略 */ }
    return false
  }

  const INTERACTIVE_TAGS = { button: 1, a: 1, input: 1, textarea: 1, select: 1, summary: 1 }
  const INTERACTIVE_ROLES = /^(button|tab|link|checkbox|switch|radio|menuitem|option)$/
  const isInteractive = (el) => {
    const tag = el.tagName ? el.tagName.toLowerCase() : ''
    if (INTERACTIVE_TAGS[tag]) return true
    const role = el.getAttribute('role') || ''
    if (INTERACTIVE_ROLES.test(role)) return true
    if (hasVueClick(el)) return true
    try { if (win.getComputedStyle(el).cursor === 'pointer') return true } catch (error) { /* 忽略 */ }
    return false
  }

  const SENSITIVE_INPUT = /密码|password|验证码|支付密码|身份证/i
  const labelOf = (el, tag) => {
    if (tag === 'input' || tag === 'textarea') {
      const placeholder = el.getAttribute('placeholder') || ''
      const inputType = (el.getAttribute('type') || 'text').toLowerCase()
      // 凭据盲区：密码/验证码类输入框的值不进入快照、不发给模型
      const sensitive = inputType === 'password' || SENSITIVE_INPUT.test(placeholder + ' ' + (el.getAttribute('name') || ''))
      const value = sensitive ? '' : (el.value || '')
      return { text: sensitive ? placeholder : (value || placeholder), value: clean(value, 80), placeholder: clean(placeholder, 48), inputType, sensitive }
    }
    const text = el.innerText || el.textContent || ''
    return { text: clean(text, 56) }
  }

  const collected = []
  const all = doc.querySelectorAll('body *')
  for (let index = 0; index < all.length; index++) {
    const el = all[index]
    if (!isInteractive(el)) continue
    if (!isVisible(el)) continue
    const tag = el.tagName.toLowerCase()
    const rect = el.getBoundingClientRect()
    const viewW = win.innerWidth || 390
    const viewH = win.innerHeight || 800
    const inView = rect.bottom > 4 && rect.top < viewH - 4 && rect.right > 4 && rect.left < viewW - 4
    const label = labelOf(el, tag)
    const disabled = Boolean(el.disabled) || el.getAttribute('aria-disabled') === 'true'
    collected.push({
      el,
      tag,
      role: tag === 'input' || tag === 'textarea' ? tag : (el.getAttribute('role') || 'button'),
      text: label.text,
      value: label.value,
      placeholder: label.placeholder,
      inputType: label.inputType,
      sensitive: label.sensitive,
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      w: Math.round(rect.width),
      h: Math.round(rect.height),
      inView,
      disabled
    })
  }

  // 屏幕内优先、从上到下排序，最多保留 70 个，避免提示词膨胀。
  collected.sort((a, b) => (Number(b.inView) - Number(a.inView)) || (a.y - b.y) || (a.x - b.x))
  const elements = []
  const chosen = collected.slice(0, MAX_ELEMENTS)
  for (let index = 0; index < chosen.length; index++) {
    const item = chosen[index]
    const id = 'e' + (index + 1)
    item.el.setAttribute(EID, id)
    const entry = {
      id,
      tag: item.tag,
      role: item.role,
      text: item.text,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      cx: Math.round(item.x + item.w / 2),
      cy: Math.round(item.y + item.h / 2),
      inView: item.inView
    }
    if (item.tag === 'input' || item.tag === 'textarea') {
      entry.value = item.value || ''
      entry.placeholder = item.placeholder || ''
      if (item.inputType) entry.inputType = item.inputType
      if (item.sensitive) entry.sensitive = true
    }
    if (item.disabled) entry.disabled = true
    elements.push(entry)
  }

  const routeInfo = win.__xnPreview && win.__xnPreview.route ? win.__xnPreview.route : null
  const route = routeInfo ? { path: routeInfo.path || '', query: routeInfo.query || {} } : null

  const toastBox = doc.getElementById('preview-toast')
  const toastLabel = doc.getElementById('preview-toast-text')
  const toast = toastBox && toastLabel && toastBox.style.display !== 'none' ? clean(toastLabel.textContent, 80) : ''

  const titleEl = doc.querySelector('.xn-topbar__title, .xn-t--title, .chat__title-box .xn-topbar__title')
  const title = titleEl ? clean(titleEl.textContent, 40) : ''

  const sheetEl = Array.prototype.slice.call(doc.querySelectorAll('.xn-sheet, .xn-overlay')).find(el => isVisible(el))
  const modal = sheetEl ? clean(sheetEl.innerText, 180) : ''

  // 页面可见文本：保留换行结构，过长时保留头尾（对话页最新消息在底部）。
  const rawLines = String(doc.body.innerText || '').split(/\n+/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
  let text = rawLines.join('\n')
  if (text.length > 3200) text = text.slice(0, 1400) + '\n…（中间省略）…\n' + text.slice(-1700)

  // 主要滚动容器是否还能继续滚动（帮助模型判断是否需要滑动）。
  let scrollDown = false
  let scrollUp = false
  const scrollers = doc.querySelectorAll('.xn-page, .clinic, .chat__scroll, .reminders, [class*="scroll"]')
  for (let index = 0; index < scrollers.length; index++) {
    const el = scrollers[index]
    if (!isVisible(el)) continue
    if (el.scrollHeight > el.clientHeight + 6) {
      if (el.scrollTop + el.clientHeight < el.scrollHeight - 6) scrollDown = true
      if (el.scrollTop > 6) scrollUp = true
    }
  }

  return {
    route,
    title,
    toast,
    modal,
    text,
    elements,
    scroll: { down: scrollDown, up: scrollUp },
    viewport: { w: win.innerWidth, h: win.innerHeight },
    totalInteractive: collected.length
  }
}
