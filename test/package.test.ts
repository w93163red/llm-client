import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bundleEntry } from '../scripts/package/bundle.ts'
import { APP_ID, controlFields, debArch, debFileName, desktopEntry, iconPath, SANDBOX, serverEnvExample, systemdUnit } from '../scripts/package/deb.ts'
import { findElf, findMachO, makeHelpersExecutable } from '../scripts/package/macho.ts'
import { nativeReport, productionClosure } from '../scripts/package/natives.ts'
import { BUN_SHA256, bunArchive, bunUrl } from '../scripts/package/bun-runtime.ts'
import { dropNonGlibc, fitsGlibc } from '../scripts/package/libc.ts'
import { ChecksumError, NODE_SHA256, nodeTarball, verifyChecksum } from '../scripts/package/node-runtime.ts'
import { infoPlist, parseArch, parseTarget, serverLauncher, shellJson } from '../scripts/package/package.ts'
import { notarizationRequest, notarizeCommands, signPlan } from '../scripts/package/sign.ts'
import { buildVersion, versionFrom } from '../scripts/package/version.ts'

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
    `${app}/Contents/Resources/runtime/bun/bin/bun`,
    `${app}/Contents/Resources/server/node_modules/p/prebuilds/pty.node`,
  ] as const

  it('signs nested code first, deepest first, then the main executable, then the bundle, ad hoc and never with --deep', () => {
    const steps = signPlan(app, machos, { identity: undefined, entitlements: '/e.plist', bunEntitlements: '/b.plist' })
    expect(steps.map((step) => step.path)).toEqual([
      `${app}/Contents/Resources/server/node_modules/p/prebuilds/pty.node`,
      `${app}/Contents/Resources/runtime/bun/bin/bun`,
      `${app}/Contents/Resources/runtime/node/bin/node`,
      `${app}/Contents/MacOS/Mishu`,
      app,
    ])
    expect(steps.map((step) => step.argv.join(' '))).toEqual([
      `codesign --force --sign - ${machos[3]}`,
      `codesign --force --sign - --entitlements /b.plist ${machos[2]}`,
      `codesign --force --sign - --entitlements /e.plist ${machos[1]}`,
      `codesign --force --sign - ${machos[0]}`,
      `codesign --force --sign - ${app}`,
    ])
    expect(steps.flatMap((step) => step.argv)).not.toContain('--deep')
  })

  it('adds hardened runtime and a secure timestamp when a Developer ID is given', () => {
    const steps = signPlan(app, machos, { identity: 'Developer ID Application: X (TEAM)', entitlements: '/e.plist', bunEntitlements: '/b.plist' })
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
    expect(NODE_SHA256.darwin.x64).toMatch(/^[0-9a-f]{64}$/)
    expect(() => { verifyChecksum(Buffer.from('tampered'), NODE_SHA256.darwin.arm64, 'node.tar.gz') }).toThrow(ChecksumError)
  })

  it('pins the Linux tarballs from the SHASUMS256.txt of the same release', () => {
    expect(nodeTarball('x64', 'linux')).toBe('node-v24.22.3-linux-x64.tar.gz')
    expect(nodeTarball('arm64', 'linux')).toBe('node-v24.22.3-linux-arm64.tar.gz')
    expect(NODE_SHA256.linux).toEqual({
      arm64: '261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8',
      x64: '061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2',
    })
  })
})

describe('bun runtime pin', () => {
  it('names the official release archive per platform, x64 as the baseline build that runs without AVX2', () => {
    expect(bunArchive('arm64', 'darwin')).toBe('bun-darwin-aarch64.zip')
    expect(bunArchive('x64', 'darwin')).toBe('bun-darwin-x64-baseline.zip')
    expect(bunArchive('arm64', 'linux')).toBe('bun-linux-aarch64.zip')
    expect(bunArchive('x64', 'linux')).toBe('bun-linux-x64-baseline.zip')
    expect(bunUrl('arm64', 'linux')).toBe('https://github.com/oven-sh/bun/releases/download/bun-v1.4.2/bun-linux-aarch64.zip')
  })

  it('pins each archive to the sha256 in SHASUMS256.txt of release bun-v1.4.2 and rejects other bytes', () => {
    expect(BUN_SHA256).toEqual({
      darwin: {
        arm64: '90987a3a16d7db556d886ac3d551e7b6d3edf0a1cf43acaed622e8676be1d12f',
        x64: 'bad5bbd6cf14d0980d115f5954c9ff904df619d5e994d2da1ffccd3f316300b0',
      },
      linux: {
        arm64: '54328bbc2d9c8e0c9f892c544d66c57a83b84139e34909e5ee81758f1ac8fda7',
        x64: 'c678040f14fe0440eb839d37cbd0ce4c051a32da72806ac97de6a6aab6bf728f',
      },
    })
    expect(() => { verifyChecksum(Buffer.from('tampered'), BUN_SHA256.linux.x64, 'bun-linux-x64-baseline.zip') }).toThrow(ChecksumError)
  })

  it('is the version the root manifest names as the package manager', () => {
    const { packageManager } = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as { packageManager: string }
    expect(bunUrl('arm64', 'darwin')).toContain(`bun-v${packageManager.replace('bun@', '')}/`)
  })
})

describe('the glibc filter for a Linux native install', () => {
  async function installed(name: string, libc: string[] | undefined): Promise<void> {
    const folder = join(dir, 'node_modules', ...name.split('/'))
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...(libc ? { libc } : {}) }))
    await writeFile(join(folder, 'watcher.node'), name)
  }

  it('reads the libc field as an allowed set, and a !name entry as a blocked one', () => {
    expect(fitsGlibc([])).toBe(true)
    expect(fitsGlibc(['glibc'])).toBe(true)
    expect(fitsGlibc(['musl'])).toBe(false)
    expect(fitsGlibc(['glibc', 'musl'])).toBe(true)
    expect(fitsGlibc(['!musl'])).toBe(true)
    expect(fitsGlibc(['!glibc'])).toBe(false)
  })

  it('removes the packages whose libc field is not glibc, keeps glibc and libc-free ones, and reads the field, not the name', async () => {
    await installed('@acme/native-linux-x64-glibc', ['glibc'])
    await installed('@acme/native-linux-x64-musl', ['musl'])
    await installed('@acme/native-linux-x64-gnu', ['musl'])
    await installed('@acme/native-linux-x64-musl-named-glibc-field', ['glibc'])
    await installed('pty', undefined)
    await installed('plain', [])
    await mkdir(join(dir, 'node_modules', 'host', 'node_modules', 'inner'), { recursive: true })
    await writeFile(join(dir, 'node_modules', 'host', 'package.json'), '{"name":"host"}')
    await writeFile(join(dir, 'node_modules', 'host', 'node_modules', 'inner', 'package.json'), '{"name":"inner","libc":["musl"]}')

    const dropped = await dropNonGlibc(join(dir, 'node_modules'))

    expect(dropped).toEqual(['@acme/native-linux-x64-gnu', '@acme/native-linux-x64-musl', 'host/node_modules/inner'])
    expect(existsSync(join(dir, 'node_modules', '@acme', 'native-linux-x64-glibc', 'watcher.node'))).toBe(true)
    expect(existsSync(join(dir, 'node_modules', '@acme', 'native-linux-x64-musl-named-glibc-field', 'watcher.node'))).toBe(true)
    expect(existsSync(join(dir, 'node_modules', '@acme', 'native-linux-x64-musl'))).toBe(false)
    expect(existsSync(join(dir, 'node_modules', 'pty', 'watcher.node'))).toBe(true)
    expect(existsSync(join(dir, 'node_modules', 'host', 'node_modules', 'inner'))).toBe(false)
  })
})

describe('bundle metadata', () => {
  it('writes relative paths, so the bundle can move, and marks the build packaged', () => {
    expect(JSON.parse(shellJson())).toEqual({
      packaged: true,
      bundleId: 'app.mishu.shell',
      node: 'runtime/node/bin/node',
      bun: 'runtime/bun/bin/bun',
      serverEntry: 'server/main.mjs',
      webDir: 'web',
    })
  })

  it('puts the version, the bundle id and the icon in Info.plist', () => {
    expect(infoPlist('1.2.3')).toContain('<key>CFBundleShortVersionString</key><string>1.2.3</string>')
    expect(infoPlist('1.2.3')).toContain('<key>CFBundleIconFile</key><string>Mishu</string>')
    expect(infoPlist('1.2.3')).toContain('<string>app.mishu.shell</string>')
  })

  it('gives the build number its own value apart from the short version', () => {
    expect(infoPlist('1.2.3', '417')).toContain('<key>CFBundleVersion</key><string>417</string>')
    expect(infoPlist('1.2.3', '417')).toContain('<key>CFBundleShortVersionString</key><string>1.2.3</string>')
    expect(infoPlist('1.2.3')).toContain('<key>CFBundleVersion</key><string>1.2.3</string>')
  })

  it('reads --arch and refuses other values', () => {
    expect(parseArch(['--arch', 'x64'])).toBe('x64')
    expect(() => parseArch(['--arch', 'universal'])).toThrow('--arch must be arm64 or x64')
  })
})

describe('the version from git describe', () => {
  it('is the tag exactly when the build sits on it', () => {
    expect(versionFrom('v0.1.1-0-g77f2683\n', 412)).toEqual({ short: '0.1.1', bundle: '0.1.1', deb: '0.1.1', file: '0.1.1' })
  })

  it('is the next patch, dev tagged, after a tag', () => {
    expect(versionFrom('v0.1.1-3-g77f2683', 412)).toEqual({
      short: '0.1.2',
      bundle: '412',
      deb: '0.1.2~dev3+g77f2683',
      file: '0.1.2-dev3',
    })
  })

  it('carries the patch past 9 as a number, not text', () => {
    expect(versionFrom('v1.4.9-1-gabc1234', 7).short).toBe('1.4.10')
  })

  it('marks a dirty tree, even on the tag itself', () => {
    expect(versionFrom('v0.1.1-2-g77f2683-dirty', 9)).toEqual({
      short: '0.1.2',
      bundle: '9',
      deb: '0.1.2~dev2+g77f2683.dirty',
      file: '0.1.2-dev2-dirty',
    })
    expect(versionFrom('v0.1.1-0-g77f2683-dirty', 9).deb).toBe('0.1.2~dev0+g77f2683.dirty')
  })

  it('refuses a describe string that is not a version tag', () => {
    expect(() => versionFrom('77f2683', 1)).toThrow(/git fetch --tags.*MISHU_VERSION/)
    expect(() => versionFrom('0.1.1-0-g77f2683', 1)).toThrow(/not v<x.y.z>/)
    expect(() => versionFrom('v1.0.0-rc1-2-g77f2683', 1)).toThrow(/not v<x.y.z>/)
  })

  it('takes MISHU_VERSION over git, with or without the v', () => {
    expect(buildVersion({ MISHU_VERSION: '2.0.1' }, '/nonexistent')).toEqual({ short: '2.0.1', bundle: '2.0.1', deb: '2.0.1', file: '2.0.1' })
    expect(buildVersion({ MISHU_VERSION: 'v2.0.1' }, '/nonexistent').short).toBe('2.0.1')
    expect(() => buildVersion({ MISHU_VERSION: '2.0' }, '/nonexistent')).toThrow('MISHU_VERSION must be x.y.z, got "2.0"')
  })

  it('fails outside a git checkout and names both fixes', () => {
    expect(() => buildVersion({}, tmpdir())).toThrow(/git describe .* failed: .*git fetch --tags.* or set MISHU_VERSION/)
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

  it('finds its bundle through the symlink that /usr/bin holds', async () => {
    await writeFile(join(bundle, 'server', 'main.mjs'), 'console.log(process.env.MISHU_WEB_DIR)')
    const links = `${bundle}-links`
    await mkdir(links, { recursive: true })
    await symlink(join(bundle, 'bin', 'mishu-server'), join(links, 'mishu-server'))
    const run = spawnSync(join(links, 'mishu-server'), [], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } })
    await rm(links, { recursive: true, force: true })
    expect(run.stdout.trim()).toBe(`${bundle}/web`)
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

const ELF = Buffer.from('7f454c460201010000000000', 'hex')

describe('findElf', () => {
  it('finds ELF files by content and leaves Mach-O files, scripts and symlinks out', async () => {
    await mkdir(join(dir, 'prebuilds'), { recursive: true })
    await writeFile(join(dir, 'prebuilds', 'pty.node'), Buffer.concat([ELF, Buffer.alloc(32)]))
    await writeFile(join(dir, 'prebuilds', 'spawn-helper'), Buffer.concat([ELF, Buffer.alloc(32)]), { mode: 0o644 })
    await machoAt(join(dir, 'prebuilds', 'mac.node'))
    await writeFile(join(dir, 'run.sh'), '#!/bin/sh\n')
    await symlink(join(dir, 'prebuilds', 'pty.node'), join(dir, 'link'))

    expect((await findElf(dir)).map((path) => path.slice(dir.length + 1)).sort()).toEqual(['prebuilds/pty.node', 'prebuilds/spawn-helper'])
  })

  it('gives an ELF helper that shipped without the execute bit its mode back', async () => {
    const helper = join(dir, 'spawn-helper')
    await writeFile(helper, Buffer.concat([ELF, Buffer.alloc(32)]), { mode: 0o644 })
    await chmod(helper, 0o644)
    expect(await makeHelpersExecutable(await findElf(dir))).toEqual([helper])
    expect((await stat(helper)).mode & 0o111).toBe(0o111)
  })
})

describe('native packages on a Linux host', () => {
  it('names a package that holds an ELF file when the finder reads ELF', async () => {
    const root = join(dir, 'node_modules', '@lydell', 'node-pty-linux-arm64')
    await mkdir(join(root, 'prebuilds'), { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: '@lydell/node-pty-linux-arm64', version: '1.0.0' }))
    await writeFile(join(root, 'prebuilds', 'pty.node'), Buffer.concat([ELF, Buffer.alloc(32)]))
    await mkdir(join(dir, 'apps', 'server'), { recursive: true })
    await writeFile(join(dir, 'apps', 'server', 'package.json'), JSON.stringify({ name: '@mishu/server', dependencies: { '@lydell/node-pty-linux-arm64': '1' } }))

    const closure = productionClosure(dir, join(dir, 'apps', 'server'))
    expect(await nativeReport(closure, findElf)).toEqual({ externals: ['@lydell/node-pty-linux-arm64'], installRoots: ['@lydell/node-pty-linux-arm64'] })
    expect(await nativeReport(closure, findMachO)).toEqual({ externals: [], installRoots: [] })
  })
})

describe('parseTarget', () => {
  it('defaults to the native target of the host, so the existing macOS command is unchanged', () => {
    expect(parseTarget([], 'darwin')).toBe('dmg')
    expect(parseTarget(['--arch', 'x64'], 'darwin')).toBe('dmg')
    expect(parseTarget([], 'linux')).toBe('deb')
  })

  it('builds a deb from a Mac when asked, and refuses a dmg anywhere else', () => {
    expect(parseTarget(['--target', 'deb'], 'darwin')).toBe('deb')
    expect(() => parseTarget(['--target', 'dmg'], 'linux')).toThrow('--target dmg needs a Mac')
    expect(() => parseTarget(['--target', 'rpm'], 'darwin')).toThrow('--target must be dmg or deb, got rpm')
  })
})

describe('deb metadata', () => {
  it('names the file after the Debian architecture', () => {
    expect(debArch('x64')).toBe('amd64')
    expect(debArch('arm64')).toBe('arm64')
    expect(debFileName('0.1.0', 'x64')).toBe('mishu_0.1.0_amd64.deb')
    expect(debFileName('0.1.0', 'arm64')).toBe('mishu_0.1.0_arm64.deb')
  })

  it('writes the control fields the build container does not compute', () => {
    expect(controlFields('0.1.0', 'x64')).toBe(`Package: mishu
Version: 0.1.0
Architecture: amd64
Section: devel
Priority: optional
Maintainer: Mishu <noreply@mishu.invalid>
Recommends: git, python3 (>= 3.11)
Suggests: latexmk
Description: Desktop client for coding agents
 Mishu drives Claude Code, Codex and other coding agents over the
 Agent Client Protocol from one window. The package carries its own
 Node.js runtime and needs no other tool.
`)
  })

  it('ties the desktop entry to the application id the shell gives GTK', () => {
    expect(APP_ID).toBe('app.mishu.shell')
    expect(desktopEntry()).toBe(`[Desktop Entry]
Type=Application
Name=Mishu
Comment=Drive coding agents from one window
Exec=/usr/bin/mishu
Icon=app.mishu.shell
Terminal=false
Categories=Development;
StartupWMClass=app.mishu.shell
`)
    expect(iconPath(256)).toBe('usr/share/icons/hicolor/256x256/apps/app.mishu.shell.png')
  })
})

describe('the systemd unit in the deb', () => {
  const unit = systemdUnit()

  it('runs the bundled server as the user named by the instance, never as root, with state under /var/lib', () => {
    expect(unit).toContain('User=%i\n')
    expect(unit).toContain('ExecStart=/usr/bin/mishu-server\n')
    expect(unit).toContain('Environment=MISHU_DATA_DIR=/var/lib/mishu-server/%i\n')
    expect(unit).toContain('Environment=MISHU_WEB_DIR=/opt/mishu/resources/web\n')
    expect(unit).toContain('EnvironmentFile=/etc/mishu/%i.env\n')
    expect(unit).toContain('Environment=MISHU_REQUIRE_PASSWORD=1\n')
    expect(unit).toContain('StateDirectory=mishu-server/%i\nStateDirectoryMode=0700\n')
    expect(unit).not.toMatch(/^User=root/m)
  })

  it('keeps the sandbox that still lets an agent run: its own home, any folder, a pty, user namespaces, a JIT, the network', () => {
    for (const line of ['NoNewPrivileges=yes', 'ProtectSystem=full', 'PrivateTmp=yes', 'ProtectKernelTunables=yes', 'ProtectKernelModules=yes', 'ProtectKernelLogs=yes', 'ProtectControlGroups=yes', 'ProtectProc=invisible', 'ProtectHostname=yes', 'RestrictSUIDSGID=yes', 'RestrictRealtime=yes', 'LockPersonality=yes', 'SystemCallArchitectures=native', 'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK']) expect(unit).toContain(`${line}\n`)
    expect(SANDBOX).toHaveLength(14)
    for (const missing of ['ProtectClock', 'UMask', 'ProtectHome', 'PrivateDevices', 'RestrictNamespaces', 'MemoryDenyWriteExecute', 'ReadWritePaths', 'PrivateNetwork', 'CapabilityBoundingSet']) expect(unit).not.toContain(missing)
    expect(unit).not.toContain('ProtectSystem=strict')
  })

  it('does not restart for a configuration error or a locked data dir', () => {
    expect(unit).toContain('Restart=on-failure\nRestartPreventExitStatus=2 3\n')
  })

  it('ships an example environment file that listens on loopback, with the open bind only as a warned comment', () => {
    expect(serverEnvExample()).toMatch(/^MISHU_HOST=127\.0\.0\.1$/m)
    expect(serverEnvExample()).toMatch(/^#MISHU_HOST=0\.0\.0\.0$/m)
    expect(serverEnvExample()).toContain('clear text')
  })

  it('ships an example environment file that asks for a hash, not a plain password', () => {
    expect(serverEnvExample()).toContain('MISHU_HASHED_PASSWORD=')
    expect(serverEnvExample()).not.toMatch(/^MISHU_PASSWORD=/m)
  })
})


describe('the Pi agent in the bundle', () => {
  const REPO = join(import.meta.dirname, '..')

  it('is found next to the bundled server, where the registry looks for it', async () => {
    await mkdir(join(dir, 'server'))
    await writeFile(join(dir, 'server', 'pi-agent.mjs'), '')
    await bundleEntry(join(REPO, 'packages', 'pi-agent', 'src', 'index.ts'), join(dir, 'server', 'main.mjs'))

    const { PI_AGENT_ENTRY } = (await import(join(dir, 'server', 'main.mjs'))) as { PI_AGENT_ENTRY: string }

    expect(PI_AGENT_ENTRY).toBe(join(await realpath(dir), 'server', 'pi-agent.mjs'))
  })

  it('is one file that starts and answers initialize, with the Pi SDK left to an installed package', async () => {
    const { externals } = await nativeReport(productionClosure(REPO, join(REPO, 'apps', 'server')))
    expect(externals).toContain('@earendil-works/pi-coding-agent')
    await mkdir(join(dir, 'server'))
    await bundleEntry(join(REPO, 'packages', 'pi-agent', 'src', 'main.ts'), join(dir, 'server', 'pi-agent.mjs'), externals)
    await symlink(join(REPO, 'node_modules'), join(dir, 'server', 'node_modules'))

    const run = spawnSync(process.execPath, [join(dir, 'server', 'pi-agent.mjs')], {
      input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1 } })}\n`,
      env: { ...process.env, PI_CODING_AGENT_DIR: join(dir, 'agent'), PI_OFFLINE: '1' },
      encoding: 'utf8',
      timeout: 30_000,
    })

    const answer = JSON.parse(run.stdout.split('\n')[0] ?? '{}') as { result?: { agentCapabilities?: unknown } }
    expect(answer.result?.agentCapabilities).toMatchObject({ loadSession: true, mcpCapabilities: { http: true } })
  })
})
