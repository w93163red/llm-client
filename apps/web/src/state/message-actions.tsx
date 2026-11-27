import { createContext, useContext } from 'react'
import type { BranchPreviewResponse, SessionView } from '@mishu/protocol'
import type { RetryPoint } from '../sessions/branches.ts'

export interface MessageActions {
  readonly session: SessionView
  readonly sessions: readonly SessionView[]
  readonly blocked: string | undefined
  readonly editing: string | null
  readonly copy: (text: string) => void
  readonly startEdit: (userId: string) => void
  readonly cancelEdit: () => void
  readonly submitEdit: (userId: string, text: string, restoreFiles: boolean) => Promise<void>
  readonly rewind: (user: { readonly id: string; readonly snapshot: boolean }) => void
  readonly retry: (point: RetryPoint) => void
  readonly open: (id: string) => void
  readonly preview: (userId: string) => Promise<BranchPreviewResponse>
  readonly undoFiles: () => Promise<void>
}

const MessageActionsContext = createContext<MessageActions | null>(null)

export const MessageActionsProvider = MessageActionsContext.Provider

export function useMessageActions(): MessageActions | null {
  return useContext(MessageActionsContext)
}
