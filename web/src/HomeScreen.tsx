import { useState } from 'react'
import { replay } from './flow'
import { Landscape } from './Landscape'
import type { State } from './types'
import { plural } from './ui'

function MoreButton({ onMore, className }: { onMore: () => Promise<void>; className: string }) {
  const [s, set] = useState<'idle' | 'busy' | 'failed'>('idle')
  return (
    <button className={'btn ' + className} disabled={s === 'busy'}
      onClick={() => { set('busy'); onMore().catch(() => set('failed')) }}>
      {s === 'failed' ? 'Нет связи' : 'Ещё немного'}
    </button>
  )
}

export function HomeScreen({ state, onStart, onWords, onMore }: {
  state: State; onStart: () => void; onWords: () => void; onMore: () => Promise<void>
}) {
  const { home, session } = state
  const flow = replay(session)
  const finished = session.done || flow.queue.length === 0
  const fresh = flow.queue.filter(i => i.type === 'intro' && !i.again).length
  const reviews = flow.queue.filter(i => i.type !== 'intro' && !i.fresh).length
  const clarity = finished ? 1 : 0.12 + 0.8 * (flow.total ? flow.done / flow.total : 0)
  const what = [
    fresh && `${fresh} ${plural(fresh, 'новое слово', 'новых слова', 'новых слов')}`,
    reviews && `${reviews} ${plural(reviews, 'повторение', 'повторения', 'повторений')}`,
  ].filter(Boolean).join(' и ')

  return (
    <main className="home">
      <Landscape clarity={clarity} />
      {home.streak > 0 && <p className="streak">🔥 {home.streak} {plural(home.streak, 'день', 'дня', 'дней')} подряд</p>}
      <section className="panel">
        <h1>{finished ? 'На сегодня всё!' : what || 'Осталось чуть-чуть'}</h1>
        {finished
          ? <div className="pair">
              {home.more !== false && <MoreButton onMore={onMore} className="plain" />}
              <button className="btn plain" onClick={onWords}>Статистика</button>
            </div>
          : <>
              <button className="btn primary big" onClick={onStart}>{session.events.length ? 'Продолжить' : 'Начать'}</button>
              {home.words > 0 && <button className="btn text" onClick={onWords}>Статистика</button>}
            </>}
      </section>
    </main>
  )
}
