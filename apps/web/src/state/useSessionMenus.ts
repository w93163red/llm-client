import { useCallback, useMemo, useState } from 'react'
import type { SessionView } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { copyText } from '../lib/clipboard.ts'
import { messageEntries, sessionEntries } from '../menu/builders.ts'
import type { MenuDeps } from '../menu/builders.ts'
import type { SessionMenus } from './session-menus.tsx'

export type SessionDialogState =
  | { readonly kind: 'rename'; readonly session: SessionView }
  | { readonly kind: 'ask'; readonly from: SessionView; readonly prompt: string }
  | { readonly kind: 'message'; readonly from: SessionView; readonly to: readonly SessionView[]; readonly text: string }

export interface SessionMenusOptions {
  readonly api: Api
  readonly sessions: readonly SessionView[]
  readonly selected: SessionView | null
  readonly commsEnabled: boolean
  readonly select: (id: string) => void
  readonly refresh: () => Promise<void>
  readonly requestDelete: (session: SessionView) => void
  readonly quote: (text: string) => void
  readonly showTab: (key: string) => void
  readonly onTalked: () => void
}

export interface SessionMenusState {
  readonly menus: SessionMenus
  readonly dialog: SessionDialogState | null
  readonly closeDialog: () => void
  readonly renamed: () => void
  readonly asked: (from: SessionView) => void
  readonly sent: (from: SessionView) => void
}

export const TASKS_TAB = 'agent-comms/tasks'
export const MESSAGES_TAB = 'agent-comms/messages'

export function useSessionMenus(options: SessionMenusOptions): SessionMenusState {
  const { api, sessions, selected, commsEnabled, select, refresh, requestDelete, quote, showTab, onTalked } = options
  const [dialog, setDialog] = useState<SessionDialogState | null>(null)
  const closeDialog = useCallback(() => { setDialog(null) }, [])

  const deps = useMemo<MenuDeps>(
    () => ({
      sessions,
      commsEnabled,
      open: select,
      rename: (session) => { setDialog({ kind: 'rename', session }) },
      copy: (text) => { void copyText(text) },
      stop: (session) => { void api.cancel(session.id).then(refresh) },
      remove: requestDelete,
      ask: (from, prompt) => { setDialog({ kind: 'ask', from, prompt }) },
      message: (from, to, text) => { setDialog({ kind: 'message', from, to, text }) },
      quote,
    }),
    [api, sessions, commsEnabled, select, refresh, requestDelete, quote],
  )

  const menus = useMemo<SessionMenus>(
    () => ({
      forSession: (session) => sessionEntries(session, deps),
      forMessage: (target) => messageEntries(target, selected, deps),
    }),
    [deps, selected],
  )

  const renamed = useCallback(() => {
    setDialog(null)
    void refresh()
  }, [refresh])
  const asked = useCallback((from: SessionView) => {
    setDialog(null)
    select(from.id)
    showTab(TASKS_TAB)
    onTalked()
    void refresh()
  }, [select, showTab, onTalked, refresh])
  const sent = useCallback((from: SessionView) => {
    setDialog(null)
    select(from.id)
    showTab(MESSAGES_TAB)
    onTalked()
    void refresh()
  }, [select, showTab, onTalked, refresh])

  return { menus, dialog, closeDialog, renamed, asked, sent }
}
