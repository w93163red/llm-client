import { Component, Suspense, useState } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { messageOf } from '@mishu/protocol'
import { usePluginClients } from './PluginClients.tsx'
import styles from './PluginView.module.css'

interface Failure {
  readonly plugin: string
  readonly view: string
  readonly onRetry: () => void
  readonly children: ReactNode
}

class Isolate extends Component<Failure, { error: unknown }> {
  override state: { error: unknown } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('the view threw nothing') }
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`The ${this.props.plugin} view ${this.props.view} failed`, error, info.componentStack)
  }

  override render() {
    if (this.state.error === null) return this.props.children
    return (
      <div className={styles['failed']} role="alert" data-testid="plugin-view-error" data-plugin={this.props.plugin} data-view={this.props.view}>
        <strong>{`The ${this.props.plugin} view failed to load`}</strong>
        <code>{messageOf(this.state.error)}</code>
        <button type="button" className={styles['retry']} onClick={this.props.onRetry}>Try again</button>
      </div>
    )
  }
}

export function PluginView({ plugin, view, sessionId }: { plugin: string; view: string; sessionId?: string }) {
  const clients = usePluginClients()
  const [attempt, setAttempt] = useState(0)
  const View = clients.view(plugin, view)
  const retry = () => {
    clients.forget(plugin, view)
    setAttempt((count) => count + 1)
  }
  return (
    <Isolate key={`${plugin}/${view}#${String(attempt)}`} plugin={plugin} view={view} onRetry={retry}>
      <Suspense fallback={<div className={styles['loading']} data-testid="plugin-view-loading">Loading</div>}>
        <View {...(sessionId === undefined ? {} : { sessionId })} />
      </Suspense>
    </Isolate>
  )
}
