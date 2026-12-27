import { useState } from 'react'
import * as api from './api'
import { Landscape } from './Landscape'

export function Login({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <main className="home">
      <Landscape clarity={0.15} />
      <form className="panel" onSubmit={async e => {
        e.preventDefault()
        setBusy(true); setError('')
        try { await api.login(code); onDone() }
        catch (e) { setError(e instanceof api.Offline ? 'Нет связи' : (e as Error).message) }
        finally { setBusy(false) }
      }}>
        <h1><label htmlFor="code">Код для входа</label></h1>
        <input id="code" className="field" value={code} onChange={e => setCode(e.target.value)} autoFocus
          autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary" disabled={busy || !code.trim()}>Войти</button>
      </form>
    </main>
  )
}
