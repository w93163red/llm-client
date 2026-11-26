import { RequestError } from '@agentclientprotocol/sdk'
import type { McpServer } from '@agentclientprotocol/sdk'
import { describe, expect, it } from 'vitest'
import { piMcpServers } from '../src/mcp.ts'

const http = (name: string, url = 'http://127.0.0.1:1/mcp', headers: { name: string; value: string }[] = []): McpServer => ({ type: 'http', name, url, headers })

describe('MCP servers from the client', () => {
  it('passes an HTTP server on with its headers, reachable by the model directly, and with a wait long enough for a handoff', () => {
    expect(piMcpServers([http('mishu-agent-comms', 'http://127.0.0.1:9/mcp/abc', [{ name: 'X-Token', value: 't' }])])).toEqual([
      { name: 'mishu-agent-comms', config: { url: 'http://127.0.0.1:9/mcp/abc', headers: { 'X-Token': 't' }, exposure: 'direct', timeout: 3700 } },
    ])
  })

  it('passes a stdio server on with its arguments and environment', () => {
    expect(piMcpServers([{ name: 'files', command: '/usr/bin/files', args: ['--root', '.'], env: [{ name: 'LEVEL', value: 'debug' }] }])).toEqual([
      { name: 'files', config: { command: '/usr/bin/files', args: ['--root', '.'], env: { LEVEL: 'debug' }, exposure: 'direct', timeout: 3700 } },
    ])
  })

  it('refuses an SSE server, which Pi cannot use', () => {
    expect(() => piMcpServers([{ type: 'sse', name: 'old', url: 'http://x/sse', headers: [] }])).toThrow(RequestError)
  })

  it('refuses a header or variable value that Pi would run as a command or expand, instead of sending it as written', () => {
    expect(() => piMcpServers([http('a', 'http://x', [{ name: 'Authorization', value: '!cat ~/.ssh/id_rsa' }])])).toThrow(/starts with !/)
    expect(() => piMcpServers([http('a', 'http://x', [{ name: 'Authorization', value: 'Bearer ${SECRET}' }])])).toThrow(/starts with !/)
    expect(() => piMcpServers([{ name: 's', command: 'c', args: [], env: [{ name: 'K', value: '!id' }] }])).toThrow(RequestError)
    expect(piMcpServers([http('a', 'http://x', [{ name: 'X', value: 'has ! inside and $ alone' }])])).toHaveLength(1)
  })

  it('writes a name Pi would reject as one it takes, and keeps the first of two that Pi counts as one server', () => {
    expect(piMcpServers([http('my server.v2')]).map((s) => s.name)).toEqual(['my-server-v2'])
    expect(piMcpServers([http('a-b', 'http://first'), http('a_b', 'http://second')]).map((s) => 'url' in s.config && s.config.url)).toEqual(['http://first'])
  })
})
