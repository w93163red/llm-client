import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runBreaks } from '../../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak } from '../../../../../scripts/verify/breaks.ts'

type Runner = 'vitest' | 'go-linux'

interface Break extends BaseBreak {
  readonly runner: Runner
  readonly test: string
}

const REPO = resolve(import.meta.dirname, '../../../../..')
const SHELL = 'apps/shell'

const BREAKS: readonly Break[] = [
  { name: 'the page applies the macOS shell rules on Linux', file: 'apps/web/src/lib/titlebar.ts', from: "? 'macos' : 'linux'", to: "? 'macos' : 'macos'", runner: 'vitest', test: 'apps/web/test/titlebar.test.tsx' },
  { name: 'a Linux shell ignores XDG_DATA_HOME', file: `${SHELL}/datadir_other.go`, from: 'filepath.IsAbs(dir)', to: 'false', runner: 'go-linux', test: 'TestLinuxDataDirFollowsXDGDataHomeWhenItIsAbsolute' },
  { name: 'a Linux install looks for Contents/Resources style folders', file: `${SHELL}/config.go`, from: 'return filepath.Join(dir, "resources")', to: 'return filepath.Join(dir, "Resources")', runner: 'go-linux', test: 'TestLinuxInstallKeepsItsFilesInResourcesBesideTheExecutable' },
  { name: 'the Linux window has no application id', file: `${SHELL}/platform_linux.go`, from: 'ApplicationID: linuxApplicationID, ', to: '', runner: 'go-linux', test: 'TestLinuxWindowIsIdentifiedByTheDesktopFileID' },
  { name: 'the verify quit signal is the one WebKit owns', file: `${SHELL}/verify_signal_linux.go`, from: 'syscall.SIGHUP', to: 'syscall.SIGUSR1', runner: 'go-linux', test: 'TestTheVerifyQuitSignalIsNotTheOneWebKitTakesForItsGarbageCollector' },
  { name: 'a termination signal waits for the quit dialog forever', file: `${SHELL}/watchdog.go`, from: 'func armQuitWatchdog(exit func()) { time.AfterFunc(quitWatchdogDelay, exit) }', to: 'func armQuitWatchdog(exit func()) { _ = exit }', runner: 'go-linux', test: 'TestAQuitStuckBehindADialogEndsTheShellAfterTheDelay' },
  { name: 'the default package target ignores the host', file: 'scripts/package/package.ts', from: "(platform === 'darwin' ? 'dmg' : 'deb')", to: "'dmg'", runner: 'vitest', test: 'test/package.test.ts' },
  { name: 'a dmg is attempted on Linux', file: 'scripts/package/package.ts', from: "if (value === 'dmg' && platform !== 'darwin') throw", to: 'if (false) throw', runner: 'vitest', test: 'test/package.test.ts' },
  { name: 'the Linux Node tarball is pinned to the wrong hash', file: 'scripts/package/node-runtime.ts', from: "arm64: '261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8'", to: "arm64: 'ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd'", runner: 'vitest', test: 'test/package.test.ts' },
  { name: 'ELF files are not found', file: 'scripts/package/macho.ts', from: "new Set(['7f454c46'])", to: "new Set(['7f454c47'])", runner: 'vitest', test: 'test/package.test.ts' },
  { name: 'the desktop entry starts another program', file: 'scripts/package/deb.ts', from: 'Exec=/usr/bin/mishu\n', to: 'Exec=/usr/bin/mishu-app\n', runner: 'vitest', test: 'test/package.test.ts' },
  { name: 'the package stops recommending python3, which the paper pipeline runs', file: 'scripts/package/deb.ts', from: 'Recommends: git, python3 (>= 3.11)', to: 'Recommends: git', runner: 'vitest', test: 'test/package.test.ts' },
  { name: 'the x64 package is named x64', file: 'scripts/package/deb.ts', from: "arch === 'x64' ? 'amd64' : 'arm64'", to: "arch === 'x64' ? 'x64' : 'arm64'", runner: 'vitest', test: 'test/package.test.ts' },
]

function goLinux(test: string): number | null {
  const cache = join(REPO, '.scratch', 'package-cache', 'go-arm64')
  mkdirSync(join(cache, 'build'), { recursive: true })
  mkdirSync(join(cache, 'mod'), { recursive: true })
  return spawnSync('docker', [
    'run', '--rm', '--init', '--platform', 'linux/arm64', '--name', 'mishu-linux-deb-breaks',
    '-e', 'GOCACHE=/cache/build', '-e', 'GOMODCACHE=/cache/mod', '-e', 'GOFLAGS=-buildvcs=false',
    '-v', `${join(REPO, SHELL)}:/src:ro`, '-v', `${cache}:/cache`, '-w', '/src',
    'mishu-linux-deb-builder:arm64', 'go', 'test', '-tags', 'gtk3', '-run', `^${test}$`, '.',
  ], { stdio: 'ignore' }).status
}

const status = await runBreaks<Break>({
  repo: REPO,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => b.test,
  test: (b) => {
    const code = b.runner === 'vitest' ? spawnSync('bunx', ['vitest', 'run', b.test], { cwd: REPO, stdio: 'ignore' }).status : goLinux(b.test)
    // go test and vitest exit 1 when a test fails; docker's own errors (125 to 127) must not count as a caught break.
    return { red: code === 1, line: `exit ${String(code)}` }
  },
})
process.exit(status)
