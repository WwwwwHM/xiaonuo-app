import fs from 'node:fs'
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

// 真机包把项目根目录的 static/ 原样打进应用；预览壳把它挂到 /static/*，保证同一份 `<image src="/static/...">` 两边通用。
function staticAssetsPlugin() {
  const staticDir = path.resolve(projectRoot, 'static')
  return {
    name: 'xn-static-assets',
    configureServer(server: any) {
      server.middlewares.use((req: any, res: any, next: any) => {
        const url = String(req.url || '')
        if (!url.startsWith('/static/')) return next()
        const relative = decodeURIComponent(url.split('?')[0]).slice('/static/'.length)
        const file = path.resolve(staticDir, relative)
        if (!file.startsWith(staticDir) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next()
        const types: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' }
        res.setHeader('Content-Type', types[path.extname(file).toLowerCase()] || 'application/octet-stream')
        res.setHeader('Cache-Control', 'no-cache')
        fs.createReadStream(file).pipe(res)
      })
    },
    generateBundle(this: any) {
      if (!fs.existsSync(staticDir)) return
      const ctx = this
      const emitDir = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) { emitDir(full); continue }
          const rel = path.relative(staticDir, full).split(path.sep).join('/')
          ctx.emitFile({ type: 'asset', fileName: 'static/' + rel, source: fs.readFileSync(full) })
        }
      }
      emitDir(staticDir)
    }
  }
}

export default defineConfig({
  root: previewDir,
  plugins: [
    staticAssetsPlugin(),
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
