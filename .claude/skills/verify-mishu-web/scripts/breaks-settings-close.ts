import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break } from '../../../../scripts/verify/breaks.ts'

const DIALOG = 'apps/web/src/components/settings/SettingsDialog.tsx'
const root = resolve(import.meta.dirname, '../../../..')
const run = process.env['RUN_BUILT']
if (run === undefined) {
  console.error('set RUN_BUILT to a built run directory (MISHU_VERIFY_MODE=built)')
  process.exit(2)
}

const BAR = '<div className="flex flex-none justify-end px-3.5 pt-3">'
const FLOATING = '<div className="absolute top-3 right-3.5 z-10 flex justify-end">'
const IN_BAR = `<div className="flex flex-none justify-end px-3.5 pt-3">
          <IconButton icon={X} label="Close" onClick={onClose} />
        </div>
        <div className="scroll min-h-0 flex-1 py-4 pr-7 pb-7 pl-6" data-testid="settings-page">`
const IN_BODY = `<div className="flex flex-none justify-end px-3.5 pt-3" />
        <div className="scroll min-h-0 flex-1 py-4 pr-7 pb-7 pl-6" data-testid="settings-page">
          <IconButton icon={X} label="Close" onClick={onClose} />`

interface SettingsBreak extends Break {
  readonly guards: readonly string[]
}

const BREAKS: readonly SettingsBreak[] = [
  { name: 'the Close button floats over the scrolling page again', file: DIALOG, from: BAR, to: FLOATING, guards: ['settings-close', 'real-settings-close', 'settings-close-webkit.ts'] },
  { name: 'the Close button moves into the scrolling page', file: DIALOG, from: IN_BAR, to: IN_BODY, guards: ['apps/web/test/settings.test.tsx'] },
]

const sh = (command: string, args: readonly string[]) => spawnSync(command, args, { cwd: root, encoding: 'utf8' })
const build = () => sh('bun', ['run', '--cwd', 'apps/web', 'build'])

try {
  process.exitCode = await runBreaks({
    repo: root,
    breaks: BREAKS,
    filter: process.argv.slice(2),
    key: (b: SettingsBreak) => b.guards.join(' + '),
    test: (b: SettingsBreak) => {
      if (b.guards.some((guard) => !guard.endsWith('.test.tsx'))) {
        const built = build()
        if (built.status !== 0) return { red: false, line: `apps/web did not build: ${built.stderr.slice(-200)}` }
      }
      const failed: string[] = []
      for (const guard of b.guards) {
        const result =
          guard.endsWith('.test.tsx') ? sh('bunx', ['vitest', 'run', guard])
          : guard.endsWith('.ts') ? sh('node', [`.claude/skills/verify-mishu-web/scripts/${guard}`, run])
          : sh('node', ['.claude/skills/verify-mishu-web/scripts/drive.ts', run, guard])
        if (result.status === 1) failed.push(guard)
      }
      return { red: failed.length === b.guards.length, line: `RED in ${failed.join(', ') || 'none'}` }
    },
  })
} finally {
  build()
}
