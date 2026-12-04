import fs from 'node:fs'
import path from 'node:path'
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

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    pwaServiceWorkerVersionPlugin(),
  ],
})

