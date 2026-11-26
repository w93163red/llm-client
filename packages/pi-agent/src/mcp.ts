import { RequestError } from '@agentclientprotocol/sdk'
import type { McpServer } from '@agentclientprotocol/sdk'
import type { PiMcpServer } from './pi.ts'

// Pi's default wait for one MCP call is 60 s. A handoff blocks for up to an hour, so a call may take that long.
const MCP_CALL_TIMEOUT_SECONDS = 3700

const SERVER_NAME_CHARS = /[^A-Za-z0-9_-]/g

// Pi runs a value that starts with `!` as a command and expands `${NAME}` from its own environment. What a client sends is a literal, so a value Pi would act on is refused.
function literal(value: string, what: string): string {
  if (value.startsWith('!') || value.includes('${')) throw RequestError.invalidParams(undefined, `${what} starts with ! or holds \${, which Pi would run or expand instead of sending as written`)
  return value
}

function pairs(entries: readonly { readonly name: string; readonly value: string }[], what: string): Record<string, string> {
  return Object.fromEntries(entries.map(({ name, value }) => [name, literal(value, `${what} ${name}`)]))
}

// Pi counts server names that differ only in `-` and `_` as one server, and `registerMcpServer` rejects a second.
const nameKey = (name: string): string => name.replaceAll('-', '_')

export function piMcpServers(servers: readonly McpServer[]): PiMcpServer[] {
  const found = new Map<string, PiMcpServer>()
  for (const server of servers) {
    const name = server.name.replace(SERVER_NAME_CHARS, '-')
    if ('type' in server && server.type === 'sse') throw RequestError.invalidParams(undefined, `MCP server ${server.name} uses SSE, which Pi does not support`)
    const config =
      'type' in server
        ? { url: server.url, headers: pairs(server.headers, 'header'), exposure: 'direct', timeout: MCP_CALL_TIMEOUT_SECONDS }
        : { command: server.command, args: server.args, env: pairs(server.env, 'environment variable'), exposure: 'direct', timeout: MCP_CALL_TIMEOUT_SECONDS }
    if (!found.has(nameKey(name))) found.set(nameKey(name), { name, config } as PiMcpServer)
  }
  return [...found.values()]
}
