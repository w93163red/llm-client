import { McpServer } from '@modelcontextprotocol/server'
import type { CallToolResult } from '@modelcontextprotocol/server'
import { AgentId } from '@mishu/protocol'
import { z } from 'zod'
import { DEFAULT_TIMEOUT_SECONDS, MAX_TIMEOUT_SECONDS } from './comms.ts'
import type { Comms, ToolOutcome } from './comms.ts'

const agent = AgentId.describe('Agent that runs the new session')
const prompt = z.string().min(1).describe('The task, written so the other agent needs no other context')
const cwd = z.string().startsWith('/').optional().describe('Working directory for the new session; defaults to the caller\'s')

const HandoffInput = z.object({
  agent,
  prompt,
  timeout_seconds: z.number().int().min(1).max(MAX_TIMEOUT_SECONDS).default(DEFAULT_TIMEOUT_SECONDS).describe('How long to wait for the answer'),
  cwd,
})
const AssignInput = z.object({ agent, prompt, cwd })
const SendInput = z.object({
  message: z.string().min(1),
  to: z.string().min(1).optional().describe('Session id; omit to reply to the session that started this one'),
})
const ListInput = z.object({})

function result({ ok, text }: ToolOutcome): CallToolResult {
  return { content: [{ type: 'text', text }], ...(ok ? {} : { isError: true }) }
}

export type CommsTools = Pick<Comms, 'handoff' | 'assign' | 'sendMessage' | 'listAgents' | 'refuseUnlessRunning'>

export function createCommsServer(comms: CommsTools, callerId: string): McpServer {
  const server = new McpServer({ name: 'mishu-agent-comms', version: '0.0.0' })
  server.registerTool(
    'handoff',
    {
      description:
        'Start a new Mishu session with another coding agent, wait for its turn to end, and return its final reply. Blocks, so use it only for work that fits in the timeout; use assign for long work.',
      inputSchema: HandoffInput,
    },
    async ({ agent, prompt, timeout_seconds, cwd }, ctx) =>
      result(comms.refuseUnlessRunning(callerId) ?? (await comms.handoff(callerId, { agent, prompt, timeoutSeconds: timeout_seconds, cwd }, ctx.mcpReq.signal))),
  )
  server.registerTool(
    'assign',
    {
      description:
        'Start a new Mishu session with another coding agent and return its session id at once. The child\'s final answer arrives later as a message that starts a new turn of this session.',
      inputSchema: AssignInput,
    },
    async ({ agent, prompt, cwd }) => result(comms.refuseUnlessRunning(callerId) ?? (await comms.assign(callerId, { agent, prompt, cwd }))),
  )
  server.registerTool(
    'send_message',
    {
      description:
        'Send a message to another Mishu session. It is delivered as a prompt when the receiver is idle, oldest first. You may message the session that started you and sessions you started.',
      inputSchema: SendInput,
    },
    async ({ message, to }) => result(comms.refuseUnlessRunning(callerId) ?? (await comms.sendMessage(callerId, { message, to }))),
  )
  server.registerTool(
    'list_agents',
    {
      description: 'List the agents that can be started and the live sessions this session may message.',
      inputSchema: ListInput,
    },
    () => result(comms.listAgents(callerId)),
  )
  return server
}
