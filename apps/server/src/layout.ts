import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { LayoutId, LayoutPatchRequest, LayoutPx } from '@mishu/protocol'
import type { LayoutResponse, LayoutSizes, OkResponse } from '@mishu/protocol'
import { readJson, sendJson } from './http.ts'
import type { Router } from './router.ts'

const OK: OkResponse = { ok: true }

function validSizes(json: unknown): LayoutSizes {
  const raw = typeof json === 'object' && json !== null && 'sizes' in json ? json.sizes : undefined
  if (typeof raw !== 'object' || raw === null) return {}
  const sizes: LayoutSizes = {}
  for (const [key, value] of Object.entries(raw)) {
    const id = LayoutId.safeParse(key)
    const px = LayoutPx.safeParse(value)
    if (id.success && px.success) sizes[id.data] = px.data
  }
  return sizes
}

export class LayoutStore {
  private readonly path: string
  private pending: Promise<unknown> = Promise.resolve()

  constructor(dataDir: string) {
    this.path = join(dataDir, 'layout.json')
  }

  async read(): Promise<LayoutSizes> {
    const text = await readFile(this.path, 'utf8').catch(() => null)
    if (text === null) return {}
    try {
      return validSizes(JSON.parse(text))
    } catch {
      return {}
    }
  }

  set(id: LayoutId, size: number | null): Promise<void> {
    const write = this.pending.then(async () => {
      const others = Object.entries(await this.read()).filter(([key]) => key !== id)
      const sizes = Object.fromEntries(size === null ? others : [...others, [id, size]])
      await mkdir(dirname(this.path), { recursive: true })
      const temporary = `${this.path}.${String(process.pid)}.tmp`
      await writeFile(temporary, `${JSON.stringify({ sizes }, null, 2)}\n`, 'utf8')
      await rename(temporary, this.path)
    })
    this.pending = write.catch(() => undefined)
    return write
  }
}

export function registerLayoutRoutes(router: Router, dataDir: string): void {
  const store = new LayoutStore(dataDir)
  router.add('GET', '/api/layout', async (_ctx, res) => {
    const body: LayoutResponse = { sizes: await store.read() }
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/layout', async ({ req }, res) => {
    const { id, size } = await readJson(req, LayoutPatchRequest)
    await store.set(id, size)
    sendJson(res, 200, OK)
  })
}
