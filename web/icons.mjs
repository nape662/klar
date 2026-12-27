// Пересобрать PNG-иконки из public/icon.svg:  node icons.mjs
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
const svg = readFileSync('public/icon.svg', 'utf8')
const b = await chromium.launch()
for (const [name, size, round] of [['icon-192', 192, 1], ['icon-512', 512, 1], ['icon-maskable', 512, 0], ['apple-touch-icon', 180, 0]]) {
  const p = await b.newPage({ viewport: { width: size, height: size } })
  await p.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px;${round ? 'border-radius:22%' : ''}}</style>${svg}`)
  await p.screenshot({ path: `public/${name}.png`, omitBackground: true })
}
await b.close()
