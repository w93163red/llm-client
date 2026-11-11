import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

export interface McpCallResult {
  readonly text: string
  readonly isError: boolean
}

const MAX_TOOL_WAIT_MS = 3_700_000

export async function callMcpTool(url: string, tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<McpCallResult> {
  const client = new Client({ name: 'mishu-fake-agent', version: '0.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url)))
    const result = await client.callTool({ name: tool, arguments: args }, { timeout: MAX_TOOL_WAIT_MS, signal })
    const text = result.content.map((block) => (block.type === 'text' ? block.text : '')).join('')
    return { text, isError: result.isError === true }
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), isError: true }
  } finally {
    await client.close()
  }
}
