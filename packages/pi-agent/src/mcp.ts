import { RequestError } from '@agentclientprotocol/sdk'
import type { McpServer } from '@agentclientprotocol/sdk'
import type { PiMcpConfig, PiMcpServer } from './pi.ts'

const HANDOFF_CALL_TIMEOUT_SECONDS = 60 * 60 + 100

const SERVER_NAME_CHARS = /[^A-Za-z0-9_-]/g

function literal(value: string, what: string): string {
  if (value.startsWith('!') || value.includes('${')) throw RequestError.invalidParams(undefined, `${what} starts with ! or holds \${, which Pi would run or expand instead of sending as written`)
  return value
}

function pairs(entries: readonly { readonly name: string; readonly value: string }[], what: string): Record<string, string> {
  return Object.fromEntries(entries.map(({ name, value }) => [name, literal(value, `${what} ${name}`)]))
}

// Pi's mcpNamespace maps `-` to `_`, and registerMcpServer rejects two servers that share a namespace.
const nameKey = (name: string): string => name.replaceAll('-', '_')

export function piMcpServers(servers: readonly McpServer[]): PiMcpServer[] {
  const found = new Map<string, PiMcpServer>()
  for (const server of servers) {
    const name = server.name.replace(SERVER_NAME_CHARS, '-')
    if ('type' in server && server.type === 'sse') throw RequestError.invalidParams(undefined, `MCP server ${server.name} uses SSE, which Pi does not support`)
    const config: PiMcpConfig =
      'type' in server
        ? { url: server.url, headers: pairs(server.headers, 'header'), exposure: 'direct', timeout: HANDOFF_CALL_TIMEOUT_SECONDS }
        : { command: server.command, args: server.args, env: pairs(server.env, 'environment variable'), exposure: 'direct', timeout: HANDOFF_CALL_TIMEOUT_SECONDS }
    if (!found.has(nameKey(name))) found.set(nameKey(name), { name, config })
  }
  return [...found.values()]
}
