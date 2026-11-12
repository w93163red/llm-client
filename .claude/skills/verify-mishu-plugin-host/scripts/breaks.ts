import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak } from '../../../../scripts/verify/breaks.ts'

interface Break extends BaseBreak {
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
  { name: 'enable with a cascade does not restart the dependents', file: HOST, from: "if (options.cascade === true && entry.status.state === 'active') await this.#retryMissingServiceFailures()", to: '', scenario: 'manager-dependents' },
  { name: 'plugins.json does not keep local folder paths', file: MANAGER, from: 'local: [...this.#locals.values()].map(({ name, path, addedAt }) => ({ name, path, addedAt })),', to: 'local: [],', scenario: 'manager-local' },
  { name: 'retry imports the entry from the module cache', file: 'packages/plugin-host/src/folder.ts', from: '?v=${String(mtimeMs)}.${String(loads)}`', to: '?v=1`', scenario: 'manager-failing' },
  { name: 'a disable is not saved', file: MANAGER, from: '    this.#denied.add(name)\n', to: '', scenario: 'manager-restart' },
  { name: 'an unreadable plugins.json is read as empty', file: MANAGER, from: "configUnreadable: stored.kind === 'unreadable',", to: 'configUnreadable: false,', scenario: 'manager-restart' },
  { name: 'only the Host is checked, not the Origin', file: LOOPBACK, from: 'return LOOPBACK_NAMES.has(originHost) ? null : `Origin ${origin} is not a loopback origin`', to: 'return null', scenario: 'manager-guard' },
]

const root = resolve(import.meta.dirname, '../../../..')
const runDir = process.env['RUN_DIR']
if (runDir === undefined) {
  console.error('set RUN_DIR to the directory printed by bin/launch.sh')
  process.exit(2)
}
const driver = join(root, '.claude/skills/verify-mishu-plugin-host/scripts/manager.ts')

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => b.scenario,
  test: (b) => {
    const run = spawnSync('node', [driver, runDir, b.scenario], { cwd: root, encoding: 'utf8' })
    const firstFail = /^.*: FAIL .*$/m.exec(run.stdout)?.[0] ?? ''
    return { red: run.status === 1 && firstFail !== '', line: firstFail }
  },
})
