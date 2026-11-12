import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ConfigChoice } from '@mishu/protocol'
import type { AgentId } from '@mishu/protocol'
import { z } from 'zod'

const Stored = z.object({
  agents: z.record(z.string(), z.record(z.string(), ConfigChoice)),
  carry: z.record(z.string(), ConfigChoice),
})
type Stored = z.infer<typeof Stored>

// A new session starts on what the user last confirmed for that agent. A permission level is never
// inherited, so a session opens at the agent's own mode unless the user picks one for it.
const NEVER_INHERITED: ReadonlySet<string> = new Set(['mode'])
// An effort chosen for one agent is offered to the others, since the values (low, high) are shared
// even when the option ids differ. Models are not: a model id means nothing to another agent.
const CARRIED: ReadonlySet<string> = new Set(['thought_level'])

export class AgentDefaults {
  readonly #path: string
  #stored: Stored
  #queue: Promise<void> = Promise.resolve()

  private constructor(path: string, stored: Stored) {
    this.#path = path
    this.#stored = stored
  }

  static async open(dataDir: string): Promise<AgentDefaults> {
    const path = join(dataDir, 'agent-defaults.json')
    try {
      return new AgentDefaults(path, Stored.parse(JSON.parse(await readFile(path, 'utf8'))))
    } catch {
      return new AgentDefaults(path, { agents: {}, carry: {} })
    }
  }

  // Most preferred first: the value last chosen for any agent where it carries, then this agent's own.
  candidates(agent: AgentId, key: string): ConfigChoice[] {
    if (NEVER_INHERITED.has(key)) return []
    const wanted = [CARRIED.has(key) ? this.#stored.carry[key] : undefined, this.#stored.agents[agent]?.[key]]
    return wanted.filter((choice): choice is ConfigChoice => choice !== undefined).filter((choice, index, all) => all.indexOf(choice) === index)
  }

  remember(agent: AgentId, key: string, choice: ConfigChoice): Promise<void> {
    if (NEVER_INHERITED.has(key)) return Promise.resolve()
    const { agents, carry } = this.#stored
    this.#stored = {
      agents: { ...agents, [agent]: { ...agents[agent], [key]: choice } },
      carry: CARRIED.has(key) ? { ...carry, [key]: choice } : carry,
    }
    const snapshot = JSON.stringify(this.#stored)
    this.#queue = this.#queue.then(() => writeFile(this.#path, snapshot)).catch((error: unknown) => {
      console.error(`could not save the agent defaults: ${error instanceof Error ? error.message : String(error)}`)
    })
    return this.#queue
  }

  flush(): Promise<void> {
    return this.#queue
  }
}
