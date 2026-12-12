import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentNotManagedError, AgentRegistry } from '../src/index.ts'
import { AgentInstaller, withUserCliDirs } from '../src/installer.ts'
import type { ManagedPackage } from '../src/installer.ts'
import { removeDir, tempDir, waitFor } from './helpers.ts'

const PKG: ManagedPackage = { name: '@acme/agent-acp', version: '1.2.3', cli: { command: 'acmecli', env: 'ACME_CLI' } }

const FAKE_BUN = `#!${process.execPath}
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
const env = Object.fromEntries(['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'BUN_INSTALL_CACHE_DIR'].map((name) => [name, process.env[name] ?? null]))
appendFileSync(process.env.FAKE_BUN_LOG, JSON.stringify({ args, cwd: process.cwd(), env }) + '\\n')
if (process.env.FAKE_BUN_FAIL) {
  console.error('error: GET https://registry.npmjs.org/@acme%2fagent-acp - 404')
  process.exit(1)
}
console.error('Resolved, downloaded and extracted [4]')
if (process.env.FAKE_BUN_SLOW) await new Promise((resolve) => setTimeout(resolve, 600))
const prefix = args[args.indexOf('--cwd') + 1]
const name = args.at(-1).replace(/@[^@/]+$/, '')
const root = join(prefix, 'node_modules', ...name.split('/'))
mkdirSync(join(root, 'dist'), { recursive: true })
writeFileSync(join(root, 'package.json'), JSON.stringify({ name, bin: { 'agent-acp': 'dist/index.js' } }))
writeFileSync(join(root, 'dist', 'index.js'), '')
`

interface BunCall {
  readonly args: string[]
  readonly cwd: string
  readonly env: Record<string, string | null>
}

let dir = ''
let bun = ''
let log = ''
let cli = ''

beforeEach(async () => {
  dir = await tempDir('mishu-installer-')
  bun = join(dir, 'fake-bun')
  log = join(dir, 'bun.log')
  cli = join(dir, 'bin', 'acmecli')
  await writeFile(bun, FAKE_BUN, { mode: 0o755 })
  await writeFile(log, '')
  await mkdir(join(dir, 'bin'))
})
afterEach(async () => {
  await removeDir(dir)
})

function installer(env: NodeJS.ProcessEnv = {}): AgentInstaller {
  return new AgentInstaller({
    agentsDir: join(dir, 'agents'),
    cacheDir: join(dir, 'cache'),
    bun,
    env: { FAKE_BUN_LOG: log, HOME: dir, PATH: join(dir, 'bin'), ...env },
  })
}

const bunCalls = async (): Promise<BunCall[]> =>
  (await readFile(log, 'utf8')).split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as BunCall)

async function installUserCli(): Promise<void> {
  await writeFile(cli, '#!/bin/sh\n')
  await chmod(cli, 0o755)
}

async function installLikeNpmDid(id: string, pkg: ManagedPackage = PKG): Promise<string> {
  const prefix = join(dir, 'agents', id, pkg.version)
  const root = join(prefix, 'node_modules', ...pkg.name.split('/'))
  await mkdir(join(root, 'dist'), { recursive: true })
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: pkg.name, bin: { 'agent-acp': 'dist/index.js' } }))
  await writeFile(join(root, 'dist', 'index.js'), '')
  await writeFile(join(prefix, 'package-lock.json'), '{}')
  await writeFile(join(prefix, 'node_modules', '.package-lock.json'), '{}')
  await writeFile(join(prefix, '.mishu-install.json'), JSON.stringify({ package: pkg.name, version: pkg.version, bundledCli: true }))
  return join(root, 'dist', 'index.js')
}

describe('AgentInstaller', () => {
  it('runs bun add for the pinned package in a versioned folder, with a private cache set through the environment and the hoisted layout, and bundles the CLI when the user has none', async () => {
    const agents = installer()
    expect(agents.state('claude', PKG)).toEqual({ state: 'missing' })

    agents.start('claude', PKG)
    expect(agents.state('claude', PKG)).toMatchObject({ state: 'installing' })
    await agents.settled('claude')

    const prefix = join(dir, 'agents', 'claude', '1.2.3')
    expect(agents.state('claude', PKG)).toEqual({ state: 'ready' })
    expect(agents.resolve('claude', PKG)).toEqual({ script: join(prefix, 'node_modules', '@acme', 'agent-acp', 'dist', 'index.js'), env: {} })
    const [call] = await bunCalls()
    expect(call?.args).toEqual([
      'add', '--cwd', `${prefix}.partial`,
      '--linker', 'hoisted', '--ignore-scripts', '--no-progress',
      '@acme/agent-acp@1.2.3',
    ])
    expect(call?.cwd).toMatch(/\/claude\/1\.2\.3\.partial$/)
    expect(call?.env['BUN_INSTALL_CACHE_DIR']).toBe(join(dir, 'cache', 'bun'))
    expect(existsSync(`${prefix}.partial`)).toBe(false)
    expect(JSON.parse(await readFile(join(prefix, '.mishu-install.json'), 'utf8'))).toEqual({ package: '@acme/agent-acp', version: '1.2.3', bundledCli: true })
  })

  it('skips optional dependencies and points the adapter at the CLI the user already has, until that CLI disappears', async () => {
    await installUserCli()
    const agents = installer()
    agents.start('claude', PKG)
    await agents.settled('claude')

    const [call] = await bunCalls()
    expect(call?.args).toContain('--omit=optional')
    expect(agents.resolve('claude', PKG)?.env).toEqual({ ACME_CLI: cli })

    await rm(cli)
    expect(agents.state('claude', PKG)).toEqual({ state: 'missing' })
  })

  it('reports a bun failure with its output, leaves no half install, and installs on retry', async () => {
    const failing = installer({ FAKE_BUN_FAIL: '1' })
    failing.start('codex', PKG)
    await failing.settled('codex')

    const state = failing.state('codex', PKG)
    expect(state).toMatchObject({ state: 'failed' })
    expect(JSON.stringify(state)).toContain('bun add failed (exit 1)')
    expect(JSON.stringify(state)).toContain('404')
    expect(existsSync(join(dir, 'agents', 'codex', '1.2.3'))).toBe(false)

    const retrying = installer()
    retrying.start('codex', PKG)
    await retrying.settled('codex')
    expect(retrying.state('codex', PKG)).toEqual({ state: 'ready' })
  })

  it('says so when the bundled bun cannot start', async () => {
    const agents = new AgentInstaller({ agentsDir: join(dir, 'agents'), cacheDir: join(dir, 'cache'), bun: join(dir, 'no-such-bun'), env: { PATH: '' } })
    agents.start('claude', PKG)
    await agents.settled('claude')
    expect(JSON.stringify(agents.state('claude', PKG))).toContain('could not start bun')
  })

  it('shows the latest bun line as progress while the install runs', async () => {
    const agents = installer({ FAKE_BUN_SLOW: '1' })
    agents.start('claude', PKG)
    await waitFor(() => JSON.stringify(agents.state('claude', PKG)).includes('Resolved, downloaded and extracted [4]'), 'a progress line')
    await agents.settled('claude')
  })

  it('starts over from an empty folder when an earlier install died half way', async () => {
    const stale = join(dir, 'agents', 'claude', '1.2.3.partial', 'node_modules', 'left-over')
    await mkdir(stale, { recursive: true })
    const agents = installer()
    agents.start('claude', PKG)
    await agents.settled('claude')

    expect(agents.state('claude', PKG)).toEqual({ state: 'ready' })
    expect(existsSync(join(dir, 'agents', 'claude', '1.2.3', 'node_modules', 'left-over'))).toBe(false)
  })

  it('does not start a second install while one runs', async () => {
    const agents = installer()
    agents.start('claude', PKG)
    agents.start('claude', PKG)
    await agents.settled('claude')
    expect(await bunCalls()).toHaveLength(1)
  })

  it('removes the npm cache and the blank npmrc files an older version left, once the first bun install worked', async () => {
    await mkdir(join(dir, 'cache', 'npm', '_cacache'), { recursive: true })
    await writeFile(join(dir, 'cache', 'blank-user-npmrc'), '')
    await writeFile(join(dir, 'cache', 'blank-global-npmrc'), '')
    const agents = installer({ FAKE_BUN_FAIL: '1' })
    agents.start('claude', PKG)
    await agents.settled('claude')
    expect(existsSync(join(dir, 'cache', 'npm'))).toBe(true)

    const working = installer()
    working.start('claude', PKG)
    await working.settled('claude')
    expect(existsSync(join(dir, 'cache', 'npm'))).toBe(false)
    expect(existsSync(join(dir, 'cache', 'blank-user-npmrc'))).toBe(false)
    expect(existsSync(join(dir, 'cache', 'blank-global-npmrc'))).toBe(false)
  })

  it('hands the proxy of the user .npmrc to bun, which only reads it from the environment', async () => {
    await writeFile(join(dir, '.npmrc'), 'registry=https://registry.example/\nhttps-proxy=http://proxy.example:3128\nnoproxy=internal.example\n')
    const agents = installer()
    agents.start('claude', PKG)
    await agents.settled('claude')
    const [call] = await bunCalls()
    expect(call?.env).toEqual({ HTTP_PROXY: null, HTTPS_PROXY: 'http://proxy.example:3128', NO_PROXY: 'internal.example', BUN_INSTALL_CACHE_DIR: join(dir, 'cache', 'bun') })
  })

  it('leaves a proxy that is already in the environment alone', async () => {
    await writeFile(join(dir, '.npmrc'), 'proxy=http://from-npmrc.example:3128\n')
    const agents = installer({ HTTPS_PROXY: 'http://from-env.example:3128' })
    agents.start('claude', PKG)
    await agents.settled('claude')
    const [call] = await bunCalls()
    expect(call?.env).toEqual({ HTTP_PROXY: null, HTTPS_PROXY: 'http://from-env.example:3128', NO_PROXY: null, BUN_INSTALL_CACHE_DIR: join(dir, 'cache', 'bun') })
  })
})

describe('an adapter that npm installed before Mishu shipped bun', () => {
  it('is ready and launched as it was, with no bun call, so nothing is reinstalled', async () => {
    const script = await installLikeNpmDid('claude')
    const agents = installer()
    expect(agents.state('claude', PKG)).toEqual({ state: 'ready' })
    expect(agents.resolve('claude', PKG)).toEqual({ script, env: {} })
    expect(await bunCalls()).toEqual([])
  })

  it('stays launchable when a new install of it fails, and the failed install does not touch it', async () => {
    const script = await installLikeNpmDid('claude', { name: '@agentclientprotocol/claude-agent-acp', version: '0.106.0' })
    const registry = await AgentRegistry.open({ dataDir: dir, env: { PATH: '', MISHU_AGENTS_DIR: join(dir, 'agents'), MISHU_CACHE_DIR: join(dir, 'cache'), MISHU_BUN: bun, MISHU_EXTRA_PATH_DIRS: '', FAKE_BUN_LOG: log, FAKE_BUN_FAIL: '1', HOME: dir } })
    expect(registry.get('claude')).toMatchObject({ command: process.execPath, args: [script] })

    registry.install('claude')
    await registry.settled('claude')

    expect(registry.list().find((agent) => agent.id === 'claude')).toMatchObject({ installed: true, install: { state: 'failed' } })
    expect(registry.get('claude')).toMatchObject({ command: process.execPath, args: [script] })
    expect(existsSync(script)).toBe(true)
  })
})

describe('AgentRegistry as a packaged app', () => {
  const packaged = (): NodeJS.ProcessEnv => ({
    PATH: '',
    MISHU_AGENTS_DIR: join(dir, 'agents'),
    MISHU_CACHE_DIR: join(dir, 'cache'),
    MISHU_BUN: bun,
    MISHU_EXTRA_PATH_DIRS: '',
    FAKE_BUN_LOG: log,
  })

  it('lists claude and codex as missing with an install state, and launches the installed adapter with the bundled node instead of bunx', async () => {
    const registry = await AgentRegistry.open({ dataDir: dir, env: packaged() })
    const before = registry.list()
    expect(before.find((a) => a.id === 'claude')).toMatchObject({ installed: false, install: { state: 'missing' } })
    expect(before.find((a) => a.id === 'opencode')?.install).toBeUndefined()

    registry.install('codex')
    await registry.settled('codex')

    expect(registry.get('codex')).toMatchObject({ command: process.execPath, args: [expect.stringContaining(join('agents', 'codex', '2.6.0'))] })
    expect(registry.isInstalled('codex')).toBe(true)
  })

  it('refuses to install an agent Mishu does not manage, and an unknown one', async () => {
    const registry = await AgentRegistry.open({ dataDir: dir, env: packaged() })
    expect(() => registry.install('opencode')).toThrow(AgentNotManagedError)
    expect(() => registry.install('opencode')).toThrow('not installed by Mishu')
  })

  it('does not manage anything in dev, where bunx stays the launcher', async () => {
    const registry = await AgentRegistry.open({ dataDir: dir, env: { PATH: '' } })
    expect(registry.isManaged('claude')).toBe(false)
    expect(registry.list().every((agent) => agent.install === undefined)).toBe(true)
  })
})

describe('withUserCliDirs', () => {
  it('appends the usual install folders after the inherited PATH', () => {
    expect(withUserCliDirs({ PATH: '/usr/bin:/bin' }, '/Users/u')['PATH']).toBe(
      '/usr/bin:/bin:/Users/u/.local/bin:/Users/u/.claude/local:/Users/u/.bun/bin:/Users/u/.npm-global/bin:/opt/homebrew/bin:/usr/local/bin',
    )
  })

  it('uses only MISHU_EXTRA_PATH_DIRS when it is set, empty included', () => {
    expect(withUserCliDirs({ PATH: '/usr/bin', MISHU_EXTRA_PATH_DIRS: '' }, '/Users/u')['PATH']).toBe('/usr/bin')
    expect(withUserCliDirs({ PATH: '/usr/bin', MISHU_EXTRA_PATH_DIRS: '/x:/y' }, '/Users/u')['PATH']).toBe('/usr/bin:/x:/y')
  })
})
