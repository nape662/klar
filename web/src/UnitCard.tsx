import { useEffect, useState } from 'react'
import * as api from './api'
import type { Unit } from './types'
import { inline, Rich, Sheet } from './ui'

/** Карточка слова. При знакомстве — главное; по кнопке «О слове» и в списке слов — вся статья. */
export function UnitCard({ unit: u, full }: { unit: Unit; full?: boolean }) {
  return (
    <article className="unit">
      {u.image && (
        <figure className="photo">
          <img src={u.image.src} alt="" width="900" height="600" />
        </figure>
      )}
      <h1 className="de head" lang="de">{u.head}</h1>
      {u.gov && <p className="gov">{inline(u.gov)}</p>}
      <p className="meaning">{u.ru}</p>
      <div className="explain"><Rich text={u.explain} /></div>
      <ul className="examples">
        {u.examples.map(e => <li key={e.de}><span className="de" lang="de">{e.de}</span><span>{e.ru}</span></li>)}
      </ul>
      {[u.formsLine, u.parts, u.mnemonic].map((t, i) => t && <p key={i} className="aside">{inline(t)}</p>)}
      {full && <ul className="examples">
        {u.sentences.map(s => <li key={s.id}>
          <span className="de" lang="de">{s.tokens.map((t, i) => typeof t === 'string' ? t : <b key={i}>{t.answers[0]}</b>)}</span>
          <span>{s.ru}</span>
        </li>)}
      </ul>}
    </article>
  )
}

export function UnitSheet({ id, unit, onClose }: { id: string; unit?: Unit; onClose: () => void }) {
  const [u, set] = useState(unit)
  const [failed, fail] = useState(false)
  useEffect(() => { if (!unit) api.unit(id).then(set, () => fail(true)) }, [id, unit])
  return (
    <Sheet onClose={onClose} label={u?.head ?? 'Слово'}>
      {u ? <UnitCard unit={u} full /> : <p className="note">{failed && 'Нет связи'}</p>}
    </Sheet>
  )
}
