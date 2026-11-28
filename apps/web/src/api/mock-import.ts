import { RECENTLY_ACTIVE_MS, SessionId } from '@mishu/protocol'
import type { AgentId, ImportableResponse, ImportableSession } from '@mishu/protocol'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { ApiRequestError } from './request-error.ts'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const HOME = '/Users/demo'
const RELAY = `${HOME}/code/relay-sdk`
const DOCS = `${HOME}/code/docs-site`
const INFRA = `${HOME}/code/infra`
const NOTES = `${HOME}/code/notes`

export interface SampleTurn {
  readonly user: string
  readonly assistant: string
}

export interface SampleSession {
  readonly id: string
  readonly cwd: string
  readonly title: string | null
  readonly agoMs: number
  readonly turns: readonly SampleTurn[]
  readonly broken?: boolean
  readonly importedAs?: string
}

export const MOCK_IMPORT_STORES: Readonly<Partial<Record<AgentId, string>>> = {
  claude: `${HOME}/.claude/projects`,
  codex: `${HOME}/.codex/sessions`,
  opencode: `${HOME}/.local/share/opencode/storage`,
  pi: `${HOME}/.pi/agent/sessions`,
}

const SAMPLES: Readonly<Partial<Record<AgentId, readonly SampleSession[]>>> = {
  claude: [
    {
      id: 'claude-native-1',
      cwd: RELAY,
      title: 'Why does the retry test hang on CI',
      agoMs: 4 * MINUTE,
      turns: [
        { user: 'The retry test hangs on CI but passes locally. Where should I look first?', assistant: 'The test waits on a real timer. CI machines are slower, so the wait can pass the test timeout. Start with the fake timers setup in retry.test.ts.' },
        { user: 'Can you show me the setup?', assistant: 'It calls vi.useFakeTimers() after the client is built, so the first delay uses the real clock. Move the call above the client.' },
      ],
    },
    {
      id: 'claude-native-2',
      cwd: RELAY,
      title: 'Add request tracing hooks',
      agoMs: 3 * HOUR,
      turns: [
        { user: 'Add an onRequest and onResponse hook to the client options.', assistant: 'Added both hooks to ClientOptions. They run in order and a throwing hook is reported without failing the request.' },
        { user: 'Document them in docs/hooks.md.', assistant: 'Wrote docs/hooks.md with one example for each hook.' },
        { user: 'Thanks. Add a test for the throwing case.', assistant: 'Added test/hooks.test.ts. It checks that the request still completes and the error reaches onError.' },
      ],
    },
    {
      id: 'claude-native-3',
      cwd: DOCS,
      title: null,
      agoMs: 2 * DAY,
      turns: [{ user: 'Check the sidebar order on the docs site.', assistant: 'The sidebar sorts by file name. Add a weight field to the front matter to control the order.' }],
    },
    {
      id: 'claude-native-4',
      cwd: INFRA,
      title: 'Rotate the staging keys',
      agoMs: 9 * DAY,
      turns: [
        { user: 'Write the steps to rotate the staging keys.', assistant: 'Create the new key, deploy it next to the old one, move traffic over, then remove the old key.' },
        { user: 'Add a rollback step.', assistant: 'If the new key fails the health probe, point the secret back at the old key and redeploy.' },
      ],
    },
    {
      id: 'claude-native-zod',
      cwd: RELAY,
      title: 'Migrate config loader to zod',
      agoMs: 3 * DAY,
      turns: [{ user: 'Migrate the config loader to zod.', assistant: 'The loader now parses with a zod schema and reports the failing field.' }],
      importedAs: 's-zod',
    },
    {
      id: 'claude-native-gone',
      cwd: NOTES,
      title: 'Plan the offline mode',
      agoMs: 40 * DAY,
      turns: [{ user: 'Sketch an offline mode for the client.', assistant: 'Queue writes in IndexedDB and replay them when the connection returns.' }],
      broken: true,
    },
  ],
  codex: [
    {
      id: 'codex-native-1',
      cwd: RELAY,
      title: 'Review the retry patch',
      agoMs: 26 * HOUR,
      turns: [
        { user: 'Review the retry patch on this branch.', assistant: 'The patch is sound. One note: computeDelay() reads Math.random() directly, so tests cannot fix the jitter.' },
        { user: 'Suggest a fix.', assistant: 'Take a random function in the options and default it to Math.random.' },
      ],
    },
    {
      id: 'codex-native-2',
      cwd: INFRA,
      title: 'Add a health probe',
      agoMs: 6 * DAY,
      turns: [{ user: 'Add a health probe to the staging stack.', assistant: 'Added a probe at /healthz that checks the database and the queue.' }],
    },
    {
      id: 'codex-native-3',
      cwd: NOTES,
      title: null,
      agoMs: 14 * DAY,
      turns: [{ user: 'Summarize the meeting notes in this folder.', assistant: 'Three decisions were made: ship on Friday, freeze the API, and move the demo to Tuesday.' }],
    },
  ],
  pi: [
    {
      id: 'pi-native-1',
      cwd: DOCS,
      title: 'Rewrite the quickstart',
      agoMs: 5 * HOUR,
      turns: [
        { user: 'Rewrite the quickstart for a first-time reader.', assistant: 'The new quickstart has four steps and one runnable example.' },
        { user: 'Shorten step two.', assistant: 'Step two is now two sentences.' },
      ],
    },
    {
      id: 'pi-native-2',
      cwd: RELAY,
      title: 'Trim the changelog',
      agoMs: 20 * DAY,
      turns: [{ user: 'Trim the changelog to the last three releases.', assistant: 'Older entries moved to docs/changelog-archive.md.' }],
    },
  ],
}

export const tooOldSentence = (agent: AgentId): string =>
  `${AGENT_NAMES[agent]} no longer has that session. It may have been deleted, or it is too old for ${AGENT_NAMES[agent]} to load.`

export const notSignedInSentence = (agent: AgentId): string => `${AGENT_NAMES[agent]} is not signed in. Open ${AGENT_NAMES[agent]} in a terminal, sign in, then try again.`

export function sampleOf(agent: AgentId, agentSessionId: string): SampleSession | undefined {
  return SAMPLES[agent]?.find((sample) => sample.id === agentSessionId)
}

function importedFor(importedIds: ReadonlyMap<string, string>, agent: AgentId, id: string): ImportableSession['imported'] {
  const known = importedIds.get(`${agent}:${id}`)
  return known === undefined ? null : SessionId.parse(known)
}

export function listImportableSamples(agent: AgentId, now: number, importedIds: ReadonlyMap<string, string>, cwd?: string): ImportableResponse {
  if (agent === 'opencode') throw new ApiRequestError(notSignedInSentence(agent), 409, 'agent-unavailable')
  const samples = SAMPLES[agent]
  if (samples === undefined) throw new ApiRequestError(`${AGENT_NAMES[agent]} does not offer a list of its sessions.`, 409, 'agent-unavailable')
  const sessions: ImportableSession[] = samples
    .filter((sample) => cwd === undefined || sample.cwd === cwd)
    .toSorted((a, b) => a.agoMs - b.agoMs)
    .map((sample) => ({
      agentSessionId: sample.id,
      cwd: sample.cwd,
      title: sample.title,
      updatedAt: new Date(now - sample.agoMs).toISOString(),
      messages: sample.turns.length * 2,
      imported: importedFor(importedIds, agent, sample.id),
      recentlyActive: sample.agoMs < RECENTLY_ACTIVE_MS,
    }))
  const store = MOCK_IMPORT_STORES[agent]
  return { agent, ...(store === undefined ? {} : { store }), sessions, truncated: false }
}

export function seededImports(): Map<string, string> {
  const known = new Map<string, string>()
  for (const [agent, samples] of Object.entries(SAMPLES)) {
    for (const sample of samples) if (sample.importedAs !== undefined) known.set(`${agent}:${sample.id}`, sample.importedAs)
  }
  return known
}
