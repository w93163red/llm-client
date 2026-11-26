import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const packagedEntry = fileURLToPath(new URL('./pi-agent.mjs', import.meta.url))
const sourceEntry = fileURLToPath(new URL('./main.ts', import.meta.url))

export const PI_AGENT_ENTRY = existsSync(packagedEntry) ? packagedEntry : sourceEntry
