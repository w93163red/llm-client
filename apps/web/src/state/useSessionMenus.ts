import { useCallback, useMemo, useState } from 'react'
import type { AgentId, SessionView } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { copyText } from '../lib/clipboard.ts'
import { folderEntries, messageEntries, sessionEntries } from '../menu/builders.ts'
import type { MenuDeps } from '../menu/builders.ts'
import type { BranchMenuActions } from './useBranching.ts'
import type { SessionMenus } from './session-menus.tsx'

export type SessionDialogState =
  | { readonly kind: 'rename'; readonly session: SessionView }
  | { readonly kind: 'ask'; readonly from: SessionView; readonly prompt: string }
  | { readonly kind: 'message'; readonly from: SessionView; readonly to: readonly SessionView[]; readonly text: string }
  | { readonly kind: 'import'; readonly cwd: string; readonly agent: AgentId | undefined }
  | { readonly kind: 'copy-failed'; readonly text: string }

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
  readonly branching: BranchMenuActions
}

export interface SessionMenusState {
  readonly menus: SessionMenus
  readonly dialog: SessionDialogState | null
  readonly closeDialog: () => void
  readonly renamed: () => void
  readonly talked: (from: SessionView, tab: string) => void
  readonly imported: (sessionId: string) => void
  readonly copy: (text: string) => void
}

export const TASKS_TAB = 'agent-comms/tasks'
export const MESSAGES_TAB = 'agent-comms/messages'

export function useSessionMenus(options: SessionMenusOptions): SessionMenusState {
  const { api, sessions, selected, commsEnabled, select, refresh, requestDelete, quote, showTab, onTalked, branching } = options
  const [dialog, setDialog] = useState<SessionDialogState | null>(null)
  const closeDialog = useCallback(() => { setDialog(null) }, [])

  const deps = useMemo<MenuDeps>(
    () => ({
      sessions,
      commsEnabled,
      open: select,
      rename: (session) => { setDialog({ kind: 'rename', session }) },
      copy: (text) => { copyText(text).catch(() => { setDialog({ kind: 'copy-failed', text }) }) },
      stop: (session) => { void api.cancel(session.id).then(refresh) },
      remove: requestDelete,
      ask: (from, prompt) => { setDialog({ kind: 'ask', from, prompt }) },
      message: (from, to, text) => { setDialog({ kind: 'message', from, to, text }) },
      quote,
      importFrom: (cwd) => {
        const newest = sessions.filter((session) => session.cwd === cwd).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
        setDialog({ kind: 'import', cwd, agent: newest?.agent })
      },
      ...branching,
    }),
    [api, sessions, commsEnabled, select, refresh, requestDelete, quote, branching],
  )

  const menus = useMemo<SessionMenus>(
    () => ({
      forSession: (session) => sessionEntries(session, deps),
      forMessage: (target) => messageEntries(target, selected, deps),
      forFolder: (cwd) => folderEntries(cwd, deps),
    }),
    [deps, selected],
  )

  const renamed = useCallback(() => {
    setDialog(null)
    void refresh()
  }, [refresh])
  const talked = useCallback((from: SessionView, tab: string) => {
    setDialog(null)
    select(from.id)
    showTab(tab)
    onTalked()
    void refresh()
  }, [select, showTab, onTalked, refresh])

  const imported = useCallback((sessionId: string) => {
    setDialog(null)
    void refresh().then(() => { select(sessionId) })
  }, [select, refresh])

  return { menus, dialog, closeDialog, renamed, talked, imported, copy: deps.copy }
}
