import { useEffect, useState } from 'react'
import { useHost } from '@mishu/plugin-client'
import type { PluginClient, ViewProps } from '@mishu/plugin-client'

const MARKER = 'verify-ui-demo-marker'

interface Counters { mounts: number; unmounts: number }
const counters = (): Counters => {
  const holder = window as unknown as { __vud?: Counters }
  holder.__vud ??= { mounts: 0, unmounts: 0 }
  return holder.__vud
}

function track() {
  useEffect(() => {
    counters().mounts += 1
    return () => { counters().unmounts += 1 }
  }, [])
}

function Page() {
  const { api, ui } = useHost()
  const [agents, setAgents] = useState('loading agents')
  track()
  useEffect(() => {
    api.get('/api/agents').then((value) => { setAgents(`${String((value as { agents: unknown[] }).agents.length)} agents`) }, () => { setAgents('the call failed') })
  }, [api])
  return (
    <section data-testid="vud-page" data-marker={MARKER} style={{ padding: 24 }}>
      <h1>Demo plugin page</h1>
      <p data-testid="vud-agents">{agents}</p>
      <ui.Button tone="primary">A button from the app</ui.Button>
    </section>
  )
}

function Tab({ sessionId }: ViewProps) {
  track()
  return <p data-testid="vud-tab" style={{ padding: 16 }}>{`Demo tab for ${sessionId ?? 'no session'}`}</p>
}

function Settings() {
  track()
  return <p data-testid="vud-settings">Demo settings page</p>
}

function Broken(): never {
  throw new Error('the demo view is broken on purpose')
}

export default { views: { demo: Page, tab: Tab, settings: Settings, broken: Broken } } satisfies PluginClient
