import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import AppwriteApp from './AppwriteApp.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppwriteApp />
  </StrictMode>,
)

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js')
  })
}
