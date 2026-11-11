import { Session, TranscriptEvent } from '@mishu/protocol'
import { SessionSummary } from '../src/api/types.ts'
import type { LiveStatus } from '../src/api/types.ts'

export function eventStream(start = 0) {
  let seq = start
  return (body: Record<string, unknown>): TranscriptEvent =>
    TranscriptEvent.parse({ seq: seq++, ts: '2026-11-10T11:58:48.000Z', ...body })
}

export const NOW = Date.parse('2026-11-10T12:00:00.000Z')

export function summary(id: string, title: string, status: LiveStatus, over: { agent?: string; parent?: string; unseen?: boolean; runningAgo?: number; updatedAgo?: number } = {}) {
  const iso = (agoSeconds: number) => new Date(NOW - agoSeconds * 1000).toISOString()
  return SessionSummary.parse({
    ...Session.parse({
      id,
      agent: over.agent ?? 'claude',
      owner: 'local',
      cwd: '/Users/demo/code/relay-sdk',
      extraDirs: [],
      appMode: 'code',
      config: {},
      title,
      titleLocked: true,
      firstMessageSent: true,
      unsent: [],
      gone: false,
      archivedAt: null,
      ...(over.parent === undefined ? {} : { parent: over.parent }),
      createdAt: iso(1000),
      updatedAt: iso(over.updatedAgo ?? 10),
    }),
    status,
    unseen: over.unseen ?? false,
    ...(over.runningAgo === undefined ? {} : { runningSince: iso(over.runningAgo) }),
  })
}
