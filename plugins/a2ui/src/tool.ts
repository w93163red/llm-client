import { McpServer } from '@modelcontextprotocol/server'
import type { CallToolResult } from '@modelcontextprotocol/server'
import { UiMessage, UiPlacement } from '@mishu/protocol'
import { z } from 'zod'
import { SHOW_UI_DESCRIPTION } from './description.ts'
import type { Shown } from './ui.ts'

const ShowUiInput = z.object({
  messages: z.array(UiMessage).min(1).describe('A2UI v1.0 messages, applied in order'),
  placement: UiPlacement.optional().describe('Where a surface created by this call is shown: inline (default) in the transcript, or panel in the side panel'),
})

function result({ ok, text }: Shown): CallToolResult {
  return { content: [{ type: 'text', text }], ...(ok ? {} : { isError: true }) }
}

export interface UiTools {
  show(sessionId: string, messages: readonly UiMessage[], placement?: UiPlacement): Shown
}

export function createUiServer(ui: UiTools, sessionId: string): McpServer {
  const server = new McpServer({ name: 'mishu-a2ui', version: '0.0.0' })
  server.registerTool('show_ui', { description: SHOW_UI_DESCRIPTION, inputSchema: ShowUiInput }, ({ messages, placement }) => result(ui.show(sessionId, messages, placement)))
  return server
}
