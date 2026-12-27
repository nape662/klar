import { useEffect, useState } from 'react'
import * as api from './api'
import type { Level, WordRow } from './types'
import { Icon, useBack } from './ui'
import { UnitSheet } from './UnitCard'

const GROUPS: { level: Level; title: string }[] = [
  { level: 'fog', title: 'В тумане' },
  { level: 'haze', title: 'Проясняется' },
  { level: 'clear', title: 'Ясно' },
]

export function Words({ onBack }: { onBack: () => void }) {
  const [data, set] = useState<{ words: WordRow[]; left: number } | null>(null)
  const [failed, fail] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  useBack(onBack)
  useEffect(() => { api.words().then(set, () => fail(true)) }, [])
  return (
    <main className="words">
      <header>
        <button className="icon-btn" onClick={() => history.back()} aria-label="Назад"><Icon name="back" /></button>
        <h1>Статистика</h1>
      </header>
      {failed && <p className="note">Нет связи</p>}
      {data && GROUPS.map(g => {
        const list = data.words.filter(w => w.level === g.level)
        return list.length > 0 && (
          <section key={g.level} className={g.level}>
            <h2>{g.title}: {list.length}</h2>
            <ul>
              {list.map(w => (
                <li key={w.id}><button onClick={() => setOpen(w.id)}>
                  <span className="de" lang="de">{w.head}</span><span>{w.ru}</span>
                </button></li>
              ))}
            </ul>
          </section>
        )
      })}
      {data && <a className="note" href="/images/authors.html" target="_blank">Авторы фото</a>}
      {open && <UnitSheet id={open} onClose={() => setOpen(null)} />}
    </main>
  )
}
