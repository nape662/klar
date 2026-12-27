import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** Service worker со списком файлов сборки: приложение открывается и без сети. */
function serviceWorker(): Plugin {
  return {
    name: 'klar-sw', apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter(f => f.startsWith('assets/') && !/greek|vietnamese|-ext-|extra/.test(f)).map(f => '/' + f)
      const list = ['/', ...files, '/manifest.webmanifest', '/icon.svg']
      const src = readFileSync('src/sw.js', 'utf8')
      const version = createHash('sha1').update(src + list.join()).digest('hex').slice(0, 10)
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src.replace('__FILES__', JSON.stringify(list)).replace('__VERSION__', version) })
    },
  }
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  server: { proxy: { '/api': 'http://127.0.0.1:8700', '/images': 'http://127.0.0.1:8700' } },
})
