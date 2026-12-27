import { createRoot } from 'react-dom/client'
import '@fontsource-variable/onest'
import '@fontsource-variable/literata'
import './style.css'
import { App } from './App'

createRoot(document.getElementById('root')!).render(<App />)

if ('serviceWorker' in navigator && import.meta.env.PROD)
  addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'))

// Высота видимой части экрана с учётом клавиатуры (iOS сам её не сообщает).
const vv = window.visualViewport
const fit = () => {
  const root = document.documentElement.style
  root.setProperty('--vh', `${vv?.height ?? innerHeight}px`)
  root.setProperty('--vt', `${vv?.offsetTop ?? 0}px`)
  // При открытой клавиатуре нижний безопасный отступ не нужен: его занимает сама клавиатура.
  const keyboard = !!vv && document.documentElement.clientHeight - vv.height > 150
  document.documentElement.classList.toggle('kb', keyboard)
  if (keyboard) root.setProperty('--kb', '0px')
  else root.removeProperty('--kb')
}
vv?.addEventListener('resize', fit)
vv?.addEventListener('scroll', fit)
fit()
