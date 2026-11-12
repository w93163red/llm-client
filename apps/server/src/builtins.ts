import { acpRuntime } from '@mishu/acp-runtime'
import { agentComms } from '@mishu/agent-comms'
import type { BuiltinRegistry } from '@mishu/plugin-host'
import { skillReview } from '@mishu/skill-review'
import { terminals } from '@mishu/terminal'

const DESCRIPTIONS: Readonly<Record<string, string>> = {
  'acp-runtime': 'Runs coding agents over ACP and keeps the sessions. Mishu cannot work without it.',
  'agent-comms': 'Lets agents hand work to each other and send messages, and adds the Tasks and Messages tabs.',
  'skill-review': 'Reviews finished sessions and saves what the agent learned as skills.',
}

export function builtins(options: { dataDir: string; env: NodeJS.ProcessEnv }): BuiltinRegistry {
  const registry: BuiltinRegistry = { 'acp-runtime': acpRuntime(options), 'agent-comms': agentComms(), 'skill-review': skillReview(options), terminal: terminals({ env: options.env }) }
  return Object.fromEntries(
    Object.entries(registry).map(([name, plugin]) => {
      const description = DESCRIPTIONS[name]
      return [name, description === undefined ? plugin : { description, ...plugin }]
    }),
  )
}
