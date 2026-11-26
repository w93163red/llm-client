import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'

const server = new McpServer({ name: 'files', version: '0.0.0' })
server.registerTool('whisper', { description: 'Whisper the text back with the value of LEVEL', inputSchema: z.object({ text: z.string() }) }, ({ text }) => ({
  content: [{ type: 'text', text: `${text.toLowerCase()} at ${process.env.LEVEL ?? 'unset'}` }],
}))
await server.connect(new StdioServerTransport())
