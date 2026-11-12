import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentNotManagedError, AgentRegistry } from '../src/index.ts'
import { AgentInstaller, withUserCliDirs } from '../src/installer.ts'
import type { ManagedPackage } from '../src/installer.ts'
import { removeDir, tempDir, waitFor } from './helpers.ts'

const PKG: ManagedPackage = { name: '@acme/agent-acp', version: '1.2.3', cli: { command: 'acmecli', env: 'ACME_CLI' } }

const FAKE_NPM = `
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
appendFileSync(process.env.FAKE_NPM_LOG, JSON.stringify(args) + '\\n')
if (process.env.FAKE_NPM_FAIL) {
  console.error('npm error 404 Not Found - GET https://registry.npmjs.org/@acme%2fagent-acp')
  process.exit(1)
}
console.error('npm http fetch GET 200 https://registry.npmjs.org/@acme%2fagent-acp 41ms')
if (process.env.FAKE_NPM_SLOW) await new Promise((resolve) => setTimeout(resolve, 600))
const prefix = args[args.indexOf('--prefix') + 1]
const name = args.at(-1).replace(/@[^@/]+$/, '')
const root = join(prefix, 'node_modules', ...name.split('/'))
mkdirSync(join(root, 'dist'), { recursive: true })
writeFileSync(join(root, 'package.json'), JSON.stringify({ name, bin: { 'agent-acp': 'dist/index.js' } }))
writeFileSync(join(root, 'dist', 'index.js'), '')
`

let dir = ''
let npmCli = ''
let log = ''
let cli = ''

beforeEach(async () => {
  dir = await tempDir('mishu-installer-')
  npmCli = join(dir, 'npm-cli.mjs')
  log = join(dir, 'npm.log')
  cli = join(dir, 'bin', 'acmecli')
  await writeFile(npmCli, FAKE_NPM)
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
    npmCli,
    env: { FAKE_NPM_LOG: log, PATH: join(dir, 'bin'), ...env },
  })
}

const npmCalls = async (): Promise<string[][]> =>
  (await readFile(log, 'utf8')).split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as string[])

async function installUserCli(): Promise<void> {
  await writeFile(cli, '#!/bin/sh\n')
  await chmod(cli, 0o755)
}

describe('AgentInstaller', () => {
  it('installs the pinned package into a versioned folder with a private cache and two different blank npmrc files (npm refuses one file as both), and bundles the CLI when the user has none', async () => {
    const agents = installer()
    expect(agents.state('claude', PKG)).toEqual({ state: 'missing' })

    agents.start('claude', PKG)
    expect(agents.state('claude', PKG)).toMatchObject({ state: 'installing' })
    await agents.settled('claude')

    const prefix = join(dir, 'agents', 'claude', '1.2.3')
    expect(agents.state('claude', PKG)).toEqual({ state: 'ready' })
    expect(agents.resolve('claude', PKG)).toEqual({ script: join(prefix, 'node_modules', '@acme', 'agent-acp', 'dist', 'index.js'), env: {} })
    const [args] = await npmCalls()
    expect(args).toEqual([
      'install', '--prefix', `${prefix}.partial`,
      '--cache', join(dir, 'cache', 'npm'),
      '--userconfig', join(dir, 'cache', 'blank-user-npmrc'),
      '--globalconfig', join(dir, 'cache', 'blank-global-npmrc'),
      '--loglevel', 'http', '--no-audit', '--no-fund', '--no-update-notifier', '--ignore-scripts',
      '@acme/agent-acp@1.2.3',
    ])
    expect(existsSync(`${prefix}.partial`)).toBe(false)
  })

  it('skips optional dependencies and points the adapter at the CLI the user already has, until that CLI disappears', async () => {
    await installUserCli()
    const agents = installer()
    agents.start('claude', PKG)
    await agents.settled('claude')

    const [args] = await npmCalls()
    expect(args).toContain('--omit=optional')
    expect(agents.resolve('claude', PKG)?.env).toEqual({ ACME_CLI: cli })

    await rm(cli)
    expect(agents.state('claude', PKG)).toEqual({ state: 'missing' })
  })

  it('reports npm failure with its output, leaves no half install, and installs on retry', async () => {
    const failing = installer({ FAKE_NPM_FAIL: '1' })
    failing.start('codex', PKG)
    await failing.settled('codex')

    const state = failing.state('codex', PKG)
    expect(state).toMatchObject({ state: 'failed' })
    expect(JSON.stringify(state)).toContain('404 Not Found')
    expect(existsSync(join(dir, 'agents', 'codex', '1.2.3'))).toBe(false)

    const retrying = installer()
    retrying.start('codex', PKG)
    await retrying.settled('codex')
    expect(retrying.state('codex', PKG)).toEqual({ state: 'ready' })
  })

  it('shows the latest npm line as progress while the install runs', async () => {
    const agents = installer({ FAKE_NPM_SLOW: '1' })
    agents.start('claude', PKG)
    await waitFor(() => JSON.stringify(agents.state('claude', PKG)).includes('npm http fetch GET 200'), 'a progress line')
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
    expect(await npmCalls()).toHaveLength(1)
  })
})

describe('AgentRegistry as a packaged app', () => {
  const packaged = (): NodeJS.ProcessEnv => ({
    PATH: '',
    MISHU_AGENTS_DIR: join(dir, 'agents'),
    MISHU_CACHE_DIR: join(dir, 'cache'),
    MISHU_NPM_CLI: npmCli,
    MISHU_EXTRA_PATH_DIRS: '',
    FAKE_NPM_LOG: log,
  })

  it('lists claude and codex as missing with an install state, and launches the installed adapter with the bundled node instead of npx', async () => {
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

  it('does not manage anything in dev, where npx stays the launcher', async () => {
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
