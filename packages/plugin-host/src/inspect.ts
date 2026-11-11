import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SLOTS } from '@mishu/protocol'
import type { Grants, SlotName } from '@mishu/protocol'
import { PluginHost } from './host.ts'
import type { BuiltinPlugin, PluginContext, PluginStatus } from './host.ts'
import type { PluginState } from './lifecycle.ts'
import { readPluginManifest } from './manifest.ts'
import { defineService } from './services.ts'

export type FolderErrorCode = 'not-bundle' | 'invalid-manifest' | 'entry-unloadable' | 'entry-invalid' | 'duplicate-name'

export interface InspectedPlugin {
  readonly dir: string
  readonly name?: string
  readonly state: PluginState | 'rejected' | 'no-host-entry'
  readonly error?: { readonly code: string; readonly message: string; readonly path?: string }
  readonly reason?: string
}

export interface InspectedContribution {
  readonly plugin: string
  readonly id: string
  readonly order: number
  readonly payload: unknown
}

export interface InspectReport {
  readonly hostApi: string
  readonly safeMode: boolean
  readonly plugins: readonly InspectedPlugin[]
  readonly startOrder: readonly string[]
  readonly slots: Readonly<Record<string, readonly InspectedContribution[]>>
}

export interface InspectOptions {
  readonly dirs: readonly string[]
  readonly caps?: Grants
  readonly safeMode?: boolean
  readonly applyTimeoutMs?: number
}

interface Loaded {
  readonly dir: string
  readonly name: string
  readonly plugin: BuiltinPlugin
}

function rejected(dir: string, code: FolderErrorCode, message: string, extra: { name?: string; path?: string } = {}): InspectedPlugin {
  return { dir, ...(extra.name === undefined ? {} : { name: extra.name }), state: 'rejected', error: { code, message, ...(extra.path === undefined ? {} : { path: extra.path }) } }
}

function isEntry(value: unknown): value is { essential?: unknown; apply: BuiltinPlugin['apply'] } {
  return typeof value === 'object' && value !== null && 'apply' in value && typeof value.apply === 'function'
}

async function loadFolder(dir: string, caps: Grants, startOrder: string[]): Promise<Loaded | InspectedPlugin> {
  const manifest = await readPluginManifest(dir, caps)
  if (manifest.kind === 'not-bundle') return rejected(dir, 'not-bundle', 'no package.json with a "mishu" key')
  if (manifest.kind === 'invalid-manifest') return rejected(dir, 'invalid-manifest', manifest.message, { path: manifest.path })
  const { name, exports, mishu } = manifest.manifest
  const entryPath = exports?.['.']
  if (entryPath === undefined) return { dir, name, state: 'no-host-entry' }
  let entry: unknown
  try {
    const module: unknown = await import(pathToFileURL(join(dir, entryPath)).href)
    entry = typeof module === 'object' && module !== null && 'default' in module ? module.default : undefined
  } catch (error) {
    return rejected(dir, 'entry-unloadable', error instanceof Error ? error.message : String(error), { name })
  }
  if (!isEntry(entry)) return rejected(dir, 'entry-invalid', `${entryPath} must default-export an object with an apply function`, { name })
  const plugin: BuiltinPlugin = {
    essential: entry.essential === true,
    ...(mishu.minHostApi === undefined ? {} : { minHostApi: mishu.minHostApi }),
    provides: (mishu.builtin?.provides ?? []).map((service) => defineService(service)),
    inject: (mishu.builtin?.inject ?? []).map((service) => defineService(service)),
    apply: (ctx: PluginContext) => {
      startOrder.push(name)
      return entry.apply(ctx)
    },
  }
  return { dir, name, plugin }
}

function report(dir: string, status: PluginStatus): InspectedPlugin {
  switch (status.state) {
    case 'failed':
      return { dir, name: status.name, state: 'failed', error: status.error }
    case 'disabled':
      return { dir, name: status.name, state: 'disabled', reason: status.reason }
    default:
      return { dir, name: status.name, state: status.state }
  }
}

export async function inspectPlugins(options: InspectOptions): Promise<InspectReport> {
  const startOrder: string[] = []
  const results = new Map<string, InspectedPlugin>()
  const builtins: Record<string, BuiltinPlugin> = {}
  const hosted: Loaded[] = []
  const dirs = [...new Set(options.dirs.map((dir) => resolve(dir)))]
  for (const dir of dirs) {
    const loaded = await loadFolder(dir, options.caps ?? {}, startOrder)
    if ('plugin' in loaded) {
      const first = hosted.find((other) => other.name === loaded.name)
      if (first) {
        results.set(dir, rejected(dir, 'duplicate-name', `name "${loaded.name}" is already used by ${first.dir}`, { name: loaded.name }))
        continue
      }
      hosted.push(loaded)
      builtins[loaded.name] = loaded.plugin
    } else {
      results.set(dir, loaded)
    }
  }
  const host = new PluginHost({
    builtins,
    safeMode: options.safeMode ?? false,
    ...(options.applyTimeoutMs === undefined ? {} : { applyTimeoutMs: options.applyTimeoutMs }),
  })
  try {
    await host.boot()
    for (const { dir, name } of hosted) {
      const status = host.status(name)
      if (status) results.set(dir, report(dir, status))
    }
    const slots: Record<string, InspectedContribution[]> = {}
    for (const slot of Object.keys(SLOTS) as SlotName[]) {
      const entries = host.slots.list(slot).map(({ plugin, id, order, payload }) => ({ plugin, id, order, payload }))
      if (entries.length > 0) slots[slot] = entries
    }
    return {
      hostApi: host.hostApi,
      safeMode: options.safeMode ?? false,
      plugins: dirs.map((dir) => results.get(dir)).filter((plugin) => plugin !== undefined),
      startOrder,
      slots,
    }
  } finally {
    await host.dispose()
  }
}
