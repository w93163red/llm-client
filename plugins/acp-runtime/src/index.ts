import { defineService } from '@mishu/plugin-host'
import type { BuiltinPlugin } from '@mishu/plugin-host'
import { AgentRegistry } from './agents.ts'
import { McpServerRegistry } from './mcp.ts'
import { SessionService } from './sessions.ts'
import { SessionStore } from './store.ts'

export { AgentRegistry } from './agents.ts'
export { McpServerRegistry } from './mcp.ts'
export type { McpServerSource, McpSessionInfo } from './mcp.ts'
export { SessionError, SessionService } from './sessions.ts'
export type { CreateOptions, StatusListener, Turn, TurnResult } from './sessions.ts'
export type { SideTurn, SideTurnOptions, SideTurnPermission, SideTurnResult } from './side-turn.ts'

export const AgentsService = defineService<AgentRegistry>('agents')
export const SessionsService = defineService<SessionService>('sessions')
export const McpServersService = defineService<McpServerRegistry>('mcpServers')

export interface AcpRuntimeOptions {
  readonly dataDir: string
  readonly env?: NodeJS.ProcessEnv
}

export function acpRuntime({ dataDir, env = process.env }: AcpRuntimeOptions): BuiltinPlugin {
  return {
    essential: true,
    provides: [AgentsService, SessionsService, McpServersService],
    async apply(ctx) {
      const agents = await AgentRegistry.open({ dataDir, env })
      const store = await SessionStore.open({ dir: dataDir })
      const mcp = new McpServerRegistry()
      const sessions = new SessionService({ store, agents, mcp })
      ctx.provide(AgentsService, agents)
      ctx.provide(SessionsService, sessions)
      ctx.provide(McpServersService, mcp)
      ctx.effect(() => () => {
        void sessions.close()
      })
    },
  }
}
