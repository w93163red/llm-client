import { Session } from '@mishu/protocol'
import type { AgentId, TranscriptEvent } from '@mishu/protocol'
import { MOCK_COMMANDS } from './mock-composer.ts'

export type NewEvent = TranscriptEvent extends infer E ? (E extends TranscriptEvent ? Omit<E, 'seq' | 'ts'> : never) : never

export interface HistoryStep {
  readonly event: NewEvent
  readonly at: number
}

export interface ScriptControls {
  push: (event: NewEvent) => void
  stream: (messageId: string, text: string, done: () => void) => void
  later: (ms: number, task: () => void) => void
}

export interface SessionSeed {
  readonly session: Session
  readonly history: readonly HistoryStep[]
  readonly unseen: boolean
  readonly live?: (controls: ScriptControls) => void
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const ROOT = '/Users/demo/code'
const RELAY = `${ROOT}/relay-sdk`
const DOCS = `${ROOT}/docs-site`
const INFRA = `${ROOT}/infra`

const COMPUTE_DELAY_BEFORE = `export function computeDelay(attempt: number, opts: RetryOptions): number {
  const jitter = Math.random() * opts.baseMs;
  return opts.baseMs * 2 ** attempt + jitter;
}`

const COMPUTE_DELAY_AFTER = `export function computeDelay(attempt: number, opts: RetryOptions): number {
  const base = opts.baseMs * 2 ** attempt;
  if (!opts.jitter) return base;
  const random = opts.random ?? Math.random;
  return base + random() * opts.baseMs;
}`

const TEST_BEFORE = `  vi.advanceTimersByTime(460);`
const TEST_AFTER = `  await vi.runAllTimersAsync();`

const ROOT_CAUSE = `**Root cause.** \`computeDelay()\` adds up to \`baseMs\` of random jitter to every backoff. The test advances fake time by a fixed 460 ms, so the third attempt misses the window whenever the two jitters add up to more than 160 ms. That happens in about 8% of runs, which matches what CI sees.

I made the random source injectable. The test should drain the timers instead of guessing a duration:

\`\`\`ts
it("retries after a 503 and gives up after 3 attempts", async () => {
  vi.useFakeTimers();
  const fetch = mockFetch([503, 503, 503]);
  const done = retry(() => fetch("/v1/jobs"), { attempts: 3, random: () => 0.5 });
  await vi.runAllTimersAsync();
  await expect(done).rejects.toThrow(RetryExhaustedError);
  expect(fetch).toHaveBeenCalledTimes(3);
});
\`\`\``

const REVIEW_PROMPT = 'Review the patch to computeDelay() and look for other callers.'
const TIMERS_PROMPT = 'Find other tests that rely on real timers.'
const CI_PROMPT = 'Reproduce the failure inside the CI container image.'

export const MOCK_DELEGATIONS: Readonly<Record<string, { via: 'handoff' | 'assign'; prompt: string }>> = {
  's-review': { via: 'handoff', prompt: REVIEW_PROMPT },
  's-timers': { via: 'assign', prompt: TIMERS_PROMPT },
  's-ci': { via: 'assign', prompt: CI_PROMPT },
}

export interface MockMessage {
  readonly from: string
  readonly to: string
  readonly kind: 'message' | 'result'
  readonly text: string
  readonly state: 'queued' | 'delivered'
  readonly agoMs: number
}

export const MOCK_MESSAGES: readonly MockMessage[] = [
  { from: 's-timers', to: 's-fix-flaky', kind: 'result', text: 'Two other tests wait on real timers: pool.test.ts and stream.test.ts.', state: 'delivered', agoMs: 8 * 60_000 },
  { from: 's-fix-flaky', to: 's-review', kind: 'message', text: 'Also check packages/client/test/poll.test.ts before you finish.', state: 'queued', agoMs: 20_000 },
]

const STILL_RUNNING = 'The 200-run stress loop is still going. Codex is checking the patch for other callers of `computeDelay()`.'

const SHELL_HEAD = ' RUN  v3.2.4 packages/client\n'
const SHELL_LINE = ' ✓ test/retry.test.ts (1 test) 30ms\n'

function shellOutput(run: number): string {
  return `${SHELL_HEAD}${SHELL_LINE.repeat(3)} … run ${String(run)} of 200`
}

const CLAUDE_OPTIONS = [
  {
    id: 'model', name: 'Model', category: 'model', source: 'config-option', type: 'select', currentValue: 'claude-opus-5-5',
    options: [{ value: 'claude-opus-5-5', name: 'claude-opus-5-5' }, { value: 'claude-sonnet-5', name: 'claude-sonnet-5' }],
  },
  {
    id: 'effort', name: 'Effort', category: 'thought_level', source: 'config-option', type: 'select', currentValue: 'high',
    options: [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }],
  },
]

function sessionOf(fields: {
  id: string
  agent: AgentId
  cwd: string
  title: string
  updatedAt: number
  parent?: string
  archived?: boolean
  mode?: string
}): Session {
  const stamp = new Date(fields.updatedAt).toISOString()
  return Session.parse({
    id: fields.id,
    agent: fields.agent,
    owner: 'local',
    cwd: fields.cwd,
    extraDirs: [],
    appMode: 'code',
    ...(fields.mode === undefined ? {} : { agentMode: fields.mode }),
    config: fields.agent === 'claude' ? { model: 'claude-opus-5-5', effort: 'high' } : {},
    ...(fields.agent === 'claude' ? { configOptions: CLAUDE_OPTIONS } : {}),
    title: fields.title,
    titleLocked: true,
    started: true,
    unseen: false,
    usage: { used: 28000, size: 200000, at: stamp },
    unsent: [],
    gone: false,
    archivedAt: fields.archived === true ? stamp : null,
    ...(fields.parent === undefined ? {} : { parent: fields.parent }),
    createdAt: new Date(fields.updatedAt - 20 * MINUTE).toISOString(),
    updatedAt: stamp,
  })
}

function timeline(start: number) {
  let at = start
  return (event: NewEvent, gap = 400): HistoryStep => {
    at += gap
    return { event, at }
  }
}

function exchange(question: string, answer: string, endAt: number): HistoryStep[] {
  const step = timeline(endAt - 6 * SECOND)
  return [
    step({ kind: 'user', id: `u-${String(endAt)}`, text: question, images: [] }),
    step({ kind: 'status', status: { state: 'running' } }),
    step({ kind: 'assistant', messageId: `m-${String(endAt)}`, text: answer }, 2 * SECOND),
    step({ kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }, 2 * SECOND),
  ]
}

function simple(
  id: string,
  agent: AgentId,
  cwd: string,
  title: string,
  ageMs: number,
  now: number,
  extra: { unseen?: boolean; archived?: boolean; failed?: boolean } = {},
): SessionSeed {
  const updatedAt = now - ageMs
  return {
    session: sessionOf({ id, agent, cwd, title, updatedAt, ...(extra.archived === undefined ? {} : { archived: extra.archived }) }),
    history: [
      ...exchange(`Please work on: ${title}`, `Done. The change for "${title}" is in the working tree.`, updatedAt - 2 * SECOND),
      ...(extra.failed === true ? [{ event: { kind: 'error', message: 'The agent exited unexpectedly.', source: 'agent' } as const, at: updatedAt }] : []),
    ],
    unseen: extra.unseen ?? false,
  }
}

function mainSession(now: number): SessionSeed {
  const id = 's-fix-flaky'
  const earlier = timeline(now - 12 * MINUTE)
  const turn = timeline(now - 3 * MINUTE - 12 * SECOND)
  const history: HistoryStep[] = [
    earlier({ kind: 'commands', commands: [...MOCK_COMMANDS] }, 0),
    earlier({ kind: 'user', id: 'u1', text: 'Run the client test suite a few times and tell me which tests are flaky.', images: [] }, 0),
    earlier({ kind: 'status', status: { state: 'running' } }),
    earlier({
      kind: 'assistant',
      messageId: 'm1',
      text: 'One test is flaky: `retries after a 503 and gives up after 3 attempts` in `packages/client/test/retry.test.ts`. It failed 3 of 30 runs. The other 212 tests passed every time.',
    }, 2 * MINUTE),
    earlier({ kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }),
    turn({ kind: 'user', id: 'u2', text: "Fix the flaky one. Find the real cause, don't just bump the timeout.", images: [] }, 0),
    turn({ kind: 'status', status: { state: 'running' } }),
    turn({
      kind: 'reasoning.delta',
      messageId: 'r1',
      text: 'The test advances fake time by a fixed amount, but computeDelay() adds random jitter to every backoff, so the window is missed now and then.',
    }),
    turn({ kind: 'tool.start', toolCallId: 't-read-1', title: 'Read', toolKind: 'read', rawInput: { file_path: 'packages/client/test/retry.test.ts' } }),
    turn({ kind: 'tool.end', toolCallId: 't-read-1', ok: true, output: '84 lines', fullOutputLength: 8, durationMs: 31 }),
    turn({ kind: 'tool.start', toolCallId: 't-read-2', title: 'Read', toolKind: 'read', rawInput: { file_path: 'packages/client/src/retry.ts' } }),
    turn({ kind: 'tool.end', toolCallId: 't-read-2', ok: true, output: '61 lines', fullOutputLength: 8, durationMs: 28 }),
    turn({ kind: 'tool.start', toolCallId: 't-search-1', title: 'Search', toolKind: 'search', rawInput: { pattern: 'Math.random', path: 'packages/client/src' } }),
    turn({ kind: 'tool.end', toolCallId: 't-search-1', ok: true, output: '2 matches', fullOutputLength: 9, durationMs: 40 }),
    turn({
      kind: 'tool.start',
      toolCallId: 't-shell-0',
      title: 'Run',
      toolKind: 'execute',
      rawInput: { command: 'pnpm tsc --noEmit -p packages/client', run_in_background: true },
    }),
    turn({ kind: 'tool.end', toolCallId: 't-shell-0', ok: true, output: '', fullOutputLength: 0, durationMs: 6000 }),
    turn({
      kind: 'tool.start',
      toolCallId: 't-shell-1',
      title: 'Run',
      toolKind: 'execute',
      rawInput: { command: 'pnpm vitest run test/retry.test.ts --repeat 200', run_in_background: true },
    }),
    turn({ kind: 'tool.update', toolCallId: 't-shell-1', status: 'in_progress', content: [], output: shellOutput(1) }),
    turn({ kind: 'tool.start', toolCallId: 't-assign-1', title: 'mcp assign', toolKind: 'other', rawInput: { agent: 'opencode', prompt: TIMERS_PROMPT } }),
    turn({ kind: 'tool.end', toolCallId: 't-assign-1', ok: true, output: 'Assigned to session s-timers (opencode).', fullOutputLength: 40, durationMs: 120 }),
    turn({ kind: 'tool.start', toolCallId: 't-handoff-1', title: 'mcp handoff', toolKind: 'other', rawInput: { agent: 'codex', prompt: REVIEW_PROMPT } }),
    turn({ kind: 'tool.start', toolCallId: 't-edit-1', title: 'Edit', toolKind: 'edit', rawInput: { file_path: 'packages/client/src/retry.ts' } }),
    turn({
      kind: 'tool.update',
      toolCallId: 't-edit-1',
      status: 'completed',
      content: [{ type: 'diff', path: 'packages/client/src/retry.ts', oldText: COMPUTE_DELAY_BEFORE, newText: COMPUTE_DELAY_AFTER }],
    }),
    turn({ kind: 'tool.end', toolCallId: 't-edit-1', ok: true, output: 'edited', fullOutputLength: 6, durationMs: 22 }),
    turn({ kind: 'assistant', messageId: 'm2', text: ROOT_CAUSE }),
    turn({ kind: 'usage', used: 28000, size: 200000 }),
  ]
  return {
    session: sessionOf({ id, agent: 'claude', cwd: RELAY, title: 'Fix flaky retry test', updatedAt: now, mode: 'Ask before edits' }),
    history,
    unseen: false,
    live: ({ push, stream, later }) => {
      stream('m3', STILL_RUNNING, () => undefined)
      let run = 1
      const tick = () => {
        run += 7
        if (run > 200) return
        push({ kind: 'tool.update', toolCallId: 't-shell-1', status: 'in_progress', content: [], output: shellOutput(run) })
        later(2 * SECOND, tick)
      }
      later(2 * SECOND, tick)
    },
  }
}

function permissionSession(now: number): SessionSeed {
  const id = 's-tracing'
  const step = timeline(now - 5 * MINUTE)
  const path = 'packages/client/test/retry.test.ts'
  return {
    session: sessionOf({ id, agent: 'claude', cwd: RELAY, title: 'Add request tracing hooks', updatedAt: now - 5 * MINUTE, mode: 'Ask before edits' }),
    unseen: false,
    history: [
      step({ kind: 'user', id: 'u1', text: 'Add request tracing hooks to the client and cover them in the retry test.', images: [] }, 0),
      step({ kind: 'status', status: { state: 'running' } }),
      step({ kind: 'assistant', messageId: 'm1', text: 'I will add a `onRequest` hook, then switch the test to fake timers and an injected random source. Next I will apply this to the test file.' }),
      step({ kind: 'tool.start', toolCallId: 'b-edit-1', title: 'Edit', toolKind: 'edit', rawInput: { file_path: path } }),
      step({
        kind: 'tool.update',
        toolCallId: 'b-edit-1',
        status: 'pending',
        content: [{ type: 'diff', path, oldText: TEST_BEFORE, newText: TEST_AFTER }],
      }),
      step({
        kind: 'permission.request',
        requestId: 'perm-1',
        title: `Edit ${path}`,
        toolCallId: 'b-edit-1',
        options: [
          { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
          { optionId: 'allow', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
        ],
      }),
      step({ kind: 'usage', used: 38000, size: 200000 }),
    ],
  }
}

function rewindSession(now: number): SessionSeed {
  const step = timeline(now - 30 * MINUTE)
  const path = 'packages/client/src/retry.ts'
  return {
    session: sessionOf({ id: 's-rewind', agent: 'claude', cwd: RELAY, title: 'Document the retry options', updatedAt: now - 25 * MINUTE }),
    unseen: false,
    history: [
      step({ kind: 'commands', commands: [...MOCK_COMMANDS] }, 0),
      step({ kind: 'user', id: 'u1', text: 'List the options that `retry()` accepts.', images: [] }),
      step({ kind: 'status', status: { state: 'running' } }),
      step({ kind: 'assistant', messageId: 'm1', text: '`retry()` takes `attempts`, `baseMs` and `jitter`.' }, 2 * SECOND),
      step({ kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }),
      step({ kind: 'user', id: 'u2', text: 'Add a `random` option so tests can fix the jitter, and write it up in the docs.', images: [] }, MINUTE),
      step({ kind: 'checkpoint', userId: 'u2', snapshot: 'mock-snapshot-u2' }, 0),
      step({ kind: 'status', status: { state: 'running' } }),
      step({ kind: 'tool.start', toolCallId: 'w-edit-1', title: 'Edit', toolKind: 'edit', rawInput: { file_path: path } }),
      step({
        kind: 'tool.update',
        toolCallId: 'w-edit-1',
        status: 'completed',
        content: [{ type: 'diff', path, oldText: COMPUTE_DELAY_BEFORE, newText: COMPUTE_DELAY_AFTER }],
      }),
      step({ kind: 'tool.end', toolCallId: 'w-edit-1', ok: true, output: 'edited', fullOutputLength: 6, durationMs: 22 }),
      step({ kind: 'assistant', messageId: 'm2', text: 'Added `random` to `computeDelay()` and documented it in `docs/retry.md`.' }, 2 * SECOND),
      step({ kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }),
    ],
  }
}

function childSessions(now: number, parent: string): SessionSeed[] {
  const review = timeline(now - 41 * SECOND)
  const search = timeline(now - 9 * MINUTE)
  const repro = timeline(now - 20 * MINUTE)
  return [
    {
      session: sessionOf({ id: 's-review', agent: 'codex', cwd: RELAY, title: 'Review the retry patch', updatedAt: now, parent }),
      unseen: false,
      history: [
        review({ kind: 'user', id: 'u1', text: REVIEW_PROMPT, images: [] }, 0),
        review({ kind: 'status', status: { state: 'running' } }),
        review({ kind: 'tool.start', toolCallId: 'c-search-1', title: 'Search', toolKind: 'search', rawInput: { pattern: 'computeDelay', path: 'packages' } }),
        review({ kind: 'tool.end', toolCallId: 'c-search-1', ok: true, output: '3 matches', fullOutputLength: 9, durationMs: 55 }),
        review({ kind: 'assistant', messageId: 'm1', text: 'Three callers use `computeDelay()`. Two pass `jitter: false`, so they are unaffected. Checking the third.' }),
      ],
    },
    {
      session: sessionOf({ id: 's-timers', agent: 'opencode', cwd: RELAY, title: 'Find other real-timer tests', updatedAt: now - 8 * MINUTE, parent }),
      unseen: true,
      history: [
        search({ kind: 'user', id: 'u1', text: TIMERS_PROMPT, images: [] }, 0),
        search({ kind: 'status', status: { state: 'running' } }),
        search({ kind: 'tool.start', toolCallId: 'o-search-1', title: 'Search', toolKind: 'search', rawInput: { pattern: 'setTimeout', path: 'packages/client/test' } }),
        search({ kind: 'tool.end', toolCallId: 'o-search-1', ok: true, output: '2 matches', fullOutputLength: 9, durationMs: 60 }),
        search({ kind: 'assistant', messageId: 'm1', text: 'Two other tests wait on real timers: `pool.test.ts` and `stream.test.ts`.' }, 3 * SECOND),
        search({ kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }),
      ],
    },
    {
      session: sessionOf({ id: 's-ci', agent: 'codex', cwd: RELAY, title: 'Reproduce in the CI image', updatedAt: now - 19 * MINUTE, parent }),
      unseen: true,
      history: [
        repro({ kind: 'user', id: 'u1', text: CI_PROMPT, images: [] }, 0),
        repro({ kind: 'status', status: { state: 'running' } }),
        repro({ kind: 'tool.start', toolCallId: 'x-run-1', title: 'Run', toolKind: 'execute', rawInput: { command: 'docker run ci-image pnpm test' } }),
        repro({ kind: 'tool.end', toolCallId: 'x-run-1', ok: false, output: 'docker: command not found', fullOutputLength: 25, durationMs: 90 }),
        repro({ kind: 'error', message: 'The CI image could not start: docker is not installed here.', source: 'agent' }),
        repro({ kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }),
      ],
    },
  ]
}

const OLDER = [
  'Tidy the changelog',
  'Rename RetryOptions fields',
  'Document the timeout option',
  'Drop the legacy fetch shim',
  'Add a CI cache step',
  'Pin the node version',
]

export function seedScenario(now: number): SessionSeed[] {
  const main = mainSession(now)
  return [
    main,
    permissionSession(now),
    rewindSession(now),
    ...childSessions(now, main.session.id),
    simple('s-jitter', 'opencode', RELAY, 'Add backoff jitter option', 2 * HOUR, now),
    simple('s-vitest', 'codex', RELAY, 'Bump vitest to 3.2', DAY, now),
    simple('s-zod', 'claude', RELAY, 'Migrate config loader to zod', 3 * DAY, now, { failed: true }),
    ...OLDER.map((title, i) => simple(`s-old-${String(i)}`, 'claude', RELAY, title, (4 + i) * DAY, now)),
    simple('s-quickstart', 'opencode', DOCS, 'Rewrite the quickstart', 4 * HOUR, now),
    simple('s-anchors', 'claude', DOCS, 'Fix broken anchor links', 2 * DAY, now),
    ...['Rotate the staging keys', 'Add a health probe', 'Trim the base image', 'Move logs to JSON'].map((title, i) =>
      simple(`s-infra-${String(i)}`, 'claude', INFRA, title, (1 + i) * DAY, now),
    ),
    simple('s-arch-1', 'codex', RELAY, 'Spike: websocket transport', 30 * DAY, now, { archived: true }),
    simple('s-arch-2', 'claude', DOCS, 'Draft the migration guide', 40 * DAY, now, { archived: true }),
  ]
}
