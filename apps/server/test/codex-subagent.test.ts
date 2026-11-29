import { Session, SubagentEventsResponse } from '@mishu/protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as codex from '../../../plugins/acp-runtime/src/codex-app-server.ts'
import { SessionStore } from '../../../plugins/acp-runtime/src/store.ts'
import type { MishuServer } from '../src/index.ts'
import { api, removeDir, startServer, tempDir } from './helpers.ts'

const ts = '2026-11-28T12:00:00.000Z'
let dir: string
let server: MishuServer
beforeEach(async () => {
  dir = await tempDir()
  const store = await SessionStore.open({ dir })
  store.save(Session.parse({
    id: 'local', agent: 'codex', agentSessionId: 'parent', owner: 'test', cwd: dir, extraDirs: [],
    appMode: 'default', config: {}, title: '', titleLocked: false, started: true, unseen: false,
    unsent: [], gone: false, archivedAt: null, createdAt: ts, updatedAt: ts,
  }))
  for (const activityKind of ['started', 'interacted']) {
    store.append('local', [{ kind: 'tool.start', toolKind: 'other', title: activityKind, toolCallId: activityKind, rawInput: { activityKind, agentThreadId: 'child' } }], ts)
  }
  await store.flush()
  server = await startServer(dir)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await server.close()
  await removeDir(dir)
})

const read = (tool: string) => api(server, 'GET', `/api/sessions/local/subagents/${tool}/events`)

it('renders recorded messages, public summaries, command status and output, and patches in turn order', async () => {
  const rpc = vi.spyOn(codex, 'readCodexAppServer').mockResolvedValue({
    thread: { id: 'child', source: { subAgent: { thread_spawn: { parent_thread_id: 'parent' } } }, createdAt: 1, turns: [{ status: 'completed', items: [
      { type: 'userMessage', id: 'u', content: [{ type: 'text', text: 'Check files' }] },
      { type: 'reasoning', id: 'r', summary: ['Searching files'], content: ['hidden content'] },
      { type: 'commandExecution', id: 'cmd', startedAtMs: 1200, status: 'failed', command: 'ls missing', cwd: '/work', aggregatedOutput: 'missing file', exitCode: 2, durationMs: 10 },
      { type: 'fileChange', id: 'edit', status: 'completed', changes: [{ path: 'a.ts', diff: '+ok' }] },
      { type: 'mcpToolCall', id: 'mcp', server: 'files', tool: 'list', status: 'completed', result: { content: [{ type: 'text', text: 'a.ts' }] } },
      { type: 'agentMessage', id: 'a', text: 'Checked files.' },
    ] }] },
  })
  const response = await read('started')
  expect(response.status).toBe(200)
  expect(rpc).toHaveBeenCalledWith(expect.anything(), 'thread/read', { threadId: 'child', includeTurns: true })
  const { events } = SubagentEventsResponse.parse(response.json)
  expect(events.filter((e) => e.kind === 'user' || e.kind === 'reasoning.delta' || e.kind === 'assistant').map((e) => e.text)).toEqual(['Check files', 'Searching files', 'Checked files.'])
  expect(JSON.stringify(events)).not.toContain('hidden content')
  expect(events.find((e) => e.kind === 'tool.update' && e.toolCallId === 'cmd')).toMatchObject({ ts: '1970-01-01T00:00:01.200Z', status: 'failed', terminal: { data: 'missing file', exit: { code: 2 } } })
  expect(events.filter((e) => e.kind === 'tool.end').map((e) => [e.ok, e.output])).toEqual([[false, 'missing file'], [true, 'a.ts\n+ok'], [true, 'a.ts']])
})

it('only reads children recorded in a start activity and verifies the returned thread and its parent', async () => {
  const rpc = vi.spyOn(codex, 'readCodexAppServer')
  expect((await read('child')).status).toBe(404)
  expect((await read('interacted')).status).toBe(404)
  expect(rpc).not.toHaveBeenCalled()
  for (const thread of [
    { id: 'another-child', parentThreadId: 'parent' },
    { id: 'child', parentThreadId: 'another-parent' },
    { id: 'child', parentThreadId: null },
  ]) {
    rpc.mockResolvedValueOnce({ thread: { ...thread, source: 'cli', createdAt: 1, turns: [] } })
    expect((await read('started')).status).toBe(404)
  }
})
