import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App'
import { applyTheme, getStoredTheme } from './lib/theme'

applyTheme(getStoredTheme())

declare global {
  interface Window {
    __tttShowError?: (msg: string) => void
  }
}

// eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- index.html always has a #root element
const root = createRoot(document.getElementById('root')!, {
  // Without this an uncaught render error unmounts everything and leaves a blank window.
  onUncaughtError: (err, info) => {
    const e = err as Error
    // eslint-disable-next-line no-console -- deliberate: last-resort log of uncaught render errors
    console.error(err, info.componentStack)
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- err may be a non-Error (e.g. a thrown null) at runtime
    queueMicrotask(() => window.__tttShowError?.(`${e?.stack ?? String(err)}\n${info.componentStack ?? ''}`))
  }
})
root.render(
  <StrictMode>
    <App />
  </StrictMode>
)
