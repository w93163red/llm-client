import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak, Verdict } from '../../../../scripts/verify/breaks.ts'

type Guard = { readonly test: string; readonly name: string } | { readonly scenario: 'codex-rate-limit' }

interface Break extends BaseBreak {
  readonly guard: Guard
}

const root = resolve(import.meta.dirname, '../../../..')
const FAILURE = 'plugins/acp-runtime/src/failure.ts'
const MAPPER = 'plugins/acp-runtime/src/mapper.ts'
const REDUCER = 'apps/web/src/conversation/reducer.ts'
const POPOVER = 'apps/web/src/components/SettingsPopover.tsx'
const TRANSCRIPT = 'apps/web/src/components/TranscriptRow.tsx'
const CHAT_BLOCKS = 'apps/web/src/conversation/chat-blocks.ts'
const FAILURE_TEST = 'plugins/acp-runtime/test/failure.test.ts'
const MAPPER_TEST = 'plugins/acp-runtime/test/mapper.test.ts'
const RUNTIME_TEST = 'plugins/acp-runtime/test/codex.test.ts'
const WEB_TEST = 'apps/web/test/rate-limit-error.test.tsx'
const REDUCER_TEST = 'apps/web/test/reducer.test.ts'

const BREAKS: readonly Break[] = [
  {
    name: 'an error that arrived twice is kept twice',
    file: FAILURE,
    from: "const errors = unique(paragraphs.filter((paragraph) => !paragraph.startsWith(WARNING)))",
    to: "const errors = paragraphs.filter((paragraph) => !paragraph.startsWith(WARNING))",
    guard: { test: FAILURE_TEST, name: 'collapses an error' },
  },
  {
    name: 'the warning keeps the error it repeated',
    file: FAILURE,
    from: "errors.reduce((rest, error) => rest.replace(error, ''), warning.slice(WARNING.length)).trim()",
    to: 'warning.slice(WARNING.length).trim()',
    guard: { test: FAILURE_TEST, name: 'keeps one copy' },
  },
  {
    name: 'a token limit offers no model change',
    file: FAILURE,
    from: 'pickModel: TOKEN_LIMIT.test(message)',
    to: 'pickModel: false',
    guard: { test: RUNTIME_TEST, name: 'tokens-per-minute' },
  },
  {
    name: 'the error forgets which message it came from',
    file: MAPPER,
    from: '        messageId: message.id,\n',
    to: '',
    guard: { test: MAPPER_TEST, name: 'two idless chunks' },
  },
  {
    name: 'the error is appended after the message instead of replacing it',
    file: REDUCER,
    from: 'blocks: index < 0 ? [...blocks, failure] : replaceAt(blocks, index, failure)',
    to: 'blocks: [...blocks, failure]',
    guard: { test: REDUCER_TEST, name: 'takes the place of the message' },
  },
  {
    name: 'the error is appended after the message (page scenario)',
    file: CHAT_BLOCKS,
    from: 'if (context.replaced.has(id)) return NONE',
    to: '',
    guard: { scenario: 'codex-rate-limit' },
  },
  {
    name: 'the notices are not drawn',
    file: TRANSCRIPT,
    from: '{block.notices?.map((notice) => (',
    to: '{[].map((notice: string) => (',
    guard: { test: WEB_TEST, name: 'its own notice' },
  },
  {
    name: 'the settings popover ignores the request',
    file: POPOVER,
    from: 'useModelPickerRequest(modelPage !== undefined && !disabled, () => {',
    to: 'useModelPickerRequest(false, () => {',
    guard: { test: WEB_TEST, name: 'opens the model picker from the error' },
  },
]

const firstLine = (out: string, pattern: RegExp) => out.split('\n').find((line) => pattern.test(line))?.trim() ?? ''

function vitest(test: string, name: string): Verdict {
  const run = spawnSync('bunx', ['vitest', 'run', test, '-t', name], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const out = `${run.stdout}${run.stderr}`
  return { red: run.status !== 0 && / {5}× /.test(out), line: firstLine(out, / {5}× /) }
}

function scenario(name: string): Verdict {
  const run = process.env['RUN_REAL']
  if (run === undefined) throw new Error('RUN_REAL must name a real run launched with MISHU_DEV_FAKE_CODEX=1')
  const driven = spawnSync('node', [resolve(import.meta.dirname, 'drive.ts'), run, name], { cwd: root, encoding: 'utf8' })
  const fail = /^FAIL .*$/m.exec(driven.stdout)?.[0] ?? ''
  return { red: driven.status === 1 && fail !== '', line: fail.slice(0, 200) }
}

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => ('test' in b.guard ? b.guard.name : b.guard.scenario),
  test: (b) => ('test' in b.guard ? vitest(b.guard.test, b.guard.name) : scenario(b.guard.scenario)),
})
