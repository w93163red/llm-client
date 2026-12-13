import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break } from '../../../../scripts/verify/breaks.ts'

const LAYOUT = 'apps/web/src/lib/layout.ts'
const HANDLE = 'apps/web/src/components/ResizeHandle.tsx'
const HANDLE_CSS = 'apps/web/src/components/ResizeHandle.module.css'
const FRAME = 'apps/web/src/components/AppFrame.tsx'
const PROVIDER = 'apps/web/src/state/layout.tsx'
const PANE = 'apps/web/src/state/usePane.ts'
const STORE = 'apps/server/src/layout.ts'

const root = resolve(import.meta.dirname, '../../../..')
const mock = process.env['RUN_MOCK']
const real = process.env['RUN_REAL']
if (mock === undefined || real === undefined) {
  console.error('set RUN_MOCK to a mock run directory and RUN_REAL to a real run directory (MISHU_VERIFY_MODE=real)')
  process.exit(2)
}

interface ResizeBreak extends Break {
  readonly guard: 'resize-panes' | 'real-resize-panes' | 'server'
  readonly resizeOnly: string
}

const BREAKS: readonly ResizeBreak[] = [
  { name: 'the server stops writing layout.json', file: STORE, from: '      await rename(temporary, this.path)\n', to: '', guard: 'server', resizeOnly: 'sidebar' },
  { name: 'the provider ignores the saved sizes', file: PROVIDER, from: '        setSizes(loaded.sizes)\n', to: '        setSizes({})\n', guard: 'real-resize-panes', resizeOnly: 'sidebar' },
  { name: 'a double click does not reset', file: HANDLE, from: 'onDoubleClick={() => { latest.current.onReset() }}', to: 'onDoubleClick={() => undefined}', guard: 'resize-panes', resizeOnly: 'sidebar' },
  { name: 'a reset keeps the saved size', file: PANE, from: '    setLive(null)\n    save(id, null)\n', to: '    setLive(null)\n', guard: 'resize-panes', resizeOnly: 'sidebar' },
  { name: 'the handle loses role=separator', file: HANDLE, from: 'role="separator"', to: 'role="presentation"', guard: 'resize-panes', resizeOnly: 'sidebar' },
  { name: 'Home and End are swapped', file: LAYOUT, from: "  if (key === 'Home') return min\n  if (key === 'End') return max\n", to: "  if (key === 'Home') return max\n  if (key === 'End') return min\n", guard: 'resize-panes', resizeOnly: 'sidebar' },
  { name: 'the main column minimum is not kept', file: LAYOUT, from: '  return app - rail - MAIN_MIN', to: '  return app - rail', guard: 'resize-panes', resizeOnly: 'windows' },
  { name: 'dragging far below the minimum no longer closes the pane', file: LAYOUT, from: 'if (collapse && raw < min - COLLAPSE_SLACK)', to: 'if (false && collapse && raw < min - COLLAPSE_SLACK)', guard: 'resize-panes', resizeOnly: 'sidebar' },
  { name: 'the handle loses --wails-draggable: no-drag', file: HANDLE_CSS, from: '  --wails-draggable: no-drag;\n', to: '', guard: 'resize-panes', resizeOnly: 'titlebar' },
  { name: 'the side panel never floats over the main column', file: LAYOUT, from: 'const panelOverlay = panel !== null && room - (inGrid === null ? 0 : sidebarSpec.min) - MAIN_MIN < panelSpec.min', to: 'const panelOverlay = false', guard: 'resize-panes', resizeOnly: 'windows' },
  { name: 'the side panel handle grows the panel the wrong way', file: FRAME, from: '          sign={-1}\n', to: '          sign={1}\n', guard: 'resize-panes', resizeOnly: 'panel' },
]

const sh = (command: string, args: readonly string[], env: Record<string, string> = {}) => spawnSync(command, args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 900_000 })
const drive = (run: string, scenario: string, resizeOnly: string) => sh('node', ['.claude/skills/verify-mishu-web/scripts/drive.ts', run, scenario], { RESIZE_ONLY: resizeOnly })
const failedLine = (out: string) => /^FAIL .*$/m.exec(out)?.[0]?.slice(0, 160) ?? ''

function testServerBreak(b: ResizeBreak) {
  const unit = sh('bunx', ['vitest', 'run', 'apps/server/test/layout.test.ts'])
  const launched = sh('.claude/skills/verify-mishu-web/scripts/launch.sh', [], { MISHU_VERIFY_MODE: 'real' })
  const run = launched.stdout.trim().split('\n').pop() ?? ''
  try {
    const scenario = launched.status === 0 ? drive(run, 'real-resize-panes', b.resizeOnly) : launched
    const line = failedLine(scenario.stdout)
    return { red: unit.status === 1 && scenario.status === 1 && line !== '', line: `unit ${String(unit.status)}, fresh real run ${String(scenario.status)}: ${line}` }
  } finally {
    if (run !== '') sh('.claude/skills/verify-mishu-web/scripts/cleanup.sh', [run])
  }
}

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b: ResizeBreak) => b.guard,
  test: (b: ResizeBreak) => {
    if (b.guard === 'server') return testServerBreak(b)
    const result = drive(b.guard === 'resize-panes' ? mock : real, b.guard, b.resizeOnly)
    const line = failedLine(result.stdout)
    return { red: result.status === 1 && line !== '', line }
  },
})
