import { defineService } from '@mishu/plugin-host'
import type { BuiltinPlugin } from '@mishu/plugin-host'
import { AgentRegistry } from './agents.ts'
import { McpServerRegistry } from './mcp.ts'
import { SessionService } from './sessions.ts'
import type { SessionServiceOptions } from './sessions.ts'
import { SessionStore } from './store.ts'

export { AgentRegistry } from './agents.ts'
export { readJsonlCuttingTornTail } from './jsonl.ts'
export { McpServerRegistry } from './mcp.ts'
export type { McpServerSource, McpSessionInfo } from './mcp.ts'
export { SessionError, SessionService } from './sessions.ts'
export type { CreateOptions, StatusListener, Turn, TurnResult } from './sessions.ts'
export type { SideTurn, SideTurnOptions, SideTurnPermission, SideTurnResult } from './side-turn.ts'

export const AgentsService = defineService('agents', (value): value is AgentRegistry => value instanceof AgentRegistry)
export const SessionsService = defineService('sessions', (value): value is SessionService => value instanceof SessionService)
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

export function acpRuntime({ dataDir, env = process.env }: AcpRuntimeOptions): BuiltinPlugin {
  return {
    essential: true,
    provides: [AgentsService, SessionsService, McpServersService],
    async apply(ctx) {
      const agents = await AgentRegistry.open({ dataDir, env })
      const store = await SessionStore.open({ dir: dataDir })
      const mcp = new McpServerRegistry()
      const sessions = new SessionService({ store, agents, mcp, ...devKillBeforeCommsPrompt(env) })
      ctx.provide(AgentsService, agents)
      ctx.provide(SessionsService, sessions)
      ctx.provide(McpServersService, mcp)
      ctx.effect(() => () => {
        void sessions.close()
      })
    },
  }
}
