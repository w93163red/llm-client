import { createContext, useContext } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import type { SessionView } from '@mishu/protocol'
import type { MessageTarget } from '../menu/builders.ts'
import type { MenuEntry } from '../menu/entries.ts'
import { useMenuOpener } from '../menu/MenuProvider.tsx'

export interface SessionMenus {
  readonly forSession: (session: SessionView) => MenuEntry[]
  readonly forMessage: (target: MessageTarget) => MenuEntry[]
  readonly forFolder: (cwd: string) => MenuEntry[]
}

const SessionMenusContext = createContext<SessionMenus | null>(null)

export const SessionMenusProvider = SessionMenusContext.Provider

export interface SurfaceMenus {
  readonly onSession: (event: ReactMouseEvent, session: SessionView) => void
  readonly onMessage: (event: ReactMouseEvent, target: MessageTarget) => void
  readonly onFolder: (event: ReactMouseEvent, cwd: string, label: string) => void
}

export function useSurfaceMenus(): SurfaceMenus {
  const menus = useContext(SessionMenusContext)
  const { open } = useMenuOpener()
  return {
    onSession: (event, session) => {
      if (menus !== null) open(event, session.title, menus.forSession(session))
    },
    onMessage: (event, target) => {
      if (menus !== null) open(event, 'Message', menus.forMessage(target))
    },
    onFolder: (event, cwd, label) => {
      if (menus !== null) open(event, label, menus.forFolder(cwd))
    },
  }
}
