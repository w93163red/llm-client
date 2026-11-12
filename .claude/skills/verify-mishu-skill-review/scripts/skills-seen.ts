import { Adapter } from '../../../../plugins/acp-runtime/src/adapter.ts'
import { builtinEntries } from '../../../../plugins/acp-runtime/src/agents.ts'
import { methods } from '@agentclientprotocol/sdk'

const [agentId, cwd, prefix] = process.argv.slice(2)
if (agentId === undefined || cwd === undefined || prefix === undefined) {
  console.error('usage: skills-seen.ts AGENT CWD NAME_PREFIX')
  process.exit(2)
}

const entry = builtinEntries({}, process.cwd()).find((candidate) => candidate.id === agentId)
if (entry === undefined) {
  console.error(`no agent ${agentId}`)
  process.exit(2)
}

const COMMANDS_WAIT_MS = 15_000

const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !entry.envDropPatterns.some((p) => (p.endsWith('*') ? name.startsWith(p.slice(0, -1)) : name === p))))
const adapter = await Adapter.start(entry, env)
const listed: { names: string[] | null } = { names: null }
const created = await adapter.agent.request(methods.agent.session.new, { cwd, mcpServers: [] })
adapter.register(created.sessionId, {
  onUpdate(update) {
    if (update.sessionUpdate === 'available_commands_update') listed.names = update.availableCommands.map((command) => command.name)
  },
  onPermission: () => Promise.resolve({ outcome: { outcome: 'cancelled' } }),
})
const deadline = Date.now() + COMMANDS_WAIT_MS
while (listed.names === null && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200))
await adapter.close()
if (listed.names === null) {
  console.error(`${agentId} sent no available_commands_update within ${String(COMMANDS_WAIT_MS)} ms`)
  process.exit(1)
}
const seen = listed.names
console.log(JSON.stringify({ agent: agentId, cwd, total: seen.length, seen: seen.filter((name) => name.includes(prefix)).sort() }))
