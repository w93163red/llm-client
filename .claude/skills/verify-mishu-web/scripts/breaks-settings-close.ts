import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break } from '../../../../scripts/verify/breaks.ts'

const CSS = 'apps/web/src/components/settings/Settings.module.css'
const DIALOG = 'apps/web/src/components/settings/SettingsDialog.tsx'
const root = resolve(import.meta.dirname, '../../../..')
const run = process.env['RUN_BUILT']
if (run === undefined) {
  console.error('set RUN_BUILT to a built run directory (MISHU_VERIFY_MODE=built)')
  process.exit(2)
}

const FLOATING = '.bar { position: absolute; top: 12px; right: 14px; z-index: 1; }'
const BAR = '.bar { flex: none; display: flex; justify-content: flex-end; padding: 12px 14px 0; }'
const IN_BAR = `<div className={styles['bar']}>
            <IconButton icon={X} label="Close" onClick={onClose} />
          </div>
          <div className={cx(styles['body'], 'scroll')} data-testid="settings-page">`
const IN_BODY = `<div className={styles['bar']} />
          <div className={cx(styles['body'], 'scroll')} data-testid="settings-page">
            <IconButton icon={X} label="Close" onClick={onClose} />`

interface SettingsBreak extends Break {
  readonly guards: readonly string[]
}

const BREAKS: readonly SettingsBreak[] = [
  { name: 'the Close button floats over the scrolling page again', file: CSS, from: BAR, to: FLOATING, guards: ['settings-close', 'real-settings-close', 'settings-close-webkit.ts'] },
  { name: 'the Close button moves into the scrolling page', file: DIALOG, from: IN_BAR, to: IN_BODY, guards: ['apps/web/test/settings.test.tsx'] },
]

const sh = (command: string, args: readonly string[]) => spawnSync(command, args, { cwd: root, encoding: 'utf8', env: { ...process.env } })
const build = () => sh('npm', ['-w', 'apps/web', 'run', 'build'])

try {
  process.exitCode = await runBreaks({
    repo: root,
    breaks: BREAKS,
    filter: process.argv.slice(2),
    key: (b: SettingsBreak) => b.guards.join(' + '),
    test: (b: SettingsBreak) => {
      const failed: string[] = []
      for (const guard of b.guards) {
        const result =
          guard.endsWith('.test.tsx') ? sh('npx', ['vitest', 'run', guard])
          : guard.endsWith('.ts') ? (build().status === 0 ? sh('node', [`.claude/skills/verify-mishu-web/scripts/${guard}`, run]) : { status: 0 })
          : build().status === 0 ? sh('node', ['.claude/skills/verify-mishu-web/scripts/drive.ts', run, guard]) : { status: 0 }
        if (result.status === 1) failed.push(guard)
      }
      return { red: failed.length === b.guards.length, line: `RED in ${failed.join(', ') || 'none'}` }
    },
  })
} finally {
  build()
}
