import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { PluginManifest } from '@mishu/protocol'
import type { BuiltinPlugin } from './host.ts'

export function isEntry(value: unknown): value is { essential?: unknown; apply: BuiltinPlugin['apply'] } {
  return typeof value === 'object' && value !== null && 'apply' in value && typeof value.apply === 'function'
}

// Node caches an ES module by URL, so every start imports the entry under a new query and sees the file as it is now.
// Only the entry file is fresh; modules it imports stay cached until the server restarts.
export function localPlugin(dir: string, manifest: PluginManifest): BuiltinPlugin {
  const entryPath = manifest.exports?.['.']
  const { mishu, version, description } = manifest
  let loads = 0
  return {
    version,
    ...(description === undefined ? {} : { description }),
    ...(mishu.minHostApi === undefined ? {} : { minHostApi: mishu.minHostApi }),
    provides: (mishu.builtin?.provides ?? []).map((name) => ({ name })),
    inject: (mishu.builtin?.inject ?? []).map((name) => ({ name })),
    async apply(ctx) {
      if (entryPath === undefined) throw new Error('the plugin has no host entry')
      const file = join(dir, entryPath)
      loads += 1
      const { mtimeMs } = await stat(file)
      const module: unknown = await import(`${pathToFileURL(file).href}?v=${String(mtimeMs)}.${String(loads)}`)
      const entry = typeof module === 'object' && module !== null && 'default' in module ? module.default : undefined
      if (!isEntry(entry)) throw new Error(`${entryPath} must default-export an object with an apply function`)
      return entry.apply(ctx)
    },
  }
}

export function failingPlugin(message: string): BuiltinPlugin {
  return {
    apply() {
      throw new Error(message)
    },
  }
}
