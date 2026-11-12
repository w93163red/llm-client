import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak } from '../../../../scripts/verify/breaks.ts'

interface Break extends BaseBreak {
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
const driver = join(root, '.claude/skills/verify-mishu-web/scripts/drive.ts')

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => b.scenario,
  test: (b) => {
    const run = spawnSync('node', [driver, runs[b.mode] ?? '', b.scenario], { cwd: root, encoding: 'utf8' })
    const firstFail = /^FAIL .*$/m.exec(run.stdout)?.[0] ?? ''
    return { red: run.status === 1 && firstFail !== '', line: firstFail.slice(0, 200) }
  },
})
