import { SessionsService } from '@mishu/acp-runtime'
import { defineService } from '@mishu/plugin-host'
import type { BuiltinPlugin } from '@mishu/plugin-host'
import { TerminalService } from './terminals.ts'

export { TerminalError, TerminalService } from './terminals.ts'

export const TerminalsService = defineService('terminals', (value): value is TerminalService => value instanceof TerminalService)

export interface TerminalPluginOptions {
  readonly env?: NodeJS.ProcessEnv
}

export function terminals({ env = process.env }: TerminalPluginOptions = {}): BuiltinPlugin {
  return {
    description: 'Gives each session a terminal panel with its own shell.',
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
