import { useEffect, useState } from 'react'
import { summary } from './flow'
import { Landscape } from './Landscape'
import type { State } from './types'
import { CountUp, plural, useBack } from './ui'

export function Finish({ state, onHome }: { state: State; onHome: () => void }) {
  const [clarity, setClarity] = useState(0.3)
  useEffect(() => { const t = setTimeout(() => setClarity(1), 150); return () => clearTimeout(t) }, [])
  useBack(onHome)
  const { home, session } = state
  const s = summary(session.events)
  return (
    <main className="home finish">
      <Landscape clarity={clarity} />
      <section className="panel">
        <h1>На сегодня всё!</h1>
        <dl className="stats">
          {home.streak > 0 && <div><dt>{plural(home.streak, 'день', 'дня', 'дней')} подряд</dt><dd>🔥 <CountUp to={home.streak} /></dd></div>}
          {s.fresh > 0 && <div><dt>{plural(s.fresh, 'новое слово', 'новых слова', 'новых слов')}</dt><dd><CountUp to={s.fresh} /></dd></div>}
          {s.accuracy !== null && <div><dt>верно</dt><dd><CountUp to={s.accuracy} />%</dd></div>}
          <div><dt>{plural(s.minutes, 'минута', 'минуты', 'минут')}</dt><dd><CountUp to={s.minutes} /></dd></div>
        </dl>
        <button className="btn primary big" onClick={() => history.back()}>Готово</button>
      </section>
    </main>
  )
}
