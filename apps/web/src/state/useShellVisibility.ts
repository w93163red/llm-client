import { useCallback, useState } from 'react'
import { useLayout } from './layout.tsx'

export interface ShellVisibility {
  readonly sidebarOpen: boolean
  readonly panelOpen: boolean
  readonly setSidebarOpen: (open: boolean) => void
  readonly setPanelOpen: (open: boolean) => void
  readonly dismissSidebarOverlay: () => void
  readonly sidebarDocked: () => void
}

export function useShellVisibility(): ShellVisibility {
  const { shown, saveShown } = useLayout()
  const [dismissed, setDismissed] = useState(false)
  const sidebarWished = shown.sidebar ?? true
  const panelOpen = shown.panel ?? true

  const setSidebarOpen = useCallback((open: boolean) => {
    setDismissed(false)
    saveShown('sidebar', open)
  }, [saveShown])
  const setPanelOpen = useCallback((open: boolean) => { saveShown('panel', open) }, [saveShown])
  const dismissSidebarOverlay = useCallback(() => { setDismissed(true) }, [])
  const sidebarDocked = useCallback(() => { setDismissed(false) }, [])

  return { sidebarOpen: sidebarWished && !dismissed, panelOpen, setSidebarOpen, setPanelOpen, dismissSidebarOverlay, sidebarDocked }
}
