import { ClientApiError } from '@mishu/plugin-client'
import type { ClientApi, ClientHost, ClientUi } from '@mishu/plugin-client'
import type { Api } from '../api/client.ts'
import { ApiRequestError } from '../api/client.ts'
import { AgentTile } from '../components/AgentTile.tsx'
import { Disclosure } from '../components/Disclosure.tsx'
import { Button, Input, Select } from '../components/Fields.tsx'
import { IconButton } from '../components/IconButton.tsx'
import { Markdown } from '../components/Markdown.tsx'
import { Pane } from '../components/Pane.tsx'
import { StateDot } from '../components/StateDot.tsx'

const UI: ClientUi = { Button, IconButton, Input, Select, Disclosure, AgentTile, StateDot, Markdown, Pane }

const API_PATH = /^\/api\/[A-Za-z0-9._~\-/?&=%]*$/

function checked(path: string): string {
  if (!API_PATH.test(path) || path.includes('..')) throw new ClientApiError(`A plugin may call only the app's own /api routes, not ${path}`, 400, null)
  return path
}

async function relayed<T>(call: Promise<T>): Promise<T> {
  try {
    return await call
  } catch (error) {
    if (error instanceof ApiRequestError) throw new ClientApiError(error.message, error.status, error.code)
    throw error
  }
}

export function clientApi(api: Api): ClientApi {
  return {
    get: (path) => relayed(api.request(checked(path), 'GET')),
    post: (path, body) => relayed(api.request(checked(path), 'POST', body ?? {})),
    upload: (path, body) => relayed(api.upload(checked(path), body)),
  }
}

export function clientHost(api: Api): ClientHost {
  return { api: clientApi(api), ui: UI, sessionHref: (id) => `#/sessions/${encodeURIComponent(id)}` }
}
