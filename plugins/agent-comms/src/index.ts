import { AgentsService, McpServersService, SessionsService } from '@mishu/acp-runtime'
import { defineService } from '@mishu/plugin-host'
import type { BuiltinPlugin } from '@mishu/plugin-host'
import type { CommsMessage, SessionView, TeamNode } from '@mishu/protocol'
import { Comms } from './comms.ts'
import type { Outcome } from './comms.ts'
import { LoopbackServer } from './loopback.ts'
import { createCommsServer } from './tools.ts'
import type { AllowPolicy } from './team.ts'

export { callerAndChildren, MAX_DEPTH } from './team.ts'
export type { AllowPolicy } from './team.ts'
export type { Outcome, Refusal } from './comms.ts'

export interface CommsState {
  messages(session?: string): CommsMessage[]
  teams(): TeamNode[]
  askAgent(sessionId: string, request: { readonly agent: string; readonly prompt: string; readonly cwd?: string | undefined }): Promise<Outcome<SessionView>>
  sendFromUser(sessionId: string, request: { readonly to: string; readonly message: string }): Promise<Outcome<CommsMessage>>
  dispose(): Promise<void>
}

export const AgentCommsService = defineService('agentComms', (value): value is CommsState => value instanceof Comms)

export interface AgentCommsOptions {
  readonly dataDir: string
  readonly allow?: AllowPolicy
}

export function agentComms(options: AgentCommsOptions): BuiltinPlugin {
  let previous: Comms | undefined
  return {
    description: 'Lets agents hand work to each other and send messages, and adds the Tasks and Messages tabs.',
    inject: [SessionsService, AgentsService, McpServersService],
    provides: [AgentCommsService],
    async apply(ctx) {
      const comms = await Comms.open({
        sessions: ctx.use(SessionsService),
        agents: ctx.use(AgentsService),
        dataDir: options.dataDir,
        ...(options.allow ? { allow: options.allow } : {}),
        ...(previous ? { previous } : {}),
      })
      previous = comms
      const loopback = await LoopbackServer.start((callerId) => createCommsServer(comms, callerId)).catch(async (error: unknown) => {
        await comms.dispose()
        throw error
      })
      ctx.provide(AgentCommsService, comms)
      ctx.effect(() =>
        ctx.use(McpServersService).add((session) => [
          { type: 'http', name: 'mishu-agent-comms', url: loopback.urlFor(session.id), headers: [] },
        ]),
      )
      ctx.effect(() => () => Promise.all([comms.dispose(), loopback.close()]))
      ctx.contribute('sessions.widget', { id: 'bridge', payload: {} })
      ctx.contribute('panel.tab', { id: 'tasks', order: 10, payload: { label: 'Tasks' } })
      ctx.contribute('panel.tab', { id: 'messages', order: 11, payload: { label: 'Messages' } })
      ctx.contribute('sessions.children', { id: 'children', payload: { opens: 'agent-comms/tasks' } })
    },
  }
}
