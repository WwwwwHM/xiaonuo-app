// 编译期声明：.uvue 页面与 uni-app x 生命周期模块在真实工程由 HBuilderX 编译器提供；
// 浏览器预览壳由 preview/shims/uni-app.ts 与 Vite 插件提供等价实现。
declare module '*.uvue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, any>, Record<string, any>, any>
  export default component
}

declare module '@dcloudio/uni-app' {
  export function onLaunch(callback: (options?: any) => void): void
  export function onLoad(callback: (query?: Record<string, any>) => void): void
  export function onShow(callback: () => void): void
  export function onHide(callback: () => void): void
  export function onUnload(callback: () => void): void
  export function onReady(callback: () => void): void
}
