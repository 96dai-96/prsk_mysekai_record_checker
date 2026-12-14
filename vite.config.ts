import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * ビルド成果物の dist/sw.js 内にビルドごとのキャッシュバージョンを埋め込むプラグイン
 */
function pwaServiceWorkerVersionPlugin(): Plugin {
  return {
    name: 'pwa-sw-version',
    apply: 'build',
    closeBundle() {
      const swPath = path.resolve(import.meta.dirname, 'dist', 'sw.js')
      if (!fs.existsSync(swPath)) return
      const version = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
      const content = fs.readFileSync(swPath, 'utf8')
      fs.writeFileSync(swPath, content.replace(/__PWA_CACHE_VERSION__/g, version), 'utf8')
    },
  }
}

/**
 * ローカル開発サーバー (npm run dev) で /api/fetch-sheet をそのまま動作確認できるようにするミドルウェア
 */
function localFetchSheetApiPlugin(): Plugin {
  return {
    name: 'local-fetch-sheet-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/fetch-sheet', async (req, res) => {
        const chunks: Uint8Array[] = []
        req.on('data', (chunk: Uint8Array) => chunks.push(chunk))
        req.on('end', async () => {
          try {
            const rawBody = Buffer.concat(chunks).toString('utf8')
            const handlerUrl = `${pathToFileURL(
              path.resolve(import.meta.dirname, 'api', 'fetch-sheet.js')
            ).href}?t=${Date.now()}`
            const { default: handler } = await import(/* @vite-ignore */ handlerUrl)
            const reqWithBody = Object.assign(req, { body: rawBody })
            const resWithHelpers = Object.assign(res, {
              status(code: number) {
                res.statusCode = code
                return resWithHelpers
              },
              json(data: unknown) {
                res.setHeader('Content-Type', 'application/json; charset=utf-8')
                res.end(JSON.stringify(data))
              },
            })
            await handler(reqWithBody, resWithHelpers)
          } catch (err) {
            console.error('ローカル /api/fetch-sheet エラー:', err)
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(
              JSON.stringify({
                error: 'ローカルAPIの実行中にエラーが発生しました。',
              })
            )
          }
        })
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    pwaServiceWorkerVersionPlugin(),
    localFetchSheetApiPlugin(),
  ],
})

