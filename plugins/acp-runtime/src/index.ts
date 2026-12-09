import { join } from 'node:path'
import { defineService } from '@mishu/plugin-host'
import type { BuiltinPlugin } from '@mishu/plugin-host'
import { AgentRegistry } from './agents.ts'
import { AttachmentStore } from './attachments.ts'
import { CheckpointCleaner } from './checkpoint-cleaner.ts'
import type { CheckpointCleanerOptions } from './checkpoint-cleaner.ts'
import { CheckpointStore } from './checkpoints.ts'
import { AgentDefaults } from './defaults.ts'
import { McpServerRegistry } from './mcp.ts'
import { SessionService } from './sessions.ts'
import type { SessionServiceOptions } from './sessions.ts'
import { SessionStore } from './store.ts'

export { AgentNotManagedError, AgentRegistry } from './agents.ts'
export { AttachmentError, AttachmentStore } from './attachments.ts'
export { CheckpointStore } from './checkpoints.ts'
export { codexSkills } from './codex-app-server.ts'
export { codexSubagentEvents } from './codex-subagent.ts'
export type { CheckpointStoreOptions, SnapshotResult } from './checkpoints.ts'
export { readJsonlCuttingTornTail, syncToDisk } from './jsonl.ts'
export { LoopbackServer } from './loopback.ts'
export type { ServerFor } from './loopback.ts'
export { McpServerRegistry } from './mcp.ts'
export { resolveMention } from './mentions.ts'
export type { ResolvedMention } from './mentions.ts'
export type { McpServerSource, McpSessionInfo } from './mcp.ts'
export { NO_ATTACHMENTS, SessionError, SessionService, TranscriptWriteError } from './sessions.ts'
export type { CommsWrite, CreateOptions, PromptAttachments, QueueListener, StatusListener, StopListener, Submission, Turn, TurnOffer, TurnResult } from './sessions.ts'
export type { SideTurn, SideTurnOptions, SideTurnPermission, SideTurnResult } from './side-turn.ts'

export const AgentsService = defineService('agents', (value): value is AgentRegistry => value instanceof AgentRegistry)
export const SessionsService = defineService('sessions', (value): value is SessionService => value instanceof SessionService)
export const AttachmentsService = defineService('attachments', (value): value is AttachmentStore => value instanceof AttachmentStore)
export const McpServersService = defineService('mcpServers', (value): value is McpServerRegistry => value instanceof McpServerRegistry)

export interface AcpRuntimeOptions {
  readonly dataDir: string
  readonly env?: NodeJS.ProcessEnv
}

function devKillBeforeCommsPrompt(env: NodeJS.ProcessEnv): Pick<SessionServiceOptions, 'beforeCommsPrompt'> {
  if (env['MISHU_DEV_FAILPOINT'] !== 'comms-before-prompt') return {}
  return {
    beforeCommsPrompt: () => {
      process.kill(process.pid, 'SIGKILL')
    },
  }
}

function devCleanupTiming(env: NodeJS.ProcessEnv): Pick<CheckpointCleanerOptions, 'everyMs' | 'checkMs' | 'firstCheckMs'> {
  const ms = Number(env['MISHU_DEV_CHECKPOINT_CLEANUP_MS'])
  return Number.isInteger(ms) && ms > 0 ? { everyMs: ms, checkMs: ms, firstCheckMs: ms } : {}
}

export function acpRuntime({ dataDir, env = process.env }: AcpRuntimeOptions): BuiltinPlugin {
  return {
    essential: true,
    description: 'Runs coding agents over ACP and keeps the sessions. Mishu cannot work without it.',
    provides: [AgentsService, SessionsService, McpServersService, AttachmentsService],
    async apply(ctx) {
      const agents = await AgentRegistry.open({ dataDir, env })
      const store = await SessionStore.open({ dir: dataDir })
      const mcp = new McpServerRegistry()
      const defaults = await AgentDefaults.open(dataDir)
      const attachments = new AttachmentStore(dataDir)
      const checkpoints = new CheckpointStore({ dir: join(dataDir, 'checkpoints'), env })
      const sessions = new SessionService({ store, agents, mcp, attachments, defaults, checkpoints, ...devKillBeforeCommsPrompt(env) })
      sessions.sweepAttachments()
      const cleaner = new CheckpointCleaner({ run: () => sessions.cleanupCheckpoints(), stateFile: join(dataDir, 'checkpoints', 'last-cleanup'), log: (line) => { console.log(line) }, ...devCleanupTiming(env) })
      cleaner.start()
      ctx.provide(AgentsService, agents)
      ctx.provide(AttachmentsService, attachments)
      ctx.provide(SessionsService, sessions)
      ctx.provide(McpServersService, mcp)
      sessions.resumeQueued()
      ctx.effect(() => () => {
        checkpoints.close()
        void cleaner.stop()
        void sessions.close()
      })
    },
  }
}
