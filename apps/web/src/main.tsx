import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { selectApi } from './api/index.ts'
import { App } from './components/App.tsx'
import { installTitlebar } from './lib/titlebar.ts'

installTitlebar()
const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App api={selectApi()} />
    </StrictMode>,
  )
}
