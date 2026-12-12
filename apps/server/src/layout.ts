import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { LayoutId, LayoutPatchRequest, LayoutPx, ShellPane } from '@mishu/protocol'
import type { LayoutResponse, LayoutShown, LayoutSizes, OkResponse } from '@mishu/protocol'
import { readJson, sendJson } from './http.ts'
import type { Router } from './router.ts'

const OK: OkResponse = { ok: true }

function recordOf(json: unknown, key: string): object {
  const raw = typeof json === 'object' && json !== null && key in json ? (json as Record<string, unknown>)[key] : undefined
  return typeof raw === 'object' && raw !== null ? raw : {}
}

function validSizes(json: unknown): LayoutSizes {
  const sizes: LayoutSizes = {}
  for (const [key, value] of Object.entries(recordOf(json, 'sizes'))) {
    const id = LayoutId.safeParse(key)
    const px = LayoutPx.safeParse(value)
    if (id.success && px.success) sizes[id.data] = px.data
  }
  return sizes
}

function validShown(json: unknown): LayoutShown {
  const shown: LayoutShown = {}
  for (const [key, value] of Object.entries(recordOf(json, 'shown'))) {
    const pane = ShellPane.safeParse(key)
    if (pane.success && typeof value === 'boolean') shown[pane.data] = value
  }
  return shown
}

export class LayoutStore {
  private readonly path: string
  private pending: Promise<unknown> = Promise.resolve()

  constructor(dataDir: string) {
    this.path = join(dataDir, 'layout.json')
  }

  async read(): Promise<LayoutResponse> {
    const text = await readFile(this.path, 'utf8').catch(() => null)
    if (text === null) return { sizes: {}, shown: {} }
    try {
      const json: unknown = JSON.parse(text)
      return { sizes: validSizes(json), shown: validShown(json) }
    } catch {
      return { sizes: {}, shown: {} }
    }
  }

  set(id: LayoutId, size: number | null): Promise<void> {
    return this.update(({ sizes, shown }) => {
      const others = Object.entries(sizes).filter(([key]) => key !== id)
      return { sizes: Object.fromEntries(size === null ? others : [...others, [id, size]]), shown }
    })
  }

  setShown(pane: ShellPane, isShown: boolean): Promise<void> {
    return this.update(({ sizes, shown }) => ({ sizes, shown: { ...shown, [pane]: isShown } }))
  }

  private update(change: (current: LayoutResponse) => LayoutResponse): Promise<void> {
    const write = this.pending.then(async () => {
      const { sizes, shown } = change(await this.read())
      const temporary = `${this.path}.${String(process.pid)}.tmp`
      const file = Object.keys(shown).length === 0 ? { sizes } : { sizes, shown }
      await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, 'utf8')
      await rename(temporary, this.path)
    })
    this.pending = write.catch(() => undefined)
    return write
  }
}

export function registerLayoutRoutes(router: Router, dataDir: string): void {
  const store = new LayoutStore(dataDir)
  router.add('GET', '/api/layout', async (_ctx, res) => {
    sendJson(res, 200, await store.read())
  })
  router.add('POST', '/api/layout', async ({ req }, res) => {
    const patch = await readJson(req, LayoutPatchRequest)
    if ('pane' in patch) await store.setShown(patch.pane, patch.shown)
    else await store.set(patch.id, patch.size)
    sendJson(res, 200, OK)
  })
}
