import { LoopbackServer, McpServersService, SessionsService } from '@mishu/acp-runtime'
import { defineService } from '@mishu/plugin-host'
import type { BuiltinPlugin } from '@mishu/plugin-host'
import { createUiServer } from './tool.ts'
import { Ui } from './ui.ts'

export { CATALOG_ID } from './check.ts'
export type { Shown } from './ui.ts'
export { Ui } from './ui.ts'

export const UiService = defineService('a2ui', (value): value is Ui => value instanceof Ui)

export function a2ui(): BuiltinPlugin {
  return {
    description: 'Lets agents show forms, choice lists and cards in the transcript as A2UI, and sends the user\'s actions back to the agent.',
    inject: [SessionsService, McpServersService],
    provides: [UiService],
    async apply(ctx) {
      const ui = new Ui({ sessions: ctx.use(SessionsService) })
      const loopback = await LoopbackServer.start((sessionId) => createUiServer(ui, sessionId))
      ctx.provide(UiService, ui)
      ctx.effect(() =>
        ctx.use(McpServersService).add((session) => [
          { type: 'http', name: 'mishu-a2ui', url: loopback.urlFor(session.id), headers: [] },
        ]),
      )
      ctx.effect(() => () => loopback.close())
    },
  }
}
