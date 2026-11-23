import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { builtinClients, loadersByPlugin } from '../src/plugins/clients.ts'

const plugins = join(import.meta.dirname, '..', '..', '..', 'plugins')

describe('the builtin plugin clients', () => {
  it('are exactly the plugin folders that have src/client/index.tsx', () => {
    const folders = readdirSync(plugins, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(plugins, entry.name, 'src', 'client', 'index.tsx')))
      .map((entry) => entry.name)
      .sort()
    expect(Object.keys(builtinClients).sort()).toEqual(folders)
  })

  it('are keyed by the folder name in the glob path', () => {
    const load = () => Promise.resolve({})
    expect(Object.keys(loadersByPlugin({ '../../../../plugins/paper-pipeline/src/client/index.tsx': load, '../../../../plugins/elsewhere/index.tsx': load }))).toEqual(['paper-pipeline'])
  })
})
