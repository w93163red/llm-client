import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { builtins } from '../src/builtins.ts'

const CLIENT_FILE = join('src', 'client', 'index.tsx')
const CLIENT_EXPORT = './src/client/index.tsx'

function problems(pluginsDir: string, builtinNames: readonly string[]): string[] {
  const found: string[] = []
  for (const folder of readdirSync(pluginsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()) {
    const hasFile = existsSync(join(pluginsDir, folder, CLIENT_FILE))
    const manifestPath = join(pluginsDir, folder, 'package.json')
    const manifest = existsSync(manifestPath) ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as { exports?: Record<string, string> }) : {}
    const exported = manifest.exports?.['./client']
    if (hasFile && exported !== CLIENT_EXPORT) found.push(`${folder} has ${CLIENT_FILE} but package.json does not export it as ./client`)
    if (!hasFile && exported !== undefined) found.push(`${folder} exports ./client but has no ${CLIENT_FILE}`)
    if (hasFile && !builtinNames.includes(folder)) found.push(`${folder} has a client but is not a key in builtins.ts`)
  }
  return found
}

describe('plugin client folders', () => {
  it('has each plugin folder with src/client/index.tsx export it as ./client and register as a builtin under its folder name', () => {
    const plugins = join(import.meta.dirname, '..', '..', '..', 'plugins')
    const names = Object.keys(builtins({ dataDir: join(tmpdir(), 'mishu-glob-never-created'), env: {} }))
    expect(problems(plugins, names)).toEqual([])
  })

  describe('on a folder tree that breaks the rules', () => {
    let dir = ''
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'mishu-glob-'))
    })
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true })
    })

    const plugin = async (name: string, files: { client: boolean; exports?: Record<string, string> }) => {
      await mkdir(join(dir, name, 'src', 'client'), { recursive: true })
      if (files.client) await writeFile(join(dir, name, CLIENT_FILE), 'export default { views: {} }\n')
      await writeFile(join(dir, name, 'package.json'), JSON.stringify({ name, ...(files.exports === undefined ? {} : { exports: files.exports }) }))
    }

    it('reports a client the package does not export, an export with no client, and a folder that is not a builtin', async () => {
      await plugin('good', { client: true, exports: { './client': CLIENT_EXPORT } })
      await plugin('unexported', { client: true })
      await plugin('ghost', { client: false, exports: { './client': CLIENT_EXPORT } })
      await plugin('stranger', { client: true, exports: { './client': CLIENT_EXPORT } })
      expect(problems(dir, ['good', 'unexported', 'ghost'])).toEqual([
        'ghost exports ./client but has no src/client/index.tsx',
        'stranger has a client but is not a key in builtins.ts',
        'unexported has src/client/index.tsx but package.json does not export it as ./client',
      ])
    })
  })
})
