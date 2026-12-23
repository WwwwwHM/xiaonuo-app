import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// 浏览器预览壳：把同一套 .uvue 页面与 core/composables 跑在 Vite 里，后端由 preview/mock/backend.ts 模拟。
// 仅用于演示与自动化冒烟，不参与真机打包；真机构建由 HBuilderX 完成（见 README）。
const previewDir = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(previewDir, '..')

// uni-app x 内置标签 → HTML 标签（仅影响预览渲染）
const TAG_MAP: Record<string, string> = {
  view: 'div',
  text: 'span',
  image: 'img',
  'scroll-view': 'div',
  'list-view': 'div',
  'list-item': 'div'
}

function uvuePreviewTransform() {
  return {
    name: 'xn-uvue-preview-transform',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      if (!/\.uvue(\?.*)?$/.test(id)) return null
      const start = code.indexOf('<template>')
      if (start < 0) return null
      const end = code.lastIndexOf('</template>')
      if (end < 0) return null
      let template = code.slice(start + '<template>'.length, end)
      // 标签名后必须跟空白、> 或 /，避免误伤 textarea / view-model 之类的词
      template = template.replace(/<(\/?)(view|text|image|scroll-view|list-view|list-item)(?=[\s>/])/g, (_match, slash: string, tag: string) => `<${slash}${TAG_MAP[tag]}`)
      // uni-app x 的 input @confirm（键盘发送）在浏览器里等价于回车
      template = template.replace(/@confirm=/g, '@keyup.enter=')
      return {
        code: code.slice(0, start + '<template>'.length) + template + code.slice(end),
        map: null
      }
    }
  }
}

export default defineConfig({
  root: previewDir,
  plugins: [
    uvuePreviewTransform(),
    vue({ include: [/\.vue$/, /\.uvue$/] })
  ],
  resolve: {
    alias: {
      '@dcloudio/uni-app': path.resolve(previewDir, 'shims/uni-app.ts')
    }
  },
  server: {
    host: '127.0.0.1',
    port: 5183,
    strictPort: true,
    fs: { allow: [projectRoot] }
  },
  build: {
    outDir: path.resolve(previewDir, 'dist'),
    emptyOutDir: true
  }
})
