import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import * as api from './api'
import { diff, gapsOf, hasArticle, hasCyrillic, judge, disputable, shownAnswer, wordGiven, type Result, type Retry } from './check'
import { replay, shuffled } from './flow'
import type { AnswerEvent, Item, Outcome, Sentence, State } from './types'
import { Icon, useBack } from './ui'
import { UnitCard, UnitSheet } from './UnitCard'

interface Feedback { outcome: Outcome; passed: boolean; result?: Result; values: string[]; chosen?: string }

const keepFocus = (e: React.MouseEvent) => e.preventDefault()      // клавиатура не прыгает между карточками

export function SessionScreen({ state, onChange, onExit, onFinish }: {
  state: State; onChange: (s: State) => void; onExit: () => void; onFinish: () => void
}) {
  const { session } = state
  const flow = useMemo(() => replay(session), [session])
  const item: Item | undefined = flow.queue[0]
  const unit = item && session.units[item.unit]
  const attempt = item?.attempt ?? 0
  const sentence: Sentence | undefined = useMemo(() => {
    if (!item?.sentences || !unit) return undefined
    const id = item.sentences[attempt % item.sentences.length]
    return unit.sentences.find(s => s.id === id)
  }, [item, unit, attempt])
  const gaps = useMemo(() => (sentence ? gapsOf(sentence) : []), [sentence])
  const options = useMemo(() => {
    if (item?.type !== 'recognize' || !unit) return []
    const seed = `${session.id}${item.id}.${attempt}`
    return shuffled([unit.pick, ...shuffled(unit.distractors, seed + 'd').slice(0, 3)], seed)
  }, [item, unit, attempt, session.id])

  const [values, setValues] = useState<string[]>([])
  const [active, setActive] = useState(0)
  const [retry, setRetry] = useState<Retry | null>(null)
  const [firstTry, setFirstTry] = useState<{ values: string[]; kind: Retry['kind'] } | null>(null)
  const [revealed, setRevealed] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [tip, setTip] = useState('')
  const [details, setDetails] = useState(false)
  const [flagged, setFlagged] = useState('')      // id отметки «Плохая карточка»
  const [accepted, setAccepted] = useState<{ event: AnswerEvent; feedback: Feedback } | null>(null)      // что было до «Засчитать»
  const [glow, setGlow] = useState(0)

  const input = useRef<HTMLInputElement>(null)
  const shownAt = useRef(new Date())
  const pending = useRef<AnswerEvent | null>(null)
  useBack(onExit)

  const typing = !!sentence && !feedback
  const cardKey = `${item?.id}.${attempt}`

  // Первая карточка: фокус внутри нажатия «Начать» ещё возможен, браузер это разрешает.
  useEffect(() => { shownAt.current = new Date(); if (typing) input.current?.focus({ preventScroll: true }) }, [cardKey])
  useEffect(() => { if (!item) finish() }, [])

  /** День засчитан сразу после последнего ответа, даже если «Дальше» так и не нажали. */
  function closed(s: State['session']): State {
    const h = state.home
    const home = h.doneToday ? h : {
      ...h, doneToday: true, streak: h.streak + 1, best: Math.max(h.best, h.streak + 1),
    }
    return { home, session: { ...s, done: true } }
  }

  function finish() {
    if (!latest.current.done) onChange(closed(latest.current))      // на экране итогов нужны ответы целиком
    onFinish()
  }

  // Высота меняется и сама: клавиатура выезжает не сразу. Пропуск, в который пишут, всегда на виду,
  // а если на крупном шрифте разбор не помещается над клавиатурой — убираем её.
  const stage = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const el = stage.current
    if (!el) return
    const fit = () => {
      if (!feedback) el.querySelector('.gap.active')?.scrollIntoView({ block: 'nearest' })
      else if (feedback.chosen) el.querySelector('.options .right')?.scrollIntoView({ block: 'nearest' })
      else if (el.scrollHeight > el.clientHeight + 6) input.current?.blur()
    }
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(el)
    return () => watch.disconnect()
  }, [feedback, active, tip, cardKey])

  const latest = useRef(session)
  latest.current = session

  /** Ответ уходит в историю сразу, а карточка меняется только по кнопке «Дальше». */
  function record(outcome: Outcome, passed: boolean, given: string | null, detail: unknown = null) {
    if (!item || !unit) return
    const now = new Date()
    const e: AnswerEvent = {
      id: api.uid(), session_id: session.id, item_id: item.id, type: item.type, unit_id: item.unit,
      sentence_id: sentence?.id ?? null, attempt,
      shown_at: shownAt.current.toISOString(), answered_at: now.toISOString(),
      duration_ms: Math.max(0, now.getTime() - shownAt.current.getTime()),
      outcome, passed, given, detail, content_version: unit.version,
      expected: sentence ? gaps.map(g => g.answers[0]).join(' … ') : item.type === 'recognize' ? unit.pick : null,
    }
    api.send({ kind: 'answer', ...e })
    keep(e)
    return e
  }

  /** На случай, если приложение закроют прямо на экране с ответом. */
  function keep(e: AnswerEvent) {
    const next = { ...session, events: [...session.events, e] }
    const last = !replay(next).queue.length
    if (last) api.done(session.id)
    api.remember(last ? closed(next) : { ...state, session: next })
    pending.current = e
  }

  /** Проверка увидела опечатку, а её нет: ответ становится верным и для памяти, и для истории.
      Повторное нажатие возвращает всё как было. */
  function accept() {
    if (accepted) {
      api.send({ kind: 'unaccept', id: api.uid(), event_id: accepted.event.id })
      keep(accepted.event)
      setFeedback(accepted.feedback)
      return setAccepted(null)
    }
    const e = pending.current
    if (!e || !feedback?.result) return
    setAccepted({ event: e, feedback })
    api.send({ kind: 'accept', id: api.uid(), event_id: e.id })
    keep({ ...e, outcome: 'correct', passed: true })
    show({ ...feedback, outcome: 'correct', passed: true,
      result: { outcome: 'correct', passed: true, verdicts: feedback.result.verdicts.map(() => 'correct') } })
  }

  function advance() {
    const e = pending.current
    if (!e) return
    pending.current = null
    const next = { ...session, events: [...session.events, e] }
    const after = replay(next)
    flushSync(() => {
      setValues([]); setActive(0); setRetry(null); setFirstTry(null); setRevealed(false)
      setFeedback(null); setTip(''); setFlagged(''); setAccepted(null)
      onChange({ ...state, session: next })
    })
    const type = after.queue[0]?.type
    if (type === 'recall' || type === 'aux') input.current?.focus({ preventScroll: true })
    else input.current?.blur()
    if (!after.queue.length) { latest.current = next; finish() }
  }

  function show(f: Feedback) {
    setFeedback(f); setTip('')
    if (f.passed) setGlow(g => g + 1)
    navigator.vibrate?.(f.passed ? 12 : [30, 40, 30])
  }

  function submit() {
    if (!item || !unit) return
    if (feedback) return advance()
    if (item.type === 'intro') { record('learned', true, null); return advance() }
    if (item.type === 'recognize') { if (!revealed) setRevealed(true); return }
    if (!sentence) return
    // Забыл переключить раскладку: ответом не считаем, поле просто качает головой.
    if (values.some(v => v && hasCyrillic(v))) {
      input.current?.animate([0, -7, 7, -4, 0].map(x => ({ transform: `translateX(${x}px)` })), 300)
      return
    }
    const empty = gaps.findIndex((_, i) => !values[i]?.trim())
    if (!values[active]?.trim()) return
    if (empty >= 0) { setActive(empty); return setTip('') }

    const verdict = judge(sentence, values, unit, { retried: retry, lastTypo: flow.typos[unit.id] })
    if ('retry' in verdict) {
      const { kind, gap } = verdict.retry
      setRetry(verdict.retry); setFirstTry({ values, kind }); setActive(gap)
      if (kind === 'syn') setValues(values.map((v, i) => (i === gap ? '' : v)))
      setTip(kind === 'form'
        ? (hasArticle(values[gap]) ? 'Без артикля' : 'Другая форма')
        : `А на «${gaps[gap].answers[0].slice(0, 1)}»?`)
      return
    }
    const r = verdict.result
    // Слово запоминаем отдельно от предлогов: по нему ловим повторяющиеся «опечатки».
    const given = r.outcome === 'typo' ? wordGiven(sentence, values) : values.map(v => v.trim()).join(' … ')
    record(r.outcome, r.passed, given, { values, verdicts: r.verdicts, firstTry, repeated: r.repeated })
    show({ outcome: r.outcome, passed: r.passed, result: r, values })
  }

  function giveUp() {
    if (!item || feedback) return
    const typed = values.some(v => v?.trim()) ? values.join(' … ') : null
    record('gaveup', false, typed, firstTry && { firstTry })
    show({ outcome: 'gaveup', passed: false, values: [] })
    if (item.type === 'recognize') setRevealed(true)
  }

  function choose(o: string) {
    if (feedback || !unit) return
    const ok = o === unit.pick
    const el = stage.current
    if (el) el.style.setProperty('--air', getComputedStyle(el, '::before').height)
    record(ok ? 'correct' : 'wrong', ok, o, { options })
    show({ outcome: ok ? 'correct' : 'wrong', passed: ok, values: [], chosen: o })
  }

  function flag() {
    if (!unit || !item) return
    if (flagged) {      // повторное нажатие снимает отметку
      api.send({ kind: 'unflag', id: api.uid(), flag_id: flagged })
      return setFlagged('')
    }
    const id = api.uid()
    setFlagged(id)
    api.send({
      kind: 'flag', id, unit_id: unit.id, sentence_id: sentence?.id ?? null, screen: item.type,
      given: pending.current?.given ?? null, outcome: feedback?.outcome ?? null,
      content_version: unit.version, at: new Date().toISOString(),
    })
  }

  // Настоящая клавиатура: Enter — главное действие, 1–4 — варианты.
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (details || e.target instanceof HTMLInputElement) return
      if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); submit() }
      const n = Number(e.key) - 1
      if (item?.type === 'recognize' && revealed && options[n]) choose(options[n])
    }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  })

  if (!item || !unit) return <main className="session" />
  const percent = (100 * (flow.done + (feedback?.passed && !item.again ? 1 : 0))) / flow.total
  const shown = Math.min(flow.total, flow.done + 1)

  const verdict = feedback && verdictOf(feedback, sentence)
  const about = <button type="button" className="link about" onClick={() => { input.current?.blur(); setDetails(true) }}><Icon name="help" size={20} /><u>О слове</u></button>

  return (
    <main className="session">
      <header className="bar">
        <button className="icon-btn" onClick={() => history.back()} aria-label="Прервать занятие"><Icon name="close" /></button>
        <div className="track" role="progressbar" aria-valuenow={flow.done} aria-valuemax={flow.total}>
          <i style={{ width: `${Math.max(2, percent)}%` }} key="fill" /><b key={glow} style={{ left: `${percent}%` }} className={glow ? 'spark' : ''} />
          <span>{shown} / {flow.total}</span>
          <span className="over" aria-hidden style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }}>{shown} / {flow.total}</span>
        </div>
      </header>

      <section ref={stage} className={`stage ${item.type}${feedback?.chosen ? ' held' : ''}`} key={cardKey}>
        {item.type === 'intro' && <>
          <UnitCard unit={unit} />
        </>}

        {item.type === 'recognize' && <>
          <h1 className="de head" lang="de">{unit.head}</h1>
          {unit.context && <p className="de context" lang="de">{unit.context}</p>}
          {revealed && (
            <ul className="options">
              {options.map(o => (
                <li key={o}><button disabled={!!feedback} onClick={() => choose(o)}
                  className={!feedback ? '' : o === unit.pick ? 'right' : o === feedback.chosen ? 'bad' : 'dim'}>{whole(o)}</button></li>
              ))}
            </ul>
          )}
          {feedback && !unit.context && <Example de={unit.examples[0].de} ru={unit.examples[0].ru} />}
        </>}

        {sentence && <Gapped sentence={sentence} values={values} active={typing ? active : -1} feedback={feedback}
          onPick={i => { setActive(i); input.current?.focus({ preventScroll: true }) }} />}
      </section>

      <form className={`dock ${feedback ? (feedback.passed ? 'ok' : 'no') : ''}`} onSubmit={e => { e.preventDefault(); submit() }}>
        {feedback && <div className="after" onMouseDown={keepFocus}>
          {verdict && <div className="tools">{verdict}{about}</div>}
          <div className="tools wrap">
            <button type="button" className="link flag" aria-pressed={!!flagged} onClick={flag}><Icon name={flagged ? 'check' : 'flag'} size={20} />Плохая карточка</button>
            {!verdict && about}
            {(accepted || disputable(feedback.result)) && <button type="button" className="link accept" aria-pressed={!!accepted} onClick={accept}>{accepted && <Icon name="check" size={20} />}Засчитать как верное</button>}
          </div>
        </div>}

        <div className={typing ? 'typing' : 'typing off'}>
          {tip && <p className="tip" role="status">{tip}</p>}
          <div className="entry">
          <input ref={input} className="field" lang="de" value={typing ? values[active] ?? '' : ''} readOnly={false}
            onChange={e => { if (typing) { setValues(Object.assign([...values], { [active]: e.target.value })); if (!retry) setTip('') } }}
            onKeyDown={e => {
              if (e.key === 'Backspace' && !values[active] && active > 0) { e.preventDefault(); setActive(active - 1) }
            }}
            aria-label="Твой ответ" aria-hidden={!typing} tabIndex={typing ? 0 : -1}
            enterKeyHint={typing && gaps.some((_, i) => i !== active && !values[i]?.trim()) ? 'next' : 'done'}
            maxLength={80} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" />
          {/* Одна кнопка: пока пусто — «Не помню», есть текст — дальше. */}
          {typing && (values[active]?.trim()
            ? <button className="btn primary" aria-label="Проверить" onMouseDown={keepFocus}><Icon name="arrow" size={28} /></button>
            : <button type="button" className="btn secondary" onMouseDown={keepFocus} onClick={giveUp}>Не помню</button>)}
          </div>
        </div>

        {!typing && <div className="actions" onMouseDown={keepFocus}>
          {feedback ? <button className="btn primary">Дальше</button> : item.type === 'intro' ? <>
            {!item.again && <button type="button" className="btn quiet" onClick={() => { record('known', true, null); advance() }}>Уже знаю</button>}
            <button className="btn primary">Дальше</button>
          </> : item.type === 'recognize' ? <>
            <button type="button" className="btn quiet" onClick={giveUp}>Не помню</button>
            {!revealed && <button className="btn primary">Проверить себя</button>}
          </> : null}
        </div>}
      </form>

      {details && <UnitSheet id={unit.id} unit={unit} onClose={() => setDetails(false)} />}
    </main>
  )
}

function Example({ de, ru }: { de: string; ru: string }) {
  return <p className="example"><span className="de" lang="de">{de}</span><span>{ru}</span></p>
}

/** Vorstellungsgespräch на крупном шрифте шире экрана: очень длинным словам разрешаем перенос. */
const breakable = (t: string) =>
  t.split(/(\p{L}{15,})/u).map((part, i) => (i % 2 ? <span key={i} className="long">{part}</span> : part))

/** «чего-либо» не рвём по дефису. */
const whole = (t: string) => t.split(/(\S+-\S+)/).map((part, i) => (i % 2 ? <span key={i}>{part}</span> : part))

function Gapped({ sentence, values, active, feedback, onPick }: {
  sentence: Sentence; values: string[]; active: number; feedback: Feedback | null; onPick: (i: number) => void
}) {
  let n = -1
  return <>
    <p className="de sentence" lang="de">
      {sentence.tokens.map((t, i) => {
        if (typeof t === 'string') return <span key={i}>{breakable(t)}</span>
        const g = ++n
        if (feedback) {
          const v = feedback.result?.verdicts[g]
          const near = v && ['typo', 'umlaut', 'close', 'form'].includes(v)
          const cls = v === 'correct' ? 'good' : near ? 'almost' : 'fixed'
          return <mark key={i} className={cls}>{near
            ? diff(t.answers[0], feedback.values[g]).map((d, k) => (d.miss ? <b key={k}>{d.ch}</b> : d.ch))
            : shownAnswer(t, feedback.values[g])}</mark>
        }
        const text = values[g]
        return (
          <button key={i} type="button" tabIndex={-1} className={`gap ${t.role} ${g === active ? 'active' : ''} ${text ? 'filled' : ''}`}
            onMouseDown={keepFocus} onClick={() => onPick(g)} aria-label={`Пропуск ${g + 1}`}>{text || '\u00a0'}</button>
        )
      })}
    </p>
    {feedback ? <p className="translation">{sentence.ru}</p> : <p className="hint">{sentence.hint}</p>}
  </>
}

/** Правильное слово уже стоит в предложении. Здесь только то, что было введено, и, если нужно, одно слово почему. */
function verdictOf(f: Feedback, sentence?: Sentence) {
  const v = f.result?.verdicts ?? []
  const given = sentence ? gapsOf(sentence).flatMap((_, i) => (v[i] && v[i] !== 'correct' ? [f.values[i].trim()] : [])) : []
  const why = f.result?.repeated ? 'снова та же опечатка'
    : v.includes('umlaut') ? 'умлаут'
    : f.outcome === 'typo' ? 'опечатка'
    : f.outcome === 'form' && !f.passed ? 'другая форма'
    : f.passed ? 'Верно' : ''
  if (!given.length && !why) return null
  return <p className="verdict" role="status">{given.map(g => <s key={g} className="de" lang="de">{g}</s>)}{why && <span>{why}</span>}</p>
}
