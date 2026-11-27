import { createContext, useContext } from 'react'
import type { ButtonHTMLAttributes, ComponentType, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { AgentId, LayoutId } from '@mishu/protocol'

export { DESIGN_TOKENS, token } from './tokens.ts'
export type { DesignToken } from './tokens.ts'

export interface ViewProps {
  readonly sessionId?: string
}

export interface PluginClient {
  readonly views: Readonly<Record<string, ComponentType<ViewProps>>>
}

export class ClientApiError extends Error {
  readonly status: number
  readonly code: string | null

  constructor(message: string, status: number, code: string | null) {
    super(message)
    this.name = 'ClientApiError'
    this.status = status
    this.code = code
  }
}

export interface ClientApi {
  get(path: string): Promise<unknown>
  post(path: string, body?: unknown): Promise<unknown>
  upload(path: string, body: Blob): Promise<unknown>
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly tone?: 'default' | 'primary' | 'danger'
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  readonly icon: LucideIcon
  readonly label: string
  readonly size?: 'md' | 'sm'
  readonly active?: boolean
}

export type InputProps = InputHTMLAttributes<HTMLInputElement>

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement>

export interface DisclosureProps {
  readonly icon: LucideIcon
  readonly title: string
  readonly summary?: ReactNode
  readonly meta?: ReactNode
  readonly end?: ReactNode
  readonly open: boolean
  readonly onToggle: () => void
  readonly tone?: 'running' | 'stopped' | 'error' | undefined
  readonly expandable: boolean
  readonly testId?: string
  readonly status?: string
  readonly children?: ReactNode
}

export type DotKind = 'ongoing' | 'warn' | 'error' | 'done' | 'idle'

/** The panes a plugin page may declare. The host owns the size, the handle and where the size is saved. */
export type PluginPaneId = Extract<LayoutId, 'paperRuns'>

/** The column sets its width through `--pane-w`. A page that stacks it in a narrow layout overrides `width` on its own class and hides `[data-resize-id]` inside it. */
export interface PaneProps {
  readonly id: PluginPaneId
  readonly className?: string | undefined
  readonly children?: ReactNode
}

export interface ClientUi {
  readonly Button: ComponentType<ButtonProps>
  readonly IconButton: ComponentType<IconButtonProps>
  readonly Input: ComponentType<InputProps>
  readonly Select: ComponentType<SelectProps>
  readonly Disclosure: ComponentType<DisclosureProps>
  readonly AgentTile: ComponentType<{ readonly agent: AgentId; readonly size?: 'sm' | 'md'; readonly className?: string }>
  readonly StateDot: ComponentType<{ readonly kind: DotKind }>
  readonly Markdown: ComponentType<{ readonly text: string; readonly streaming: boolean }>
  readonly Pane: ComponentType<PaneProps>
}

export interface ClientHost {
  readonly api: ClientApi
  readonly ui: ClientUi
  readonly sessionHref: (sessionId: string) => string
}

export const ClientHostContext = createContext<ClientHost | null>(null)

export function useHost(): ClientHost {
  const host = useContext(ClientHostContext)
  if (host === null) throw new Error('useHost needs the Mishu plugin host above it. A plugin view runs only inside the app.')
  return host
}
