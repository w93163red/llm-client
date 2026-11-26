import { cp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundleEntry } from './bundle.ts'
import { APP_ID, controlFields, debArch, debFileName, desktopEntry, ICON_SIZES, iconPath, INSTALL_DIR, SERVICE_FILE, serverEnvExample, SYSTEMD_DIR, systemdUnit } from './deb.ts'
import { makeHelpersExecutable, findElf, findMachO } from './macho.ts'
import { nativeReport, productionClosure } from './natives.ts'
import { fetchNode } from './node-runtime.ts'
import type { Arch, NodeOs } from './node-runtime.ts'
import { run } from './run.ts'
import { notarizationRequest, notarizeCommands, signApp } from './sign.ts'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

export function parseArch(argv: readonly string[]): Arch {
  const index = argv.indexOf('--arch')
  const value = index === -1 ? (process.arch === 'arm64' ? 'arm64' : 'x64') : argv[index + 1]
  if (value !== 'arm64' && value !== 'x64') throw new Error(`--arch must be arm64 or x64, got ${value ?? 'nothing'}`)
  return value
}

export type Target = 'dmg' | 'deb'

export function parseTarget(argv: readonly string[], platform: NodeJS.Platform = process.platform): Target {
  const index = argv.indexOf('--target')
  const value = index === -1 ? (platform === 'darwin' ? 'dmg' : 'deb') : argv[index + 1]
  if (value !== 'dmg' && value !== 'deb') throw new Error(`--target must be dmg or deb, got ${value ?? 'nothing'}`)
  if (value === 'dmg' && platform !== 'darwin') throw new Error('--target dmg needs a Mac: it uses codesign and hdiutil')
  return value
}

export function infoPlist(version: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Mishu</string>
  <key>CFBundleDisplayName</key><string>Mishu</string>
  <key>CFBundleIdentifier</key><string>${APP_ID}</string>
  <key>CFBundleExecutable</key><string>Mishu</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleIconFile</key><string>Mishu</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key>
  <dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
`
}

export function shellJson(): string {
  return JSON.stringify({
    packaged: true,
    bundleId: APP_ID,
    node: 'runtime/node/bin/node',
    npmCli: 'runtime/node/lib/node_modules/npm/bin/npm-cli.js',
    serverEntry: 'server/main.mjs',
    webDir: 'web',
  })
}

export function serverLauncher(): string {
  return `#!/bin/sh
here=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
MISHU_WEB_DIR=\${MISHU_WEB_DIR:-$here/web}
export MISHU_WEB_DIR
exec "$here/runtime/node/bin/node" "$here/server/main.mjs" "$@"
`
}

export async function buildServer(stageResources: string, os: NodeOs, arch: Arch, cacheDir: string): Promise<void> {
  const closure = productionClosure(REPO, join(REPO, 'apps', 'server'))
  const { externals, installRoots } = await nativeReport(closure)
  const out = join(stageResources, 'server')
  await mkdir(out, { recursive: true })
  await bundleEntry(join(REPO, 'apps', 'server', 'src', 'main.ts'), join(out, 'main.mjs'), externals)
  // The ACP agent for Pi runs as its own process, so it is its own file next to the server. The Pi SDK stays an installed package, like the other native-bearing ones below.
  await bundleEntry(join(REPO, 'packages', 'pi-agent', 'src', 'main.ts'), join(out, 'pi-agent.mjs'), externals)
  if (installRoots.length === 0) return
  const stage = join(cacheDir, `native-${os}-${arch}`)
  await rm(stage, { recursive: true, force: true })
  await mkdir(stage, { recursive: true })
  await writeFile(join(stage, 'package.json'), '{"private":true}')
  const pinned = installRoots.flatMap((name) => {
    const node = closure.get(name)
    return node ? [`${name}@${node.version}`] : []
  })
  run(['npm', 'install', '--prefix', stage, `--os=${os}`, `--cpu=${arch}`, ...(os === 'linux' ? ['--libc=glibc'] : []), '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', ...pinned])
  await cp(join(stage, 'node_modules'), join(out, 'node_modules'), { recursive: true, verbatimSymlinks: true })
}

function buildShell(binary: string, arch: Arch): void {
  const goarch = arch === 'arm64' ? 'arm64' : 'amd64'
  const clangArch = arch === 'arm64' ? 'arm64' : 'x86_64'
  const flags = `-mmacosx-version-min=13.0 -arch ${clangArch}`
  run(['go', 'build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', binary, '.'], {
    cwd: join(REPO, 'apps', 'shell'),
    env: {
      ...process.env,
      GOOS: 'darwin',
      GOARCH: goarch,
      CGO_ENABLED: '1',
      CC: `clang -arch ${clangArch}`,
      MACOSX_DEPLOYMENT_TARGET: '13.0',
      CGO_CFLAGS: flags,
      CGO_LDFLAGS: flags,
    },
  })
}

async function rootVersion(): Promise<string> {
  return (JSON.parse(await readFile(join(REPO, 'package.json'), 'utf8')) as { version: string }).version
}

function packageCache(env: NodeJS.ProcessEnv): string {
  return env['MISHU_PACKAGE_CACHE'] ?? join(REPO, '.scratch', 'package-cache')
}

async function stageResources(resources: string, os: NodeOs, arch: Arch, cacheDir: string): Promise<void> {
  run(['npm', '-w', 'apps/web', 'run', 'build'], { cwd: REPO })
  await cp(join(REPO, 'apps', 'web', 'dist'), join(resources, 'web'), { recursive: true })

  const nodeDir = await fetchNode(arch, cacheDir, os)
  const runtime = join(resources, 'runtime', 'node')
  await mkdir(join(runtime, 'bin'), { recursive: true })
  await cp(join(nodeDir, 'bin', 'node'), join(runtime, 'bin', 'node'))
  await cp(join(nodeDir, 'lib', 'node_modules', 'npm'), join(runtime, 'lib', 'node_modules', 'npm'), { recursive: true, verbatimSymlinks: true })
  await rm(join(runtime, 'lib', 'node_modules', 'npm', 'docs'), { recursive: true, force: true })
  await rm(join(runtime, 'lib', 'node_modules', 'npm', 'man'), { recursive: true, force: true })
  await cp(join(nodeDir, 'LICENSE'), join(runtime, 'LICENSE'))
  await cp(join(REPO, 'THIRD_PARTY_NOTICES.md'), join(resources, 'THIRD_PARTY_NOTICES.md'))

  await buildServer(resources, os, arch, cacheDir)
}

export async function packageMishu(arch: Arch, outDir: string, env: NodeJS.ProcessEnv): Promise<void> {
  const version = await rootVersion()
  const cacheDir = packageCache(env)
  const identity = env['SIGN_IDENTITY']
  const notarize = notarizationRequest({ identity, keychainProfile: env['KEYCHAIN_PROFILE'] })
  const name = `Mishu-${version}-${arch}`
  const root = join(outDir, name)
  const app = join(root, 'Mishu.app')
  const resources = join(app, 'Contents', 'Resources')
  const dmg = join(outDir, `${name}.dmg`)

  await rm(root, { recursive: true, force: true })
  await rm(dmg, { force: true })
  await mkdir(join(app, 'Contents', 'MacOS'), { recursive: true })
  await mkdir(resources, { recursive: true })

  await stageResources(resources, 'darwin', arch, cacheDir)
  buildShell(join(app, 'Contents', 'MacOS', 'Mishu'), arch)

  await cp(join(REPO, 'apps', 'shell', 'assets', 'Mishu.icns'), join(resources, 'Mishu.icns'))
  await writeFile(join(app, 'Contents', 'Info.plist'), infoPlist(version))
  await writeFile(join(resources, 'shell.json'), shellJson())
  await mkdir(join(resources, 'bin'), { recursive: true })
  await writeFile(join(resources, 'bin', 'mishu-server'), serverLauncher(), { mode: 0o755 })

  await makeHelpersExecutable(await findMachO(app))
  const entitlements = join(dirname(fileURLToPath(import.meta.url)), 'entitlements.plist')
  await signApp(app, { identity, entitlements })
  run(['codesign', '--verify', '--deep', '--strict', app])

  const staging = join(root, 'dmg')
  await mkdir(staging, { recursive: true })
  await cp(app, join(staging, 'Mishu.app'), { recursive: true, verbatimSymlinks: true })
  await symlink('/Applications', join(staging, 'Applications'))
  run(['hdiutil', 'create', '-volname', 'Mishu', '-srcfolder', staging, '-ov', '-format', 'UDZO', dmg])
  await rm(staging, { recursive: true, force: true })

  if (notarize !== undefined) {
    run(['codesign', '--force', '--sign', notarize.identity, '--timestamp', dmg])
    if (notarize.keychainProfile === undefined) console.warn('SIGN_IDENTITY is set but KEYCHAIN_PROFILE is not: signed, not notarized')
    else for (const argv of notarizeCommands(dmg, notarize.keychainProfile)) run(argv)
  }
  const size = (await stat(dmg)).size
  console.log(`built ${app}\nbuilt ${dmg} (${String(Math.round(size / 1e6))} MB)`)
}

export async function packageDeb(arch: Arch, outDir: string, env: NodeJS.ProcessEnv): Promise<void> {
  const version = await rootVersion()
  const cacheDir = packageCache(env)
  const name = `mishu_${version}_${debArch(arch)}`
  const root = join(outDir, name)
  const pkg = join(root, 'pkg')
  const install = join(pkg, INSTALL_DIR.slice(1))
  const resources = join(install, 'resources')
  const deb = join(outDir, debFileName(version, arch))

  await rm(root, { recursive: true, force: true })
  await rm(deb, { force: true })
  await mkdir(resources, { recursive: true })

  await stageResources(resources, 'linux', arch, cacheDir)
  await writeFile(join(resources, 'shell.json'), shellJson())
  await mkdir(join(resources, 'bin'), { recursive: true })
  await writeFile(join(resources, 'bin', 'mishu-server'), serverLauncher(), { mode: 0o755 })
  await makeHelpersExecutable(await findElf(resources))

  await mkdir(join(pkg, 'usr', 'bin'), { recursive: true })
  await symlink(`${INSTALL_DIR}/mishu`, join(pkg, 'usr', 'bin', 'mishu'))
  await symlink(`${INSTALL_DIR}/resources/bin/mishu-server`, join(pkg, 'usr', 'bin', 'mishu-server'))
  await mkdir(join(pkg, SYSTEMD_DIR), { recursive: true })
  await writeFile(join(pkg, SYSTEMD_DIR, SERVICE_FILE), systemdUnit())
  await mkdir(join(pkg, 'etc', 'mishu'), { recursive: true })
  await mkdir(join(pkg, 'usr', 'share', 'doc', 'mishu'), { recursive: true })
  await writeFile(join(pkg, 'usr', 'share', 'doc', 'mishu', 'mishu-server.env.example'), serverEnvExample())
  await cp(join(REPO, 'docs', 'headless.md'), join(pkg, 'usr', 'share', 'doc', 'mishu', 'headless.md'))
  await mkdir(join(pkg, 'usr', 'share', 'applications'), { recursive: true })
  await writeFile(join(pkg, 'usr', 'share', 'applications', `${APP_ID}.desktop`), desktopEntry())
  const assets = join(REPO, 'apps', 'shell', 'assets')
  for (const size of ICON_SIZES) {
    await mkdir(join(pkg, dirname(iconPath(size))), { recursive: true })
    await cp(join(assets, 'linux', `mishu-${String(size)}.png`), join(pkg, iconPath(size)))
  }
  await mkdir(join(pkg, 'usr', 'share', 'icons', 'hicolor', 'scalable', 'apps'), { recursive: true })
  await cp(join(assets, 'app-icon.svg'), join(pkg, 'usr', 'share', 'icons', 'hicolor', 'scalable', 'apps', `${APP_ID}.svg`))
  await mkdir(join(pkg, 'DEBIAN'), { recursive: true })
  await writeFile(join(pkg, 'DEBIAN', 'control'), controlFields(version, arch))

  const goCache = join(cacheDir, `go-${arch}`)
  await mkdir(join(goCache, 'build'), { recursive: true })
  await mkdir(join(goCache, 'mod'), { recursive: true })
  const image = `mishu-linux-deb-builder:${arch}`
  const platform = `linux/${arch === 'x64' ? 'amd64' : 'arm64'}`
  const builder = join(dirname(fileURLToPath(import.meta.url)), 'linux')
  run(['docker', 'build', '--quiet', '--platform', platform, '--tag', image, builder], { stdio: ['ignore', 'ignore', 'inherit'] })
  const user = typeof process.getuid === 'function' && typeof process.getgid === 'function' ? ['--user', `${String(process.getuid())}:${String(process.getgid())}`] : []
  run([
    'docker', 'run', '--rm', '--init', '--platform', platform, '--name', `mishu-linux-deb-build-${arch}`,
    ...user,
    '-e', 'HOME=/tmp', '-e', 'GOCACHE=/cache/build', '-e', 'GOMODCACHE=/cache/mod', '-e', `DEB_NAME=${debFileName(version, arch)}`,
    '-v', `${join(REPO, 'apps', 'shell')}:/src:ro`,
    '-v', `${pkg}:/pkg`,
    '-v', `${outDir}:/out`,
    '-v', `${goCache}:/cache`,
    '-v', `${join(builder, 'build-deb.sh')}:/build-deb.sh:ro`,
    image, '/build-deb.sh',
  ])
  await rm(root, { recursive: true, force: true })
  const size = (await stat(deb)).size
  console.log(`built ${deb} (${String(Math.round(size / 1e6))} MB)`)
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2)
  const arch = parseArch(args)
  const target = parseTarget(args)
  await (target === 'deb' ? packageDeb : packageMishu)(arch, join(REPO, 'dist'), process.env)
}
