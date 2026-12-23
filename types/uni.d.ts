// 全局 uni 对象声明：核心逻辑只通过 uni.* 访问端能力，真实运行时由 uni-app x 注入；
// 预览壳与 Node 测试通过 globalThis.uni 注入模拟实现（见 preview/mock/uni-adapter.ts）。
// 这里用宽松声明，具体接口契约由 uni 适配器与调用方保证（已由 tests/integration.test.ts 覆盖）。
declare global {
  const uni: any
  function getCurrentPages(): any[]
}

export {}
