import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// A packaged Mishu bundles the agent next to the server, as pi-agent.mjs. In the source tree it is main.ts.
const bundled = fileURLToPath(new URL('./pi-agent.mjs', import.meta.url))

export const PI_AGENT_ENTRY = existsSync(bundled) ? bundled : fileURLToPath(new URL('./main.ts', import.meta.url))
