import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

interface Break {
  readonly name: string
  readonly file: string
  readonly from: string
  readonly to: string
  readonly scenario: string
}

const HOST = 'packages/plugin-host/src/host.ts'
const MANAGER = 'packages/plugin-host/src/manager.ts'
const SERVER = 'apps/server/src/server.ts'
const LOOPBACK = 'apps/server/src/loopback.ts'

const BREAKS: readonly Break[] = [
  { name: 'an essential plugin can be disabled', file: HOST, from: "if (entry.plugin.essential === true) throw new PluginOpError('essential'", to: "if (entry.plugin.essential === undefined) throw new PluginOpError('essential'", scenario: 'manager-toggle' },
  { name: 'skill-review routes answer 500 instead of 404 while it is off', file: SERVER, from: "if (!service) throw new HttpError('not-found', 'the skill-review plugin is not running')", to: 'if (service === undefined && service !== undefined) throw new Error()', scenario: 'manager-toggle' },
  { name: 'a provider with active dependents is disabled without asking', file: HOST, from: 'if (dependents.length > 0 && options.cascade !== true) {', to: 'if (dependents.length > 99) {', scenario: 'manager-dependents' },
  { name: 'enable with a cascade does not restart the dependents', file: HOST, from: "if (options.cascade === true && entry.status.state === 'active') await this.#restartDependents()", to: '', scenario: 'manager-dependents' },
  { name: 'plugins.json does not keep local folder paths', file: MANAGER, from: 'local: [...this.#locals.values()].map(({ name, path, addedAt }) => ({ name, path, addedAt })),', to: 'local: [],', scenario: 'manager-local' },
  { name: 'retry imports the entry from the module cache', file: 'packages/plugin-host/src/folder.ts', from: '?v=${String(mtimeMs)}.${String(loads)}`', to: '?v=1`', scenario: 'manager-failing' },
  { name: 'a disable is not saved', file: MANAGER, from: '    this.#denied.add(name)\n', to: '', scenario: 'manager-restart' },
  { name: 'an unreadable plugins.json is read as empty', file: MANAGER, from: "configUnreadable: stored.kind === 'unreadable',", to: 'configUnreadable: false,', scenario: 'manager-restart' },
  { name: 'only the Host is checked, not the Origin', file: LOOPBACK, from: 'if (!hostOk || !originOk) throw', to: 'if (!hostOk) throw', scenario: 'manager-guard' },
]

const root = resolve(import.meta.dirname, '../../../..')
const runDir = process.env['RUN_DIR']
if (runDir === undefined) {
  console.error('set RUN_DIR to the directory printed by bin/launch.sh')
  process.exit(2)
}
const only = process.argv.slice(2)
const selected = BREAKS.filter((b) => only.length === 0 || only.some((word) => b.name.includes(word) || b.scenario === word))
const touched = [...new Set(BREAKS.map((b) => b.file))]
const driver = join(root, '.claude/skills/verify-mishu-plugin-host/scripts/manager.ts')

const lock = join(root, '.scratch/manager-breaks.lock')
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
        const run = spawnSync('node', [driver, runDir, b.scenario], { cwd: root, encoding: 'utf8' })
        const firstFail = /^.*: FAIL .*$/m.exec(run.stdout)?.[0] ?? ''
        const red = run.status === 1 && firstFail !== ''
        verdict = red ? `RED      ${b.name} -> ${b.scenario}: ${firstFail}` : `GREEN    ${b.name} -> ${b.scenario} did not catch it`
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
