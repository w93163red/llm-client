import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentInstaller, findOnPath } from '../src/installer.ts'
import type { ManagedPackage } from '../src/installer.ts'
import { startFakeRegistry, startForwardProxy } from './fake-registry.ts'
import type { FakeProxy, FakeRegistry } from './fake-registry.ts'
import { removeDir, tempDir } from './helpers.ts'

const PKG: ManagedPackage = { name: '@acme/agent-acp', version: '1.2.3' }
const TOKEN = 'secret-token'

const bun = findOnPath('bun', process.env)

let dir = ''
let registry: FakeRegistry | undefined
let proxy: FakeProxy | undefined

beforeEach(async () => {
  dir = await tempDir('mishu-installer-bun-')
})
afterEach(async () => {
  await registry?.close()
  await proxy?.close()
  registry = undefined
  proxy = undefined
  await removeDir(dir)
})

async function installWith(npmrc: string, env: NodeJS.ProcessEnv = {}): Promise<AgentInstaller> {
  if (bun === undefined) throw new Error('bun is not on PATH: the repo scripts run through it')
  await writeFile(join(dir, '.npmrc'), npmrc)
  const installer = new AgentInstaller({ agentsDir: join(dir, 'agents'), cacheDir: join(dir, 'cache'), bun, env: { PATH: '', HOME: dir, ...env } })
  installer.start('claude', PKG)
  await installer.settled('claude')
  return installer
}

describe('AgentInstaller with the real bun, against a registry on a loopback port', () => {
  it('installs through the registry and the token of the user .npmrc, into the private cache even when BUN_INSTALL_CACHE_DIR names another', async () => {
    registry = await startFakeRegistry({ ...PKG, bin: 'dist/index.js' }, TOKEN)
    const host = new URL(registry.url).host
    const decoy = join(dir, 'decoy-cache')
    const installer = await installWith(`registry=${registry.url}/\n//${host}/:_authToken=${TOKEN}\n`, { BUN_INSTALL_CACHE_DIR: decoy })

    expect(installer.state('claude', PKG)).toEqual({ state: 'ready' })
    expect(installer.resolve('claude', PKG)?.script).toBe(join(dir, 'agents', 'claude', '1.2.3', 'node_modules', '@acme', 'agent-acp', 'dist', 'index.js'))
    expect(registry.requests.map((request) => request.authorization)).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`])
    expect(existsSync(decoy)).toBe(false)
    expect((await readdir(join(dir, 'cache', 'bun'))).length).toBeGreaterThan(0)
  })

  it('reaches a registry only through the proxy that the user .npmrc names, which bun itself ignores', async () => {
    registry = await startFakeRegistry({ ...PKG, bin: 'dist/index.js' })
    proxy = await startForwardProxy(Number(new URL(registry.url).port))
    const origin = `http://registry.test:${new URL(registry.url).port}`
    const installer = await installWith(`registry=${origin}/\nproxy=${proxy.url}\n`)

    expect(installer.state('claude', PKG)).toEqual({ state: 'ready' })
    expect(proxy.requests).toEqual([`${origin}/@acme%2fagent-acp`, `${origin}/@acme/agent-acp/-/1.2.3.tgz`])
  })

  it('writes into the folder of the install, not into a package.json further up the tree (bun add walks up to find one)', async () => {
    registry = await startFakeRegistry({ ...PKG, bin: 'dist/index.js' })
    await writeFile(join(dir, 'package.json'), '{"name":"somebody-elses-project"}')
    const installer = await installWith(`registry=${registry.url}/\n`)

    expect(installer.state('claude', PKG)).toEqual({ state: 'ready' })
    expect(await readFile(join(dir, 'package.json'), 'utf8')).toBe('{"name":"somebody-elses-project"}')
    expect(existsSync(join(dir, 'node_modules'))).toBe(false)
  })

  it('fails with the registry error when the token is wrong, and leaves nothing installed', async () => {
    registry = await startFakeRegistry({ ...PKG, bin: 'dist/index.js' }, TOKEN)
    const host = new URL(registry.url).host
    const installer = await installWith(`registry=${registry.url}/\n//${host}/:_authToken=wrong\n`)

    expect(installer.state('claude', PKG)).toMatchObject({ state: 'failed' })
    expect(JSON.stringify(installer.state('claude', PKG))).toContain('401')
    expect(existsSync(join(dir, 'agents', 'claude', '1.2.3'))).toBe(false)
  })
})
