// Связь с сервером. Ответ сначала ложится в память телефона, потом уходит на сервер:
// метро и плохой Wi-Fi занятию не мешают.
import { replay } from './flow'
import type { AnswerEvent, Home, State, Unit, WordRow } from './types'

const OUTBOX = 'klar.outbox', STATE = 'klar.state'

export class Unauthorized extends Error {}
export class Offline extends Error {}
class Rejected extends Error {}      // сервер понял запрос и не принял его: повторять бесполезно

async function call<T>(path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch('/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    })
  } catch {
    throw new Offline()
  }
  if (res.status === 401) throw new Unauthorized()
  if (res.status >= 500) throw new Offline()
  const data = await res.json().catch(() => { if (res.ok) throw new Offline(); return {} })      // связь оборвалась на полуслове
  if ([400, 413, 422].includes(res.status)) throw new Rejected()
  if (!res.ok) throw new Error(data.error ?? 'Что-то пошло не так')
  return data
}

const read = <T,>(key: string, or: T): T => {
  try { return JSON.parse(localStorage.getItem(key) ?? '') as T } catch { return or }
}
const write = (key: string, v: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(v)); return true } catch { return false }
}

type Message =
  | ({ kind: 'answer' } & AnswerEvent)
  | { kind: 'done'; id: string; session_id: string; at: string }
  | { kind: 'accept' | 'unaccept'; id: string; event_id: string }      // «Засчитать как верное» и отмена
  | { kind: 'unflag'; id: string; flag_id: string }
  | { kind: 'flag'; id: string; unit_id: string; sentence_id: string | null; screen: string
      given: string | null; outcome: string | null; content_version: string | null; at: string }

// Очередь каждый раз читаем заново: рядом может быть открыта вторая вкладка.
let memory: Message[] | null = null      // запасной вариант, если хранилище телефона недоступно
const queued = () => memory ?? read<Message[]>(OUTBOX, [])
const enqueue = (q: Message[]) => { if (memory || !write(OUTBOX, q)) memory = q }
let sending: Promise<Home | null> | null = null

export function send(m: Message) {
  enqueue([...queued(), m])
  void flush().catch(() => {})
}

async function drain() {
  let home: Home | null = null
  let size = 200
  for (let q = queued(); q.length; q = queued()) {
    const batch = q.slice(0, size)
    try {
      home = (await call<{ home: Home }>('/sync', { messages: batch })).home
    } catch (e) {
      if (!(e instanceof Rejected)) throw e
      // Один негодный ответ не держит остальные: ищем его по одному и откладываем.
      if (batch.length > 1) { size = 1; continue }
      write('klar.rejected', [...read<Message[]>('klar.rejected', []), ...batch].slice(-50))
    }
    const sent = new Set(batch.map(m => m.id))
    enqueue(queued().filter(m => !sent.has(m.id)))
  }
  return home
}

/** Отправляет всё накопленное. Повторная отправка безопасна: у каждого сообщения свой id. */
export function flush(): Promise<Home | null> {
  // Сбрасываем через .finally: при пустой очереди тело завершается раньше, чем присвоится sending.
  return (sending ??= drain().finally(() => { sending = null }))
}

addEventListener('online', () => void flush().catch(() => {}))
document.addEventListener('visibilitychange', () => void flush().catch(() => {}))
setInterval(() => { if (queued().length) void flush().catch(() => {}) }, 15_000)

export const done = (session_id: string) => send({ kind: 'done', id: uid(), session_id, at: new Date().toISOString() })

export const remember = (s: State) => write(STATE, s)

export async function load(): Promise<{ state: State; offline: boolean }> {
  try {
    await flush()
    let state = await call<State>('/state')
    if (!state.home || !state.session?.items) throw new Offline()
    if (!state.session.done && !replay(state.session).queue.length) {
      // Приложение закрыли сразу после последнего ответа.
      done(state.session.id)
      await flush()
      state = await call<State>('/state')
    }
    remember(state)
    return { state, offline: false }
  } catch (e) {
    const cached = read<State | null>(STATE, null)
    if (!(e instanceof Unauthorized) && cached) return { state: cached, offline: true }
    throw e
  }
}

export const login = (code: string) => call('/login', { code })
export const more = async () => { await flush(); const s = await call<State>('/extra', {}); remember(s); return s }
export const words = () => call<{ words: WordRow[]; left: number }>('/words')
export const unit = (id: string) => call<Unit>('/unit/' + id)
export const uid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('')
