import { spawnSync } from 'node:child_process'
import { cp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundleEntry } from './bundle.ts'
import { makeHelpersExecutable, findMachO } from './macho.ts'
import { nativeReport, productionClosure } from './natives.ts'
import { fetchNode } from './node-runtime.ts'
import type { Arch } from './node-runtime.ts'
import { notarizationRequest, notarizeCommands, runCommands, signApp } from './sign.ts'

export const BUNDLE_ID = 'app.mishu.shell'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

function run(command: string, args: readonly string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): void {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${String(result.status)})`)
}

export function parseArch(argv: readonly string[]): Arch {
  const index = argv.indexOf('--arch')
  const value = index === -1 ? (process.arch === 'arm64' ? 'arm64' : 'x64') : argv[index + 1]
  if (value !== 'arm64' && value !== 'x64') throw new Error(`--arch must be arm64 or x64, got ${value ?? 'nothing'}`)
  return value
}

export function infoPlist(version: string, icon: boolean): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Mishu</string>
  <key>CFBundleDisplayName</key><string>Mishu</string>
  <key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string>
  <key>CFBundleExecutable</key><string>Mishu</string>
  <key>CFBundlePackageType</key><string>APPL</string>
${icon ? '  <key>CFBundleIconFile</key><string>Mishu</string>\n' : ''}  <key>CFBundleVersion</key><string>${version}</string>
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
    bundleId: BUNDLE_ID,
    node: 'runtime/node/bin/node',
    npmCli: 'runtime/node/lib/node_modules/npm/bin/npm-cli.js',
    serverEntry: 'server/main.mjs',
    webDir: 'web',
  })
}

async function buildServer(stageResources: string, arch: Arch, cacheDir: string): Promise<void> {
  const closure = productionClosure(REPO, join(REPO, 'apps', 'server'))
  const { externals, installRoots } = await nativeReport(closure)
  const out = join(stageResources, 'server')
  await mkdir(out, { recursive: true })
  await bundleEntry(join(REPO, 'apps', 'server', 'src', 'main.ts'), join(out, 'main.mjs'), externals)
  if (installRoots.length === 0) return
  const stage = join(cacheDir, `native-${arch}`)
  await rm(stage, { recursive: true, force: true })
  await mkdir(stage, { recursive: true })
  await writeFile(join(stage, 'package.json'), '{"private":true}')
  const pinned = installRoots.map((name) => `${name}@${closure.get(name)?.version ?? 'latest'}`)
  run('npm', ['install', '--prefix', stage, '--os=darwin', `--cpu=${arch}`, '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', ...pinned])
  await cp(join(stage, 'node_modules'), join(out, 'node_modules'), { recursive: true, verbatimSymlinks: true })
}

function buildShell(binary: string, arch: Arch): void {
  const goarch = arch === 'arm64' ? 'arm64' : 'amd64'
  const clangArch = arch === 'arm64' ? 'arm64' : 'x86_64'
  const flags = `-mmacosx-version-min=13.0 -arch ${clangArch}`
  run('go', ['build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', binary, '.'], {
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

export interface PackageResult {
  readonly app: string
  readonly dmg: string
}

export async function packageMishu(arch: Arch, outDir: string, env: NodeJS.ProcessEnv): Promise<PackageResult> {
  const version = (JSON.parse(await readFile(join(REPO, 'package.json'), 'utf8')) as { version: string }).version
  const cacheDir = env['MISHU_PACKAGE_CACHE'] ?? join(REPO, '.scratch', 'package-cache')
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

  run('npm', ['-w', 'apps/web', 'run', 'build'], { cwd: REPO })
  await cp(join(REPO, 'apps', 'web', 'dist'), join(resources, 'web'), { recursive: true })

  const nodeDir = await fetchNode(arch, cacheDir)
  const runtime = join(resources, 'runtime', 'node')
  await mkdir(join(runtime, 'bin'), { recursive: true })
  await cp(join(nodeDir, 'bin', 'node'), join(runtime, 'bin', 'node'))
  await cp(join(nodeDir, 'lib', 'node_modules', 'npm'), join(runtime, 'lib', 'node_modules', 'npm'), { recursive: true, verbatimSymlinks: true })
  await rm(join(runtime, 'lib', 'node_modules', 'npm', 'docs'), { recursive: true, force: true })
  await rm(join(runtime, 'lib', 'node_modules', 'npm', 'man'), { recursive: true, force: true })
  await cp(join(nodeDir, 'LICENSE'), join(runtime, 'LICENSE'))

  await buildServer(resources, arch, cacheDir)
  buildShell(join(app, 'Contents', 'MacOS', 'Mishu'), arch)

  const icon = join(REPO, 'apps', 'shell', 'assets', 'Mishu.icns')
  const hasIcon = existsSync(icon)
  if (hasIcon) await cp(icon, join(resources, 'Mishu.icns'))
  await writeFile(join(app, 'Contents', 'Info.plist'), infoPlist(version, hasIcon))
  await writeFile(join(resources, 'shell.json'), shellJson())

  await makeHelpersExecutable(await findMachO(app))
  const entitlements = join(dirname(fileURLToPath(import.meta.url)), 'entitlements.plist')
  await signApp(app, { identity, entitlements })
  run('codesign', ['--verify', '--deep', '--strict', app])

  const staging = join(root, 'dmg')
  await mkdir(staging, { recursive: true })
  await cp(app, join(staging, 'Mishu.app'), { recursive: true, verbatimSymlinks: true })
  await symlink('/Applications', join(staging, 'Applications'))
  run('hdiutil', ['create', '-volname', 'Mishu', '-srcfolder', staging, '-ov', '-format', 'UDZO', dmg])
  await rm(staging, { recursive: true, force: true })

  if (notarize !== undefined) {
    run('codesign', ['--force', '--sign', notarize.identity, '--timestamp', dmg])
    if (notarize.keychainProfile === undefined) console.warn('SIGN_IDENTITY is set but KEYCHAIN_PROFILE is not: signed, not notarized')
    else runCommands(notarizeCommands(dmg, notarize.keychainProfile))
  }
  const size = (await stat(dmg)).size
  console.log(`built ${app}\nbuilt ${dmg} (${String(Math.round(size / 1e6))} MB)`)
  return { app, dmg }
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const arch = parseArch(process.argv.slice(2))
  await packageMishu(arch, join(REPO, 'dist'), process.env)
}
