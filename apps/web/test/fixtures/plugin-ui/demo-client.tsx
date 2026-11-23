import { useEffect, useState } from 'react'
import { ClientApiError, token, useHost } from '@mishu/plugin-client'
import type { PluginClient, ViewProps } from '@mishu/plugin-client'

export const lifecycle: string[] = []

function useLifecycle(name: string) {
  useEffect(() => {
    lifecycle.push(`mount ${name}`)
    return () => { lifecycle.push(`unmount ${name}`) }
  }, [name])
}

function Page() {
  const { api, ui } = useHost()
  const [greeting, setGreeting] = useState('waiting')
  const [clicks, setClicks] = useState(0)
  useLifecycle('page')
  useEffect(() => {
    api.get('/api/demo/hello').then((value) => { setGreeting(String((value as { greeting: string }).greeting)) }, (error: unknown) => {
      setGreeting(error instanceof ClientApiError ? `error ${String(error.status)}` : 'other error')
    })
  }, [api])
  return (
    <section data-testid="demo-page" style={{ color: token('--label-primary') }}>
      <h1>Demo page</h1>
      <p data-testid="demo-greeting">{greeting}</p>
      <ui.Button tone="primary" onClick={() => { setClicks(clicks + 1) }}>{`Clicked ${String(clicks)}`}</ui.Button>
    </section>
  )
}

function Tab({ sessionId }: ViewProps) {
  const { sessionHref } = useHost()
  useLifecycle('tab')
  return <a data-testid="demo-tab" href={sessionHref(sessionId ?? 'none')}>{`Demo tab for ${sessionId ?? 'no session'}`}</a>
}

function Settings() {
  useLifecycle('settings')
  return <p data-testid="demo-settings">Demo settings</p>
}

function Broken(): never {
  throw new Error('the broken view blew up')
}

export default { views: { runs: Page, run: Tab, settings: Settings, broken: Broken } } satisfies PluginClient
