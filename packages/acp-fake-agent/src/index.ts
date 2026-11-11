import { fileURLToPath } from 'node:url'

export { createFakeAgent } from './agent.ts'
export type { FakeAgentOptions } from './agent.ts'

export const FAKE_AGENT_ENTRY = fileURLToPath(new URL('./main.ts', import.meta.url))
