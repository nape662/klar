// Поведение, а не вид: обрыв сети, закрытие посреди занятия, «Назад», вторая попытка, дополнительное занятие.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const b = await chromium.launch()
const ctx = await b.newContext({ viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true })
let p = await ctx.newPage(); p.setDefaultTimeout(6000)
p.on('pageerror', e => { console.log('PAGE ERROR', e.message); process.exitCode = 1 })
const url = process.env.URL
const state = () => p.evaluate(() => fetch('/api/state').then(r => r.json()))
await p.goto(url + '#k=' + process.argv[2]); await p.waitForSelector('.big')
await ctx.clearCookies(); await p.reload(); await p.waitForSelector('.big')      // так открывается иконка с экрана «Домой»
let { session } = await state()
const units = Object.values(session.units)
const count = async () => (await state()).session.events.length
let accepted = 0      // «Засчитать как верное»: ответ с опечаткой становится верным и на сервере
let toggled = 0
const typo = a => (!accepted && a.length > 6 ? a.slice(0, 3) + a.slice(4) : a)
const solve = async (edit = a => a, stopAtLast = false) => {
  const kind = await p.$eval('.stage', e => e.className.split(' ')[1])
  if (kind === 'intro') return p.click('.actions .primary')
  if (kind === 'recognize') {
    await p.click('text=Проверить себя')
    const head = await p.$eval('.stage .head', e => e.textContent)
    await p.locator('.options button').getByText(units.find(u => u.head === head).pick, { exact: true }).click()
  } else {
    const text = (await p.$$eval('.sentence > span', s => s.map(x => x.textContent))).join('¦')
    const s = units.flatMap(u => u.sentences).find(q => q.tokens.filter(t => typeof t === 'string').join('¦') === text)
    for (const t of s.tokens) if (typeof t !== 'string') { await p.keyboard.type(edit(t.answers[0])); await p.keyboard.press('Enter') }
  }
  await p.waitForSelector('.dock.ok, .dock.no')
  if (await p.$('text=Засчитать как верное')) {
    await p.click('text=Засчитать как верное'); await p.waitForSelector('.dock.ok >> text=Верно'); accepted++
    await p.click('.accept'); await p.waitForSelector('.dock >> text=опечатка')      // отменили
    await p.click('.accept'); await p.waitForSelector('.accept[aria-pressed=true]')
  }
  if (!toggled++) {      // отметку можно снять: в базе после прогона не должно остаться ни одной
    await p.click('text=Плохая карточка'); await p.waitForSelector('.flag[aria-pressed=true]')
    await p.click('text=Плохая карточка'); await p.waitForSelector('.flag[aria-pressed=false]')
  }
  if (stopAtLast && await p.evaluate(() => JSON.parse(localStorage['klar.state']).session.done)) return true
  await p.keyboard.press('Enter'); await p.waitForTimeout(60)
}
await p.click('.big'); for (let i = 0; i < 3; i++) await solve()
await p.waitForTimeout(400); assert.equal(await count(), 3)

await ctx.setOffline(true)
for (let i = 0; i < 4; i++) await solve()
await p.waitForTimeout(300)
const at = await p.$eval('.track span', e => e.textContent)
await ctx.setOffline(false); await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForTimeout(700)
assert.equal(await count(), 7, 'ответы без сети дошли после её появления')

await p.close(); p = await ctx.newPage(); p.setDefaultTimeout(6000)
await p.goto(url); await p.click('text=Продолжить'); await p.waitForSelector('.track span')
assert.equal(await p.$eval('.track span', e => e.textContent), at, 'продолжаем с того же места')

await p.goBack(); await p.waitForSelector('text=Продолжить')      // системная «Назад» возвращает на главный
await p.click('.big'); await p.waitForSelector('.session')
let last = false
for (let i = 0; i < 80 && !last; i++) last = await solve(typo, true)
assert.ok(last); await p.waitForTimeout(400)
assert.equal(accepted, 1); assert.ok(!(await state()).session.events.some(e => e.outcome === 'typo'))
const asked = {}; for (const e of (await state()).session.events) if (e.type !== 'intro') asked[e.unit_id] = (asked[e.unit_id] ?? 0) + 1
assert.ok(Object.values(asked).every(n => n <= 2))
await p.close(); p = await ctx.newPage(); p.setDefaultTimeout(6000)      // закрыли, не нажав «Дальше»
await p.goto(url); await p.waitForSelector('text=Ещё немного')
assert.equal((await state()).home.doneToday, true)

await p.evaluate(() => navigator.serviceWorker.ready); await ctx.setOffline(true); await p.reload()
await p.waitForSelector('text=На сегодня всё!', { timeout: 9000 }); await ctx.setOffline(false)      // открывается без сети
await p.click('text=Ещё немного'); await p.waitForSelector('.session')
const extra = await state(); assert.equal(extra.session.kind, 'extra')
units.push(...Object.values(extra.session.units))
for (let i = 0; i < 80 && await p.$('.session'); i++) await solve()
await p.waitForSelector('text=Готово'); await p.waitForTimeout(400)
const end = await state(); assert.equal(end.session.done, true); assert.equal(end.home.streak, 1)
await b.close(); console.log('e2e: всё в порядке, слов', end.home.words)
