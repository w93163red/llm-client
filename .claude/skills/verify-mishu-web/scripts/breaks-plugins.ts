import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak } from '../../../../scripts/verify/breaks.ts'

interface Break extends BaseBreak {
  readonly mode: 'mock' | 'real'
  readonly scenario: string
  readonly ownServer?: true
}

const PAGE = 'apps/web/src/components/PluginsPage.tsx'
const HUB = 'apps/web/src/api/app-events.ts'

const BREAKS: readonly Break[] = [
  { name: 'the rail Plugins button does nothing', file: 'apps/web/src/components/Rail.tsx', from: "{...(onOpenPlugins === undefined ? {} : { onClick: onOpenPlugins })}", to: '', mode: 'mock', scenario: 'plugins-page' },
  { name: 'the core switch is not locked', file: PAGE, from: 'const locked = plugin.essential || busy', to: 'const locked = busy', mode: 'mock', scenario: 'plugins-page' },
  { name: 'the switch does not toggle', file: PAGE, from: 'onChange={onToggle} />', to: 'onChange={() => undefined} />', mode: 'mock', scenario: 'plugins-page' },
  { name: 'a failed plugin hides its error', file: PAGE, from: "{plugin.state === 'failed' && plugin.error !== undefined && (", to: '{false && (', mode: 'mock', scenario: 'plugins-page' },
  { name: 'uninstall does not say the folder stays', file: PAGE, from: 'The folder itself is not deleted.', to: 'Gone.', mode: 'mock', scenario: 'plugins-page' },
  { name: 'confirming the dialog does not cascade', file: PAGE, from: "kind === 'disable' ? await disable(plugin, true)", to: "kind === 'disable' ? await disable(plugin, false)", mode: 'real', scenario: 'real-plugins' },
  { name: 'the dialog does not list the dependents', file: PAGE, from: '{dependents.map((name) => <li key={name} data-testid="dependent">{name}</li>)}', to: '', mode: 'real', scenario: 'real-plugins' },
  { name: 'Retry does not call the server', file: PAGE, from: "onRetry={() => { begin(plugin, 'retry') }}", to: 'onRetry={() => undefined}', mode: 'real', scenario: 'real-plugins' },
  { name: 'the server forgets a disable', file: 'packages/plugin-host/src/manager.ts', from: '    this.#denied.add(name)\n', to: '', mode: 'real', scenario: 'real-plugins-restart', ownServer: true },
  { name: 'the page keeps only the first pushed state', file: 'apps/web/src/state/usePluginsLive.ts', from: 'setValue(state)', to: 'setValue((current) => current ?? state)', mode: 'real', scenario: 'real-plugins-live', ownServer: true },
  { name: 'a dropped stream shows no notice', file: HUB, from: 'for (const subscriber of subscribers) subscriber.problem(UNREACHABLE)', to: '', mode: 'real', scenario: 'real-plugins-live', ownServer: true },
  { name: 'the page polls instead of listening', file: 'apps/web/src/api/plugins.ts', from: "watch: (handlers) => events.watch('plugins', PluginsFrame, handlers),", to: "watch: (handlers) => {\n      void send(BASE, 'GET')\n      return events.watch('plugins', PluginsFrame, handlers)\n    },", mode: 'real', scenario: 'real-plugins-live', ownServer: true },
  { name: 'a hung row offers no Restart server', file: PAGE, from: '            {restart}\n          </div>', to: '          </div>', mode: 'mock', scenario: 'plugins-restart' },
  { name: 'the restart dialog sends normal mode even in safe mode', file: PAGE, from: 'plugins.restartServer(value.safeMode)', to: 'plugins.restartServer(false)', mode: 'real', scenario: 'real-plugins-restart-server', ownServer: true },
  { name: 'the page never notices the new server', file: PAGE, from: 'serverId !== undefined && serverId !== restarting', to: 'false', mode: 'mock', scenario: 'plugins-restart' },
  { name: 'a plain browser session gets a Restart button that cannot work', file: PAGE, from: "if (server.restart === 'manual') return", to: "if (server.restart === 'never') return", mode: 'mock', scenario: 'plugins-restart' },
  { name: 'the hub does not reopen a stream the browser closed', file: HUB, from: 'if (subscribers.size > 0) timer = setTimeout(connect, RECONNECT_MS)', to: '', mode: 'real', scenario: 'real-plugins-restart-server', ownServer: true },
  { name: 'a topic subscribed late misses its first frame', file: HUB, from: 'for (const topic of topics) attach(current, topic)', to: 'for (const subscriber of subscribers) attach(current, subscriber.topic)', mode: 'real', scenario: 'real-plugins-live', ownServer: true },
  { name: 'the app stream stays open when the page is cached', file: HUB, from: "window.addEventListener('pagehide', leavePage)", to: '', mode: 'real', scenario: 'real-bfcache' },
  { name: 'the Skills page shows no skills from the stream', file: 'apps/web/src/components/settings/SkillsSettings.tsx', from: 'skills={frame?.skills ?? []}', to: 'skills={[]}', mode: 'mock', scenario: 'settings-skills' },
  { name: 'the Skills page polls the skill table again', file: 'apps/web/src/api/skill-review.ts', from: "watch: (handlers) => events.watch('skill-review', SkillReviewFrame, handlers),", to: "watch: (handlers) => {\n      void send(`${BASE}/skills`, 'GET')\n      return events.watch('skill-review', SkillReviewFrame, handlers)\n    },", mode: 'real', scenario: 'real-skill-review' },
  { name: 'switches stay usable in safe mode', file: PAGE, from: 'const locked = plugin.essential || busy || safeMode ||', to: 'const locked = plugin.essential || busy ||', mode: 'mock', scenario: 'plugins-safe-mode' },
  { name: 'Restart normally asks for safe mode again', file: PAGE, from: 'plugins.setSafeMode(false)', to: 'plugins.setSafeMode(true)', mode: 'mock', scenario: 'plugins-safe-mode' },
  { name: 'the crash-loop offer is never shown', file: PAGE, from: '{value?.crashLoop !== undefined && (', to: '{false && (', mode: 'mock', scenario: 'plugins-safe-mode' },
  { name: 'Start in safe mode does nothing', file: PAGE, from: "onClick={() => { void run('safe-mode', () => plugins.setSafeMode(true)) }}", to: 'onClick={() => undefined}', mode: 'real', scenario: 'real-plugins-safe-mode', ownServer: true },
  { name: 'Start anyway sends no confirmation', file: PAGE, from: 'plugins[verb](plugin.name, confirmHung)', to: 'plugins[verb](plugin.name, false)', mode: 'real', scenario: 'real-plugins-hung', ownServer: true },
  { name: 'a failed row hides the unfinished-start warning', file: PAGE, from: '{plugin.hungAttempts > 0 && <div', to: '{false && <div', mode: 'real', scenario: 'real-plugins-hung', ownServer: true },
  { name: 'the dialog does not say a second copy would run', file: PAGE, from: 'and a new start runs a second copy next to it.', to: 'and a new start is fine.', mode: 'mock', scenario: 'plugins-safe-mode' },
]

const root = resolve(import.meta.dirname, '../../../..')
const runs = { mock: process.env['RUN_MOCK'], real: process.env['RUN_REAL'] }
if (runs.mock === undefined || runs.real === undefined) {
  console.error('set RUN_MOCK and RUN_REAL to the directories printed by launch.sh in mock and real mode')
  process.exit(2)
}
const driver = join(root, '.claude/skills/verify-mishu-web/scripts/drive.ts')

const rebuild = () => spawnSync('npm', ['-w', 'apps/web', 'run', 'build'], { cwd: root, encoding: 'utf8' })
const built = { web: false }

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => b.scenario,
  test: (b) => {
    if (b.ownServer === true && b.file.startsWith('apps/web/')) {
      rebuild()
      built.web = true
    }
    const run = spawnSync('node', [driver, runs[b.mode] ?? '', b.scenario], { cwd: root, encoding: 'utf8' })
    const firstFail = /^FAIL .*$/m.exec(run.stdout)?.[0] ?? ''
    return { red: run.status === 1 && firstFail !== '', line: firstFail.slice(0, 200) }
  },
})
if (built.web) rebuild()
