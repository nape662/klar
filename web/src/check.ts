// Проверка ответа. Принцип: прощаем палец, не прощаем полузнание.
import type { Gap, Outcome, Sentence, Unit } from './types'

export type Verdict =
  | 'correct'
  | 'typo'      // одна лишняя, пропущенная, неверная или переставленная буква
  | 'umlaut'    // точки потеряны или лишние: gewohnen вместо gewöhnen. Это ошибка, а gewoehnen — нет
  | 'form'      // слово то, форма не та
  | 'syn'       // хорошее немецкое слово, но тренируем другое
  | 'other'     // получилось другое настоящее слово: Hebel вместо Nebel
  | 'close'     // похоже, но это уже не опечатка
  | 'wrong'

const clean = (s: string) =>
  s.normalize('NFC').toLowerCase().replace(/[.,!?;:„“”"'()–—]/g, ' ').replace(/\s+/g, ' ').trim()

/** ä = ae, ß = ss: так пишут, когда нет немецкой раскладки. */
const fold = (s: string) =>
  clean(s).replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')

const dotless = (s: string) =>
  clean(s).replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u')

export const hasCyrillic = (s: string) => /[а-яё]/i.test(s)

/** Расстояние Дамерау — Левенштейна (вариант OSA). */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 0; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  return d[a.length][b.length]
}

const ARTICLE = /^(der|die|das|den|dem|des|ein|eine|einen|einem|einer|eines) (?=\S)/
export const hasArticle = (s: string) => ARTICLE.test(clean(s))

/** «Schön» в списке синонимов узнаёт и schöne, и schöner. */
function matchesSynonym(given: string, syn: string[]) {
  const g = fold(given)
  return syn.some(s => {
    if (g === fold(s)) return true
    const stem = fold(clean(s).replace(/(en|(?<=[lr])n|e)$/, ''))      // «n» у schön — не окончание
    return stem.length >= 3 && g.startsWith(stem) && g.length - stem.length <= 3
  })
}

const samePrefix = (a: string, b: string) => a.slice(0, 3) === b.slice(0, 3)

export function checkGap(raw: string, gap: Gap, unit: Unit): Verdict {
  const answers = gap.answers.map(clean)
  let given = clean(raw)
  if (gap.role !== 'word') return answers.some(a => fold(a) === fold(given)) ? 'correct' : 'wrong'

  // Слово учат вместе с артиклем или sich, поэтому «der Nebel» годится, а «das Nebel» — нет.
  const lead = unit.head.toLowerCase().match(/^(der|die|das|sich) /)?.[0]
  if (lead && given.startsWith(lead)) given = given.slice(lead.length)
  else if (unit.pos === 'noun' && ARTICLE.test(given)) {
    given = given.replace(ARTICLE, '')
    if (answers.some(a => fold(a) === fold(given))) return 'form'
  }
  if (answers.some(a => fold(a) === fold(given))) return 'correct'
  if (answers.some(a => dotless(a) === dotless(given))) return 'umlaut'

  const isForm = unit.forms.some(f => fold(f) === fold(given))
  if (isForm && answers.some(a => samePrefix(fold(a), fold(given)))) return 'form'
  if (matchesSynonym(given, unit.syn)) return 'syn'
  if (isForm) return 'form'

  if ((gap.near ?? []).some(n => fold(n) === fold(given))) return 'other'
  const best = Math.min(...answers.map(a => Math.min(distance(a, given), distance(fold(a), fold(given)))))
  const length = Math.min(...answers.map(a => a.length))
  if (best <= 1 && length >= 5) return 'typo'
  return best <= 2 && length >= 5 ? 'close' : 'wrong'
}

export interface Retry { kind: 'syn' | 'form'; gap: number }
export interface Result {
  outcome: Outcome
  passed: boolean
  verdicts: Verdict[]
  repeated?: boolean       // та же «опечатка», что и в прошлый раз
}

/** Верных ответов бывает несколько: показываем тот, который ввёл ученик. */
export const shownAnswer = (g: Gap, given = '') => g.answers.find(a => fold(a) === fold(given)) ?? g.answers[0]

/** Введённый ответ засчитан не полностью: ученик вправе поправить проверку. */
export const disputable = (r?: Result) => !!r?.verdicts.some(v => v !== 'correct')

export const gapsOf = (s: Sentence) => s.tokens.filter((t): t is Gap => typeof t !== 'string')
export const wordGiven = (s: Sentence, values: string[]) =>
  gapsOf(s).map((g, i) => (g.role === 'word' ? clean(values[i] ?? '') : '')).filter(Boolean).join(' ')

/**
 * Итог по предложению. Верный синоним и неверная форма при первой попытке — не ошибка:
 * возвращаем { retry } и даём исправиться.
 */
export function judge(
  sentence: Sentence, values: string[], unit: Unit,
  ctx: { retried?: Retry | null; lastTypo?: string } = {},
): { result: Result } | { retry: Retry } {
  const gaps = gapsOf(sentence)
  const verdicts = gaps.map((g, i) => checkGap(values[i] ?? '', g, unit))
  const words = verdicts.filter((_, i) => gaps[i].role === 'word')
  const small = verdicts.filter((_, i) => gaps[i].role !== 'word')
  const done = (outcome: Outcome, passed: boolean, extra = {}): { result: Result } =>
    ({ result: { outcome, passed, verdicts, ...extra } })

  if (words.some(v => v === 'wrong' || v === 'other' || v === 'close' || v === 'umlaut')) return done('wrong', false)
  for (const kind of ['syn', 'form'] as const) {
    const gap = verdicts.indexOf(kind)
    if (gap < 0) continue
    if (!ctx.retried) return { retry: { kind, gap } }
    return kind === 'syn' ? done('wrong', false) : done('form', false)
  }
  if (words.includes('typo')) {
    if (ctx.lastTypo && fold(ctx.lastTypo) === fold(wordGiven(sentence, values)))
      return done('wrong', false, { repeated: true })
    if (small.every(v => v === 'correct')) return done('typo', true)
  }
  if (small.some(v => v !== 'correct')) return done(words.length ? 'gov' : 'wrong', false)
  if (ctx.retried) return done(ctx.retried.kind === 'form' ? 'form' : 'helped', true)
  return done('correct', true)
}

/** Буквы правильного ответа, которых не хватило или которые перепутаны, — для подсветки. */
export function diff(answer: string, given: string): { ch: string; miss: boolean }[] {
  const a = answer.toLowerCase(), b = clean(given)
  const m = Array.from({ length: a.length + 1 }, () => Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      m[i][j] = a[i] === b[j] ? m[i + 1][j + 1] + 1 : Math.max(m[i + 1][j], m[i][j + 1])
  const out: { ch: string; miss: boolean }[] = []
  for (let i = 0, j = 0; i < a.length; i++) {
    while (j < b.length && a[i] !== b[j] && m[i][j + 1] >= m[i + 1][j] && m[i][j + 1] > 0) j++
    const hit = j < b.length && a[i] === b[j]
    out.push({ ch: answer[i], miss: !hit })
    if (hit) j++
  }
  return out
}
