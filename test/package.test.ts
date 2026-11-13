import { spawnSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bundleEntry } from '../scripts/package/bundle.ts'
import { findMachO, makeHelpersExecutable } from '../scripts/package/macho.ts'
import { nativeReport, productionClosure } from '../scripts/package/natives.ts'
import { ChecksumError, NODE_SHA256, nodeTarball, verifyChecksum } from '../scripts/package/node-runtime.ts'
import { infoPlist, parseArch, serverLauncher, shellJson } from '../scripts/package/package.ts'
import { notarizationRequest, notarizeCommands, signPlan } from '../scripts/package/sign.ts'

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mishu-package-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const MACHO = Buffer.from('cffaedfe0c000001', 'hex')
async function machoAt(path: string, mode = 0o755): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, Buffer.concat([MACHO, Buffer.alloc(32)]), { mode })
  await chmod(path, mode)
}

describe('findMachO', () => {
  it('finds Mach-O files by content wherever they are, and skips scripts, short files and symlinks', async () => {
    await machoAt(join(dir, 'Contents', 'MacOS', 'Mishu'))
    await machoAt(join(dir, 'server', 'node_modules', '@lydell', 'node-pty-darwin-arm64', 'prebuilds', 'pty.node'))
    await machoAt(join(dir, 'server', 'node_modules', '@lydell', 'node-pty-darwin-arm64', 'prebuilds', 'spawn-helper'), 0o644)
    await writeFile(join(dir, 'run.sh'), '#!/bin/sh\n')
    await writeFile(join(dir, 'tiny'), 'ab')
    await symlink(join(dir, 'Contents', 'MacOS', 'Mishu'), join(dir, 'link'))

    const found = (await findMachO(dir)).map((path) => path.slice(dir.length + 1)).sort()
    expect(found).toEqual([
      'Contents/MacOS/Mishu',
      'server/node_modules/@lydell/node-pty-darwin-arm64/prebuilds/pty.node',
      'server/node_modules/@lydell/node-pty-darwin-arm64/prebuilds/spawn-helper',
    ])
  })

  it('recognises a universal binary', async () => {
    await writeFile(join(dir, 'fat'), Buffer.from('cafebabe00000002', 'hex'))
    expect(await findMachO(dir)).toEqual([join(dir, 'fat')])
  })
})

describe('makeHelpersExecutable', () => {
  it('gives a helper that shipped without the execute bit its mode back, and leaves addons alone', async () => {
    const helper = join(dir, 'spawn-helper')
    const addon = join(dir, 'pty.node')
    await machoAt(helper, 0o644)
    await machoAt(addon, 0o644)

    expect(await makeHelpersExecutable([helper, addon])).toEqual([helper])
    expect((await stat(helper)).mode & 0o111).toBe(0o111)
    expect((await stat(addon)).mode & 0o111).toBe(0)
  })
})

describe('signPlan', () => {
  const app = '/o/Mishu.app'
  const machos = [
    `${app}/Contents/MacOS/Mishu`,
    `${app}/Contents/Resources/runtime/node/bin/node`,
    `${app}/Contents/Resources/server/node_modules/p/prebuilds/pty.node`,
  ] as const

  it('signs nested code first, deepest first, then the main executable, then the bundle, ad hoc and never with --deep', () => {
    const steps = signPlan(app, machos, { identity: undefined, entitlements: '/e.plist' })
    expect(steps.map((step) => step.path)).toEqual([
      `${app}/Contents/Resources/server/node_modules/p/prebuilds/pty.node`,
      `${app}/Contents/Resources/runtime/node/bin/node`,
      `${app}/Contents/MacOS/Mishu`,
      app,
    ])
    expect(steps.map((step) => step.argv.join(' '))).toEqual([
      `codesign --force --sign - ${machos[2]}`,
      `codesign --force --sign - --entitlements /e.plist ${machos[1]}`,
      `codesign --force --sign - ${machos[0]}`,
      `codesign --force --sign - ${app}`,
    ])
    expect(steps.flatMap((step) => step.argv)).not.toContain('--deep')
  })

  it('adds hardened runtime and a secure timestamp when a Developer ID is given', () => {
    const steps = signPlan(app, machos, { identity: 'Developer ID Application: X (TEAM)', entitlements: '/e.plist' })
    for (const step of steps) {
      expect(step.argv).toEqual(expect.arrayContaining(['--options', 'runtime', '--timestamp', '--sign', 'Developer ID Application: X (TEAM)']))
    }
  })
})

describe('notarization', () => {
  it('stays off without SIGN_IDENTITY, and refuses a KEYCHAIN_PROFILE with no identity', () => {
    expect(notarizationRequest({ identity: undefined, keychainProfile: undefined })).toBeUndefined()
    expect(notarizationRequest({ identity: '-', keychainProfile: undefined })).toBeUndefined()
    expect(() => notarizationRequest({ identity: undefined, keychainProfile: 'p' })).toThrow('KEYCHAIN_PROFILE needs SIGN_IDENTITY')
  })

  it('signs only when there is no keychain profile, and submits then staples the dmg when there is one', () => {
    expect(notarizationRequest({ identity: 'ID', keychainProfile: undefined })).toEqual({ identity: 'ID', keychainProfile: undefined })
    expect(notarizeCommands('/d/M.dmg', 'prof')).toEqual([
      ['xcrun', 'notarytool', 'submit', '/d/M.dmg', '--keychain-profile', 'prof', '--wait'],
      ['xcrun', 'stapler', 'staple', '/d/M.dmg'],
    ])
  })
})

describe('node runtime pin', () => {
  it('names the official tarball per arch and rejects bytes that do not match the pinned sha256', () => {
    expect(nodeTarball('arm64')).toBe('node-v24.22.3-darwin-arm64.tar.gz')
    expect(NODE_SHA256.x64).toMatch(/^[0-9a-f]{64}$/)
    expect(() => { verifyChecksum(Buffer.from('tampered'), NODE_SHA256.arm64, 'node.tar.gz') }).toThrow(ChecksumError)
  })
})

describe('bundle metadata', () => {
  it('writes relative paths, so the bundle can move, and marks the build packaged', () => {
    expect(JSON.parse(shellJson())).toEqual({
      packaged: true,
      bundleId: 'app.mishu.shell',
      node: 'runtime/node/bin/node',
      npmCli: 'runtime/node/lib/node_modules/npm/bin/npm-cli.js',
      serverEntry: 'server/main.mjs',
      webDir: 'web',
    })
  })

  it('puts the version, the bundle id and the icon in Info.plist', () => {
    expect(infoPlist('1.2.3')).toContain('<key>CFBundleShortVersionString</key><string>1.2.3</string>')
    expect(infoPlist('1.2.3')).toContain('<key>CFBundleIconFile</key><string>Mishu</string>')
    expect(infoPlist('1.2.3')).toContain('<string>app.mishu.shell</string>')
  })

  it('reads --arch and refuses other values', () => {
    expect(parseArch(['--arch', 'x64'])).toBe('x64')
    expect(() => parseArch(['--arch', 'universal'])).toThrow('--arch must be arm64 or x64')
  })
})

describe('native packages', () => {
  async function pkg(name: string, manifest: object, native = false): Promise<void> {
    const root = join(dir, 'node_modules', ...name.split('/'))
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...manifest }))
    if (native) await machoAt(join(root, 'prebuilds', 'pty.node'))
  }

  it('keeps out of the bundle a package that holds a Mach-O and the loader that depends on it, and names the loader as the root to install', async () => {
    await mkdir(join(dir, 'apps', 'server'), { recursive: true })
    await writeFile(join(dir, 'apps', 'server', 'package.json'), JSON.stringify({ name: '@mishu/server', dependencies: { zod: '1', '@lydell/node-pty': '1' } }))
    await pkg('zod', {})
    await pkg('@lydell/node-pty', { optionalDependencies: { '@lydell/node-pty-darwin-arm64': '1' } })
    await pkg('@lydell/node-pty-darwin-arm64', {}, true)

    const closure = productionClosure(dir, join(dir, 'apps', 'server'))
    expect(await nativeReport(closure)).toEqual({ externals: ['@lydell/node-pty', '@lydell/node-pty-darwin-arm64'], installRoots: ['@lydell/node-pty'] })
  })

  it('reports nothing when no package holds a Mach-O', async () => {
    await mkdir(join(dir, 'apps', 'server'), { recursive: true })
    await writeFile(join(dir, 'apps', 'server', 'package.json'), JSON.stringify({ name: '@mishu/server', dependencies: { zod: '1' } }))
    await pkg('zod', {})
    expect(await nativeReport(productionClosure(dir, join(dir, 'apps', 'server')))).toEqual({ externals: [], installRoots: [] })
  })
})

const SCRATCH = join(import.meta.dirname, '..', '.scratch')

describe('the headless launcher in the app bundle', () => {
  let bundle = ''
  beforeAll(async () => {
    await mkdir(SCRATCH, { recursive: true })
    bundle = await mkdtemp(join(SCRATCH, 'launcher-'))
    await mkdir(join(bundle, 'bin'), { recursive: true })
    await mkdir(join(bundle, 'runtime', 'node', 'bin'), { recursive: true })
    await mkdir(join(bundle, 'server'), { recursive: true })
    await writeFile(join(bundle, 'bin', 'mishu-server'), serverLauncher(), { mode: 0o755 })
    await symlink(process.execPath, join(bundle, 'runtime', 'node', 'bin', 'node'))
    await bundleEntry(join(import.meta.dirname, '..', 'apps', 'server', 'src', 'main.ts'), join(bundle, 'server', 'main.mjs'))
  })
  afterAll(async () => {
    await rm(bundle, { recursive: true, force: true })
  })

  it('runs the bundled server with the bundled Node, passing the arguments on', () => {
    const run = spawnSync(join(bundle, 'bin', 'mishu-server'), ['hash-password'], { input: 'a long enough password\n', encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } })
    expect(run.status).toBe(0)
    expect(run.stdout).toMatch(/^scrypt:32768:8:1:/)
  })

  it('points the web app at the bundled folder unless the caller chose one', async () => {
    await writeFile(join(bundle, 'server', 'main.mjs'), 'console.log(process.env.MISHU_WEB_DIR, process.argv.slice(2).join(" "))')
    const launcher = join(bundle, 'bin', 'mishu-server')
    const own = spawnSync(launcher, ['--port', '1'], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } })
    expect(own.stdout.trim()).toBe(`${bundle}/web --port 1`)
    const chosen = spawnSync(launcher, [], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', MISHU_WEB_DIR: '/srv/web' } })
    expect(chosen.stdout.trim()).toBe('/srv/web')
  })
})
