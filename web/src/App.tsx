import { useCallback, useEffect, useState } from 'react'
import * as api from './api'
import { Finish } from './Finish'
import { HomeScreen } from './HomeScreen'
import { Login } from './Login'
import { SessionScreen } from './SessionScreen'
import type { State } from './types'
import { Words } from './Words'

type Screen = 'home' | 'session' | 'finish' | 'words'

export function App() {
  const [state, setState] = useState<State | null>(null)
  const [screen, setScreen] = useState<Screen>('home')
  const [problem, setProblem] = useState<'login' | 'offline' | null>(null)

  const refresh = useCallback(async () => {
    // Ссылка-приглашение /#k=код. Код остаётся в адресе: iPhone запоминает адрес страницы
    // при добавлении на экран «Домой», и приложение оттуда входит само.
    const key = new URLSearchParams(location.hash.slice(1)).get('k')
    const load = async () => { setState((await api.load()).state); setProblem(null) }
    try {
      await load().catch(async e => {
        if (!key || !(e instanceof api.Unauthorized)) throw e
        await api.login(key).catch(e => { throw e instanceof api.Offline ? e : new api.Unauthorized() })
        await load()
      })
    } catch (e) {
      setProblem(e instanceof api.Unauthorized ? 'login' : 'offline')
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  // Телефон достали из кармана на следующий день — нужно новое занятие, а не вчерашнее.
  useEffect(() => {
    let hidden = 0
    const f = () => {
      if (document.hidden) hidden = Date.now()
      else if (screen === 'home' && Date.now() - hidden > 60_000) void refresh()
    }
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [screen, refresh])

  if (problem === 'login') return <Login onDone={refresh} />
  if (!state) return problem ? (
    <main className="center">
      <h1>Нет связи</h1>
      <button className="btn primary" onClick={refresh}>Ещё раз</button>
    </main>
  ) : <main className="center" aria-busy="true" />

  const goHome = () => { setScreen('home'); void refresh() }
  switch (screen) {
    case 'session':
      return <SessionScreen key={state.session.id} state={state} onChange={setState} onExit={goHome}
        onFinish={() => setScreen('finish')} />
    case 'finish':
      return <Finish state={state} onHome={goHome} />
    case 'words':
      return <Words onBack={() => setScreen('home')} />
    default:
      return <HomeScreen state={state} onStart={() => setScreen('session')} onWords={() => setScreen('words')}
        onMore={async () => { setState(await api.more()); setScreen('session') }} />
  }
}
