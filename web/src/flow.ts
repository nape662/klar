// Ход занятия — чистая функция от плана и ответов. Закрыл приложение, открыл на другом
// телефоне: сервер отдаёт план и ответы, replay() приводит ровно туда же.
import type { AnswerEvent, Item, Session } from './types'

const RETRY_GAP = 5        // ошибка возвращается через пять карточек
const MAX_ASKED = 2        // одно слово за занятие спрашиваем не больше двух раз, дальше — завтра

export interface Flow {
  queue: Item[]
  spares: Item[][]
  done: number
  total: number
  typos: Record<string, string>
  asked: Record<string, number>      // сколько раз слово уже спросили
}

const counts = (i: Item) => !i.again

export function start(s: Session): Flow {
  return { queue: s.items, spares: s.spares, done: 0, total: s.items.length, typos: { ...s.typos }, asked: {} }
}

export function step(f: Flow, e: AnswerEvent): Flow {
  const at = f.queue.findIndex(i => i.id === e.item_id)
  if (at < 0) return f
  const item = f.queue[at]
  const rest = f.queue.filter((_, i) => i !== at)
  const typos = e.type === 'recall' && e.outcome === 'typo' && e.given ? { ...f.typos, [e.unit_id]: e.given } : f.typos

  if (e.outcome === 'known') {
    // Слово уходит из занятия целиком, на его место встаёт следующее новое.
    const [spare, ...spares] = f.spares
    if (!spare) {
      const queue = rest.filter(i => i.unit !== item.unit)
      return { ...f, queue, spares, total: f.total - (f.queue.length - queue.length) }
    }
    const [intro, ...follow] = spare
    const queue = [intro, ...rest.map(i => (i.unit === item.unit && follow.length ? follow.shift()! : i))]
    return { ...f, queue, spares }
  }
  const again = e.type === 'intro' ? 0 : (f.asked[item.unit] ?? 0) + 1
  const asked = { ...f.asked, [item.unit]: again }
  const own = rest.filter(i => i.unit === item.unit)
  const left = again >= MAX_ASKED || !e.passed ? rest.filter(i => i.unit !== item.unit) : rest
  const dropped = left === rest ? 0 : own.filter(counts).length
  if (e.passed || again >= MAX_ASKED)
    return { ...f, queue: left, typos, asked, done: f.done + (counts(item) ? 1 : 0) + dropped }

  // Ошибка: то же слово ещё раз, вместо всего остального, что на него было намечено.
  const attempt = (item.attempt ?? 0) + 1
  const queue = [...left]
  queue.splice(Math.min(RETRY_GAP, queue.length), 0, { ...item, attempt })
  if (item.check && attempt === 1) queue.unshift({ id: item.id + '+', type: 'intro', unit: item.unit, again: true })
  return { ...f, queue, typos, asked, done: f.done + dropped }
}

export const replay = (s: Session) => s.events.reduce(step, start(s))

export function summary(events: AnswerEvent[]) {
  const answers = events.filter(e => e.type !== 'intro')
  const first = answers.filter(e => e.attempt === 0)
  return {
    fresh: events.filter(e => e.type === 'intro' && e.outcome === 'learned' && !e.item_id.endsWith('+')).length,
    reviews: answers.length,
    accuracy: first.length ? Math.round((100 * first.filter(e => e.passed).length) / first.length) : null,
    minutes: Math.max(1, Math.round(events.reduce((t, e) => t + Math.min(e.duration_ms, 60_000), 0) / 60_000)),
  }
}

/** Перемешивание, одинаковое при каждом открытии одной и той же карточки. */
export function shuffled<T>(list: T[], seed: string): T[] {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  const rnd = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}
