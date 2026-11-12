import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

interface Break {
  readonly name: string
  readonly file: string
  readonly from: string
  readonly to: string
  readonly mode: 'mock' | 'real'
  readonly scenario: string
}

const PAGE = 'apps/web/src/components/PluginsPage.tsx'

const BREAKS: readonly Break[] = [
  { name: 'the rail Plugins button does nothing', file: 'apps/web/src/components/Rail.tsx', from: "{...(onOpenPlugins === undefined ? {} : { onClick: onOpenPlugins })}", to: '', mode: 'mock', scenario: 'plugins-page' },
  { name: 'the core switch is not locked', file: PAGE, from: 'const locked = plugin.essential || busy', to: 'const locked = busy', mode: 'mock', scenario: 'plugins-page' },
  { name: 'the switch does not toggle', file: PAGE, from: 'onChange={onToggle} />', to: 'onChange={() => undefined} />', mode: 'mock', scenario: 'plugins-page' },
  { name: 'a failed plugin hides its error', file: PAGE, from: "{plugin.state === 'failed' && plugin.error !== undefined && (", to: '{false && (', mode: 'mock', scenario: 'plugins-page' },
  { name: 'uninstall does not say the folder stays', file: PAGE, from: 'The folder itself is not deleted.', to: 'Gone.', mode: 'mock', scenario: 'plugins-page' },
  { name: 'confirming the dialog does not cascade', file: PAGE, from: "const ok = kind === 'disable' ? await disable(plugin, true)", to: "const ok = kind === 'disable' ? await disable(plugin, false)", mode: 'real', scenario: 'real-plugins' },
  { name: 'the dialog does not list the dependents', file: PAGE, from: '{dependents.map((name) => <li key={name} data-testid="dependent">{name}</li>)}', to: '', mode: 'real', scenario: 'real-plugins' },
  { name: 'Retry does not call the server', file: PAGE, from: 'onRetry={() => { void run(plugin.name, () => plugins.retry(plugin.name)) }}', to: 'onRetry={() => undefined}', mode: 'real', scenario: 'real-plugins' },
  { name: 'the server forgets a disable', file: 'packages/plugin-host/src/manager.ts', from: '    this.#denied.add(name)\n', to: '', mode: 'real', scenario: 'real-plugins-restart' },
]

const root = resolve(import.meta.dirname, '../../../..')
const runs = { mock: process.env['RUN_MOCK'], real: process.env['RUN_REAL'] }
if (runs.mock === undefined || runs.real === undefined) {
  console.error('set RUN_MOCK and RUN_REAL to the directories printed by launch.sh in mock and real mode')
  process.exit(2)
}
const only = process.argv.slice(2)
const selected = BREAKS.filter((b) => only.length === 0 || only.some((word) => b.name.includes(word) || b.scenario === word))
const touched = [...new Set(BREAKS.map((b) => b.file))]
const driver = join(root, '.claude/skills/verify-mishu-web/scripts/drive.ts')

const lock = join(root, '.scratch/web-breaks.lock')
const dirty = () => spawnSync('git', ['diff', '--quiet', '--', ...touched], { cwd: root }).status !== 0

// Each break swaps a real source file, so two runs in one checkout would save each other's break as the original.
mkdirSync(join(root, '.scratch'), { recursive: true })
try {
  mkdirSync(lock)
} catch {
  console.error(`another breaks run holds ${lock}; if none is running, remove that directory`)
  process.exit(2)
}

let current: { path: string; original: string } | null = null
const restore = () => {
  if (current) writeFileSync(current.path, current.original)
  current = null
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    restore()
    rmSync(lock, { recursive: true, force: true })
    process.exit(130)
  })
}

let caught = 0
try {
  if (dirty()) {
    console.error(`git diff shows uncommitted changes in ${touched.join(', ')}; commit or restore them first`)
    process.exitCode = 2
  } else {
    for (const b of selected) {
      const path = join(root, b.file)
      const original = readFileSync(path, 'utf8')
      if (original.split(b.from).length !== 2) {
        console.log(`MISSING  ${b.name}: the text to break is not in ${b.file} exactly once`)
        continue
      }
      current = { path, original }
      let verdict: string
      try {
        writeFileSync(path, original.replace(b.from, b.to))
        const run = spawnSync('node', [driver, runs[b.mode] ?? '', b.scenario], { cwd: root, encoding: 'utf8' })
        const firstFail = /^FAIL .*$/m.exec(run.stdout)?.[0] ?? ''
        const red = run.status === 1 && firstFail !== ''
        verdict = red ? `RED      ${b.name} -> ${b.scenario}: ${firstFail.slice(0, 200)}` : `GREEN    ${b.name} -> ${b.scenario} did not catch it`
        if (red) caught += 1
      } finally {
        restore()
      }
      console.log(verdict)
    }
    console.log(`${String(caught)} of ${String(selected.length)} breaks caught`)
    process.exitCode = caught === selected.length ? 0 : 1
    if (dirty()) {
      console.log(`a break was left behind: git diff -- ${touched.join(' ')}`)
      process.exitCode = 1
    }
  }
} finally {
  rmSync(lock, { recursive: true, force: true })
}
