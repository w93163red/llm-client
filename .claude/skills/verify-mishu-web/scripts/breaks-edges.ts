import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break } from '../../../../scripts/verify/breaks.ts'

const TOKENS = 'apps/web/src/styles/tokens.css'
const PLUGINS = 'apps/web/src/components/PluginsPage.module.css'
const root = resolve(import.meta.dirname, '../../../..')
const runMock = process.env['RUN_MOCK']
if (runMock === undefined) {
  console.error('set RUN_MOCK to a mock run directory')
  process.exit(2)
}

const BREAKS: readonly Break[] = [
  { name: 'a one pixel hairline is never used below 2x', file: TOKENS, from: '@media (max-resolution: 1.5dppx)', to: '@media (max-resolution: 0.5dppx)' },
  { name: 'the plugin card ring goes back to half a pixel', file: PLUGINS, from: 'box-shadow: inset 0 0 0 var(--hairline) var(--border-l4);\n}\n.main', to: 'box-shadow: inset 0 0 0 .5px var(--border-l4);\n}\n.main' },
]

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: () => 'edges.ts',
  test: () => {
    const run = spawnSync('node', ['.claude/skills/verify-mishu-web/scripts/edges.ts', runMock], { cwd: root, encoding: 'utf8' })
    return { red: run.status === 1, line: `${String(run.stdout.split('\n').filter((l) => l.startsWith('FAIL')).length)} edges FAIL` }
  },
})
