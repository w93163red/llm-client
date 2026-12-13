import { Component, Suspense, useState } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { messageOf } from '@mishu/protocol'
import { usePluginClients } from './PluginClients.tsx'
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert.tsx'
import { Button } from '../components/ui/button.tsx'
import { Empty } from '../components/ui/empty.tsx'
import { Spinner } from '../components/ui/spinner.tsx'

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
      <Alert variant="destructive" className="m-4 w-auto items-start gap-1.5 rounded-(--r-md) border-0 bg-(--error-tertiary) text-[13px] leading-5" data-testid="plugin-view-error" data-plugin={this.props.plugin} data-view={this.props.view}>
        <AlertTitle>{`The ${this.props.plugin} view failed to load`}</AlertTitle>
        <AlertDescription className="font-mono text-xs leading-[18px] text-inherit [overflow-wrap:anywhere]">{messageOf(this.state.error)}</AlertDescription>
        <Button variant="outline" size="sm" className="mt-1 rounded-(--r-sm) text-xs" onClick={this.props.onRetry}>Try again</Button>
      </Alert>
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
      <Suspense fallback={<Empty className="p-6 text-[13px] text-muted-foreground" data-testid="plugin-view-loading"><Spinner />Loading</Empty>}>
        <View {...(sessionId === undefined ? {} : { sessionId })} />
      </Suspense>
    </Isolate>
  )
}
