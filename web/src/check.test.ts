import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkGap, diff, distance, gapsOf, judge, shownAnswer } from './check'
import type { Unit } from './types'

const units: Unit[] = JSON.parse(readFileSync('../content/build/content.json', 'utf8')).units
const unit = (id: string) => units.find(u => u.id === id)!
const find = (id: string, part: string) =>
  unit(id).sentences.find(s => s.tokens.some(t => typeof t === 'string' && t.includes(part)))!
const gap = (id: string, answer: string) =>
  unit(id).sentences.flatMap(gapsOf).find(g => g.answers.includes(answer))!
const check = (id: string, answer: string, given: string) => checkGap(given, gap(id, answer), unit(id))

describe('одно слово', () => {
  it.each([
    ['angenehm', 'angenehm', 'angenehm', 'correct'],
    ['angenehm', 'angenehm', ' Angenehm. ', 'correct'],
    ['angenehm', 'angenehm', 'angenem', 'typo'],
    ['angenehm', 'angenehm', 'angenhem', 'typo'],
    ['angenehm', 'angenehm', 'angenen', 'close'],
    ['angenehm', 'angenehme', 'angenehm', 'form'],
    ['angenehm', 'angenehme', 'schöne', 'syn'],
    ['nebel', 'Nebel', 'nebel', 'correct'],
    ['nebel', 'Nebel', 'der Nebel', 'correct'],
    ['nebel', 'Nebel', 'das Nebel', 'form'],
    ['angenehm', 'angenehm', 'schon', 'wrong'],
    ['nebel', 'Nebel', 'Hebel', 'other'],
    ['nebel', 'Nebels', 'Nebel', 'form'],
    ['gewoehnen', 'gewöhnen', 'gewoehnen', 'correct'],
    ['gewoehnen', 'gewöhnen', 'gewohnen', 'umlaut'],
    ['gewoehnen', 'gewöhnt', 'gewohnt', 'umlaut'],
    ['verzichten', 'verzichten', 'vernichten', 'other'],
    ['nacherzaehlen', 'nacherzählen', 'erzählen', 'syn'],
    ['nacherzaehlen', 'erzählt', 'erzählen', 'form'],
    ['gelegenheit', 'Gelegenheiten', 'Möglichkeiten', 'syn'],
    ['geduld', 'Geduld', 'терпение', 'wrong'],
    ['muehe', 'Mühe', 'Muhe', 'umlaut'],
    ['ufer', 'Ufer', 'Ofer', 'wrong'],
    ['vorschlag', 'Vorschläge', 'Vorschlage', 'umlaut'],
    ['vorschlag', 'Vorschläge', 'Vorschlaege', 'correct'],
  ])('%s: ждём %s, введено «%s» → %s', (id, answer, given, verdict) => {
    expect(check(id, answer, given)).toBe(verdict)
  })
})

it('у предлогов и артиклей поблажек нет', () => {
  const s = find('erinnern', 'Ich erinnere mich gern')
  expect(judge(s, ['am'], unit('erinnern'))).toMatchObject({ result: { outcome: 'wrong', passed: false } })
  expect(judge(s, ['an'], unit('erinnern'))).toMatchObject({ result: { outcome: 'correct' } })
})

describe('предложение целиком', () => {
  const s = find('gewoehnen', 'Unser Hund'), u = unit('gewoehnen')
  it('слово верно, предлог нет — это не «верно» и не «забыл слово»', () => {
    expect(judge(s, ['auf', 'gewöhnen'], u)).toMatchObject({ result: { outcome: 'gov', passed: false } })
  })
  it('неверная форма: сначала вторая попытка', () => {
    const r = judge(s, ['an', 'gewöhnt'], u)
    expect(r).toEqual({ retry: { kind: 'form', gap: 1 } })
    const retried = { kind: 'form', gap: 1 } as const
    expect(judge(s, ['an', 'gewöhnen'], u, { retried })).toMatchObject({ result: { outcome: 'form', passed: true } })
    expect(judge(s, ['an', 'gewöhnt'], u, { retried })).toMatchObject({ result: { outcome: 'form', passed: false } })
  })
  it('та же опечатка второй раз — уже не опечатка', () => {
    expect(judge(s, ['an', 'gewönen'], u)).toMatchObject({ result: { outcome: 'typo', passed: true } })
    expect(judge(s, ['an', 'gewönen'], u, { lastTypo: 'gewönen' })).toMatchObject({ result: { outcome: 'wrong', repeated: true } })
  })
  it('другая опечатка в том же слове оценивается заново', () => {
    expect(judge(s, ['an', 'gewöhnn'], u, { lastTypo: 'gewönen' })).toMatchObject({ result: { outcome: 'typo', passed: true } })
  })
  it('умлаут — ошибка, oe вместо ö — верно', () => {
    expect(judge(s, ['an', 'gewohnen'], u)).toMatchObject({ result: { outcome: 'wrong', passed: false, verdicts: ['correct', 'umlaut'] } })
    expect(judge(s, ['an', 'gewoehnen'], u)).toMatchObject({ result: { outcome: 'correct', passed: true } })
  })
  it('синоним даёт вторую попытку, потом засчитывается с подсказкой', () => {
    const a = unit('angenehm'), q = find('angenehm', 'Das Wasser ist heute')
    expect(judge(q, ['schön'], a)).toEqual({ retry: { kind: 'syn', gap: 0 } })
    expect(judge(q, ['angenehm'], a, { retried: { kind: 'syn', gap: 0 } })).toMatchObject({ result: { outcome: 'helped', passed: true } })
  })
})

it('каждый эталонный ответ в базе принимается', () => {
  for (const u of units) for (const s of u.sentences) {
    const gaps = gapsOf(s)
    expect(judge(s, gaps.map(g => g.answers[0]), u), s.id).toMatchObject({ result: { outcome: 'correct' } })
    // …и ответ не лежит открытым текстом рядом с пропуском
    if (s.kind === 'word') {
      const open = s.tokens.filter(t => typeof t === 'string').join(' ').toLowerCase().split(/[^a-zäöüß]+/)
      for (const g of gaps) if (g.role === 'word' && g.answers[0].length > 3) expect(open, s.id).not.toContain(g.answers[0].toLowerCase())
    }
  }
})

it('расстояние и подсветка', () => {
  expect(distance('angenehm', 'angenhem')).toBe(1)
  expect(diff('angenehm', 'angenem').filter(d => d.miss).map(d => d.ch).join('')).toBe('h')
  expect(diff('Nebel', 'Hebel').map(d => +d.miss).join('')).toBe('10000')
})

it('из нескольких верных ответов показываем введённый', () => {
  const g = { role: 'word' as const, answers: ['Sag', 'Gib'] }
  expect([shownAnswer(g, ' gib'), shownAnswer(g, 'sag'), shownAnswer(g, 'xx')]).toEqual(['Gib', 'Sag', 'Sag'])
})
