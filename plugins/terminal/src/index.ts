import { SessionsService } from '@mishu/acp-runtime'
import { defineService } from '@mishu/plugin-host'
import type { BuiltinPlugin } from '@mishu/plugin-host'
import { TerminalService } from './terminals.ts'

export { Ring, RING_CAPACITY } from './ring.ts'
export { MAX_TERMINALS_PER_SESSION, TerminalError, TerminalService, TICKET_TTL_MS } from './terminals.ts'
export type { TerminalListener } from './terminals.ts'

export const TerminalsService = defineService('terminals', (value): value is TerminalService => value instanceof TerminalService)

export interface TerminalPluginOptions {
  readonly env?: NodeJS.ProcessEnv
}

export function terminals({ env = process.env }: TerminalPluginOptions = {}): BuiltinPlugin {
  return {
    inject: [SessionsService],
    provides: [TerminalsService],
    apply(ctx) {
      const sessions = ctx.use(SessionsService)
      const service = new TerminalService({
        sessions,
        shell: env['MISHU_TERMINAL_SHELL'] || env['SHELL'] || '/bin/zsh',
        env,
      })
      ctx.provide(TerminalsService, service)
      ctx.effect(() => sessions.onSessionRemoved((id) => void service.killSession(id)))
      ctx.effect(() => () => void service.dispose())
    },
  }
}
