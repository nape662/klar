// Проходит занятие в настоящем браузере и делает снимки: node shots.mjs КОД [light|dark] [ширина] [высота]
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
const [code, scheme = 'light', w = '390', h = '844', font = '17'] = process.argv.slice(2)
const out = `/shots/${scheme}-${w}x${h}-${font}`
mkdirSync(out, { recursive: true })
const b = await chromium.launch()
const ctx = await b.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1.5, colorScheme: scheme, hasTouch: true, isMobile: true, locale: 'ru-RU', timezoneId: 'Europe/Berlin' })
const p = await ctx.newPage()
p.setDefaultTimeout(6000)
await p.addInitScript(f => addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = f + 'px' }), font)
const wide = new Set()
const fits = async where => {      // ничего не должно вылезать за край экрана
  const x = await p.evaluate(() => [...document.querySelectorAll('main *, dialog[open] *')]
    .filter(e => !e.closest('svg, .off') && (r => r.width && (r.right > innerWidth + 1 || r.left < -1))(e.getBoundingClientRect()))
    .map(e => e.className || e.tagName)[0])
  if (x) wide.add(where + ': ' + x)
}
p.on('pageerror', e => console.log('PAGE ERROR', e.message))
p.on('console', m => m.type() === 'error' && console.log('console:', m.text()))
let n = 0
const shot = async name => { await p.waitForTimeout(450); await fits(name); await p.screenshot({ path: `${out}/${String(++n).padStart(2, '0')}-${name}.png` }) }
await p.goto(process.env.URL ?? 'http://127.0.0.1:8700/')
await p.waitForSelector('#code'); await shot('login')
await p.fill('#code', code); await p.click('text=Войти')
await p.waitForSelector('.big'); await p.waitForTimeout(600); await shot('home')
const state = () => p.evaluate(() => fetch('/api/state').then(r => r.json()))
const units = (await state()).session.units
await p.click('.big')
const seen = {}
let steps = 0, wrongs = 0
while (await p.waitForTimeout(150), await p.$('.session')) {
  if (++steps > 120) { console.log('слишком долго'); break }
  const kind = await p.$eval('.stage', e => e.className.split(' ')[1])
  const c = (seen[kind] = (seen[kind] ?? 0) + 1)
  if (kind === 'intro') { if (c < 4) await shot('intro'); await p.click('.actions .primary'); continue }
  if (kind === 'recognize') {
    if (c === 1) await shot('recognize')
    await p.click('text=Проверить себя'); if (c === 1) await shot('options')
    const head = await p.$eval('.stage .head', e => e.textContent)
    const ru = Object.values(units).find(u => u.head === head).pick
    await p.locator('.options button', { hasText: ru }).first().click()
    if (c === 1) await shot('recognized'); await p.click('.actions .primary'); continue
  }
  if (kind === 'aux' && c < 3) await shot('aux')
  const plain = await p.$eval('.hint', e => e.textContent)
  const text = await p.$$eval('.sentence > span', s => s.map(x => x.textContent))
  let s, unit
  for (const u of Object.values(units)) for (const q of u.sentences)
    if (q.hint === plain && q.tokens.filter(t => typeof t === 'string').join('¦') === text.join('¦')) { s = q; unit = u }
  const answers = s.tokens.filter(t => typeof t !== 'string').map(t => t.answers[0])
  const type = async a => { for (const [i, x] of a.entries()) { await p.keyboard.type(x); if (i < a.length - 1) await p.keyboard.press('Enter') } }
  if (kind === 'recall' && c === 1) await shot('recall-empty')
  const multi = answers.length > 1 && !seen.multi && kind === 'recall'
  if (multi) { seen.multi = 1; await p.keyboard.type(answers[0]); await p.keyboard.press('Enter'); await shot('multi'); await p.keyboard.press('Backspace') ; for (const _ of answers[0]) await p.keyboard.press('Backspace') }
  const mode = kind === 'recall' ? (process.env.PLAIN ? [] : ['ok', 'typo', 'wrong', 'giveup', 'cyr'])[c - 1] ?? 'ok' : 'ok'
  if (mode === 'giveup') await p.click('text=Не помню')
  else {
    if (mode === 'cyr') { await p.keyboard.type('туман'); await p.keyboard.press('Enter'); await shot('cyrillic'); for (let i = 0; i < 5; i++) await p.keyboard.press('Backspace') }
    if (mode === 'typo') await type(answers.map(a => (a.length > 5 ? a.slice(0, 3) + a.slice(4) : a)))
    else if (mode === 'wrong') await type(answers.map(() => 'Hebel'))
    else await type(answers)
    if (c <= 2) await shot('recall-typed')
    await p.keyboard.press('Enter')
  }
  await p.waitForSelector('.dock.ok, .dock.no')
  if (c <= 5) await shot('feedback-' + mode)
  if (c === 2) { await p.click('text=О слове'); await shot('sheet'); await p.click('.sheet-close'); await p.waitForTimeout(500); await p.click('text=Плохая карточка'); await shot('flagged'); if (await p.$('text=Засчитать')) { await p.click('text=Засчитать'); await shot('accepted') } }
  await p.click('.actions .primary')
}
await p.waitForSelector('.finish'); await p.waitForTimeout(2600); await shot('finish')
await p.click('text=Готово'); await p.waitForTimeout(700); await shot('home-done')
await p.click('text=Статистика'); await p.waitForTimeout(500); await shot('words')
const end = await state()
console.log('карточек-шагов', steps, 'готово', end.session.done, 'серия', end.home.streak, 'слов', end.home.words, 'событий', end.session.events.length)
if (wide.size) console.log('ВЫЛЕЗАЕТ:', [...wide])
await b.close()
