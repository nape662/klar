import { expect, it } from 'vitest'
import { replay, shuffled, start, step } from './flow'
import type { AnswerEvent, Item, Outcome, Session } from './types'

const it_ = (id: string, type: Item['type'], unit: string, x = {}): Item => ({ id, type, unit, ...x })
const session = (items: Item[], spares: Item[][] = []): Session =>
  ({ id: 's', kind: 'daily', day: '', done: false, items, spares, events: [], typos: {}, units: {} })
const ev = (item: Item, outcome: Outcome, passed: boolean) =>
  ({ item_id: item.id, type: item.type, unit_id: item.unit, attempt: item.attempt ?? 0, outcome, passed }) as AnswerEvent

const A = it_('a', 'recall', 'A'), B = it_('b', 'recall', 'B'), C = it_('c', 'recall', 'C'), D = it_('d', 'recall', 'D'), E = it_('e', 'recall', 'E')
const F = it_('f', 'recall', 'F'), G = it_('g', 'recall', 'G')

it('ошибка возвращается через пять карточек, а знаменатель не растёт', () => {
  let f = step(start(session([A, B, C, D, E, F, G])), ev(A, 'wrong', false))
  expect(f.queue.map(i => i.id)).toEqual(['b', 'c', 'd', 'e', 'f', 'a', 'g'])
  expect([f.done, f.total]).toEqual([0, 7])
  f = step(f, ev(B, 'correct', true))
  expect([f.done, f.total]).toEqual([1, 7])
})

it('после второй ошибки слово отпускаем до завтра', () => {
  let f = start(session([A])), n = 0
  while (f.queue.length) { f = step(f, ev(f.queue[0], 'wrong', false)); n++ }
  expect([n, f.done, f.total]).toEqual([2, 1, 1])
})

it('«уже знаю» заменяет слово следующим новым', () => {
  const group = (u: string) => [it_(u + 1, 'intro', u), it_(u + 2, 'recall', u), it_(u + 3, 'recall', u)]
  const [x1, x2, x3] = group('X')
  let f = step(start(session([x1, A, x2, B, x3], [group('Y')])), ev(x1, 'known', true))
  expect(f.queue.map(i => i.id)).toEqual(['Y1', 'a', 'Y2', 'b', 'Y3'])
  expect(f.total).toBe(5)
  f = step(f, ev(f.queue[0], 'known', true))      // запас кончился
  expect(f.queue.map(i => i.id)).toEqual(['a', 'b'])
  expect([f.done, f.total]).toEqual([0, 2])
})

it('проваленная проверка «знакомого» слова сначала показывает объяснение', () => {
  const K = it_('k', 'recall', 'K', { check: true })
  let f = step(start(session([K, A])), ev(K, 'gaveup', false))
  expect(f.queue.map(i => i.id)).toEqual(['k+', 'a', 'k'])
  for (const _ of [1, 2, 3]) f = step(f, ev(f.queue[0], 'correct', true))
  expect([f.done, f.total]).toEqual([2, 2])
})

it('после перезапуска оказываемся в том же месте', () => {
  const s = session([A, B, C, D, E])
  let f = start(s)
  for (const ok of [false, true, true, false]) {
    const e = ev(f.queue[0], ok ? 'correct' : 'wrong', ok)
    s.events.push(e); f = step(f, e)
  }
  expect(replay(JSON.parse(JSON.stringify(s)))).toEqual(f)
})

it('перемешивание стабильно', () => {
  expect(shuffled([1, 2, 3, 4], 'x1')).toEqual(shuffled([1, 2, 3, 4], 'x1'))
  const firsts = new Set(Array.from({ length: 40 }, (_, i) => shuffled([1, 2, 3, 4], 'i' + i)[0]))
  expect(firsts.size).toBe(4)
})

it('одно слово за занятие спрашиваем не больше двух раз, сколько бы упражнений на него ни было', () => {
  const aux = it_('x', 'aux', 'A')
  for (const [first, second] of [[true, true], [true, false], [false, true], [false, false]]) {
    let f = start(session([A, { ...B, unit: 'A' }, C, aux])), n = 0
    const types: string[] = []
    while (f.queue.length) {
      const i = f.queue[0], ok = i.unit !== 'A' || (n ? second : first)
      if (i.unit === 'A') { n++; types.push(i.id) }
      f = step(f, ev(i, ok ? 'correct' : 'wrong', ok))
    }
    expect([n, f.done, f.total]).toEqual([2, 4, 4])
    if (!first) expect(types).toEqual(['a', 'a'])      // после ошибки повторяем само слово, а не предлог
  }
})
