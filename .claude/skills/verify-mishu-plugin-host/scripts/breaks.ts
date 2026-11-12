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
const BOOT_LOG = 'apps/server/src/boot-log.ts'
const APP_EVENTS = 'apps/server/src/app-events.ts'
const CONFIG = 'apps/server/src/config.ts'
const HTTP = 'apps/server/src/http.ts'
const MAIN = 'apps/server/src/main.ts'
const SKILL_TOPIC = 'apps/server/src/skill-review-topic.ts'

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
  { name: 'safe mode lets a plugin be enabled', file: HOST, from: 'if (this.#safeMode && entry.plugin.essential !== true) throw', to: 'if (false) throw', scenario: 'manager-safe-mode' },
  { name: 'safe mode saves a stop as a user choice', file: MANAGER, from: 'await (on ? this.host.enterSafeMode() : this.host.leaveSafeMode())', to: "await (on ? this.host.enterSafeMode() : this.host.leaveSafeMode())\n      this.#denied.add('agent-comms')\n      await this.#save()", scenario: 'manager-safe-mode' },
  { name: 'leaving safe mode also starts what the user turned off', file: HOST, from: "entry.status.state === 'disabled' && entry.status.reason === 'safe-mode')\n", to: "entry.status.state === 'disabled')\n", scenario: 'manager-safe-mode' },
  { name: 'MISHU_SAFE_MODE does nothing', file: CONFIG, from: "safeMode: env['MISHU_SAFE_MODE'] === '1' ||", to: 'safeMode: false ||', scenario: 'manager-safe-mode' },
  { name: '--safe-mode does nothing', file: CONFIG, from: "|| argv.includes('--safe-mode')", to: '|| false', scenario: 'manager-safe-mode' },
  { name: 'two crashes already count as a loop', file: BOOT_LOG, from: 'const CRASH_LIMIT = 3', to: 'const CRASH_LIMIT = 2', scenario: 'manager-crash-loop' },
  { name: 'a clean boot does not end the loop', file: BOOT_LOG, from: 'run = record.endedAt === undefined ? run + 1 : 0', to: 'run = record.endedAt === undefined ? run + 1 : run', scenario: 'manager-crash-loop' },
  { name: 'a clean shutdown is never recorded', file: SERVER, from: '      await bootLog.markClean()\n', to: '', scenario: 'manager-crash-loop' },
  { name: 'the crash-loop offer stays once in safe mode', file: MANAGER, from: 'this.#crashLoop === undefined || this.host.safeMode ? {}', to: 'this.#crashLoop === undefined ? {}', scenario: 'manager-crash-loop' },
  { name: 'a retry that would run a second copy needs no confirmation', file: HOST, from: 'if (hungCount(entry) > 0 && options.confirmHung !== true) {', to: 'if (hungCount(entry) > 99) {', scenario: 'manager-hung' },
  { name: 'an unfinished start is forgotten when it is replaced', file: HOST, from: 'if (attempt?.applying === true) entry.abandoned', to: 'if (attempt?.applying === undefined) entry.abandoned', scenario: 'manager-hung' },
  { name: 'the route drops confirmHung', file: SERVER, from: '...(confirmHung === undefined ? {} : { confirmHung }) }', to: '}', scenario: 'manager-hung' },
  { name: 'hung-attempt answers 500', file: HTTP, from: "'hung-attempt': 409,", to: "'hung-attempt': 500,", scenario: 'manager-hung' },
  { name: 'the stream does not open with the current state', file: APP_EVENTS, from: '    push(name, topic)\n    return topic.subscribe', to: '    return topic.subscribe', scenario: 'manager-events' },
  { name: 'changes are not pushed', file: SERVER, from: 'subscribe: (changed) => pluginManager.subscribe(changed) }', to: 'subscribe: () => () => undefined }', scenario: 'manager-events' },
  { name: 'the event stream skips the loopback guard', file: SERVER, from: "    requireLoopback(req)\n    const end = serveAppEvents(", to: '    const end = serveAppEvents(', scenario: 'manager-guard' },
  { name: 'the shell flag is ignored, so the page offers a button that cannot work', file: CONFIG, from: "shell: env['MISHU_SHELL'] === '1',", to: 'shell: false,', scenario: 'manager-restart-info' },
  { name: 'every start reports the same server id', file: SERVER, from: '        id: epoch,', to: "        id: 'fixed',", scenario: 'manager-restart-info' },
  { name: 'the start crashes the shell counted are never reported', file: SERVER, from: 'list.safeMode && options.startCrashes !== undefined', to: 'list.safeMode && false', scenario: 'manager-restart-info' },
  { name: 'a start after repeated crashes prints no hint', file: SERVER, from: 'if (bootLog.crashLoop !== undefined && options.safeMode !== true) console.error(SAFE_MODE_HINT)', to: '', scenario: 'manager-crash-loop' },
  { name: 'a start that throws prints no hint', file: MAIN, from: '    if (!config.safeMode) console.error(SAFE_MODE_HINT)\n', to: '', scenario: 'manager-start-crash' },
  { name: 'the hint is printed in safe mode too', file: MAIN, from: 'if (!config.safeMode) console.error(SAFE_MODE_HINT)', to: 'console.error(SAFE_MODE_HINT)', scenario: 'manager-start-crash' },
  { name: 'the skill-review topic is not on the app stream', file: SERVER, from: "        'skill-review': skillReviewTopic,\n", to: '', scenario: 'manager-skill-frames' },
  { name: 'a settings change does not refresh the skill-review frame', file: SERVER, from: "    const settings = await skillReview().update(patch)\n    void skillReviewTopic.poke()", to: '    const settings = await skillReview().update(patch)', scenario: 'manager-skill-frames' },
  { name: 'the skill library is not watched', file: SKILL_TOPIC, from: 'this.#watcher = watch(library, { recursive: true }, () => {', to: 'this.#watcher = watch(library, { recursive: true }, () => {\n        return', scenario: 'manager-skill-frames' },
  { name: 'turning the plugin off or on does not refresh the frame', file: SKILL_TOPIC, from: 'manager.subscribe(() => { void this.poke() })', to: 'manager.subscribe(() => undefined)', scenario: 'manager-skill-frames' },
  { name: 'an auto-update change does not refresh the frame', file: SERVER, from: "autoUpdate)\n    void skillReviewTopic.poke()", to: 'autoUpdate)', scenario: 'manager-skill-frames' },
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
