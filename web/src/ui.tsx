import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'

/** Мини-разметка контента: *немецкий*, **выделение**. Немецкий набран своим шрифтом. */
export function Rich({ text }: { text: string }) {
  return text.split('\n').map((line, n) => <p key={n}>{inline(line)}</p>)
}

export function inline(text: string): ReactNode[] {
  let de = false, strong = false
  return text.split(/(\*\*|\*)/).map((part, i) => {
    if (part === '**') { strong = !strong; return null }
    if (part === '*') { de = !de; return null }
    if (!part) return null
    const body = strong ? <b>{part}</b> : part
    return de ? <span key={i} className="de" lang="de">{body}</span> : <Fragment key={i}>{body}</Fragment>
  })
}

const PATHS = {
  close: 'M6 6l12 12M18 6L6 18',
  flag: 'M6 21V4m0 1c4-3 7 2 12-1v9c-5 3-8-2-12 1',
  check: 'M5 12.5l4.5 4.5L19 7',
  arrow: 'M5 12h14m-6-6l6 6-6 6',
  help: 'M12 2.8a9.2 9.2 0 1 0 0 18.4a9.2 9.2 0 1 0 0-18.4M9.4 9.4a2.7 2.7 0 1 1 4 2.5c-.9.5-1.4 1-1.4 2M12 17v.01',
  back: 'M19 12H5m6-6l-6 6 6 6',
}
export function Icon({ name, size = 24 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
  )
}

export function plural(n: number, one: string, few: string, many: string) {
  const a = n % 100, b = n % 10
  return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many
}

export function CountUp({ to, ms = 900 }: { to: number; ms?: number }) {
  const [n, set] = useState(0)
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { set(to); return }
    const t0 = performance.now()
    let raf = requestAnimationFrame(function tick(t) {
      const k = Math.min(1, (t - t0) / ms)
      set(Math.round(to * (1 - (1 - k) ** 3)))
      if (k < 1) raf = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(raf)
  }, [to, ms])
  return <>{n}</>
}

/** Лист снизу. Закрывается фоном, кнопкой, Esc и системной кнопкой «Назад». */
export function Sheet({ onClose, children, label }: { onClose: () => void; children: ReactNode; label: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useBack(onClose)
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} className="sheet" aria-label={label}
      onCancel={e => { e.preventDefault(); history.back() }}
      onClick={e => { if (e.target === ref.current) history.back() }}>
      <div className="sheet-body" tabIndex={-1} autoFocus>
        <button className="icon-btn sheet-close" onClick={() => history.back()} aria-label="Закрыть"><Icon name="close" /></button>
        {children}
      </div>
    </dialog>
  )
}

/** Пока компонент на экране, системная кнопка «Назад» вызывает onBack, а не закрывает приложение. */
const stack: (() => void)[] = []
addEventListener('popstate', () => stack.pop()?.())
export function useBack(onBack: () => void) {
  const cb = useRef(onBack)
  cb.current = onBack
  useEffect(() => {
    const entry = () => cb.current()
    history.pushState({ klar: stack.length + 1 }, '')
    stack.push(entry)
    return () => {
      const i = stack.indexOf(entry)
      if (i >= 0) stack.splice(i, 1)
    }
  }, [])
}
