import type { SessionConfigOption, SessionModeState } from '@agentclientprotocol/sdk'
import { offers } from '@mishu/protocol'
import type { ConfigChoice, ConfigGroup, ConfigOption, ConfigValue } from '@mishu/protocol'

type RawValue = Extract<SessionConfigOption, { type: 'select' }>['options'][number]

function value(raw: { value: string; name: string; description?: string | null | undefined }): ConfigValue {
  return { value: raw.value, name: raw.name, ...(raw.description ? { description: raw.description } : {}) }
}

type RawGroup = Extract<RawValue, { group: string }>
type RawPlain = Exclude<RawValue, RawGroup>
const isGroup = (entry: RawValue): entry is RawGroup => 'group' in entry

function selectEntries(raw: readonly RawValue[]): ConfigValue[] | ConfigGroup[] {
  const groups = raw.filter(isGroup)
  if (groups.length > 0) return groups.map((group) => ({ group: group.group, name: group.name, options: group.options.map(value) }))
  return raw.filter((entry): entry is RawPlain => !isGroup(entry)).map(value)
}

// The agent's array order is its priority, so the order is kept. A type this client does not know is
// skipped, as the ACP spec asks.
export function fromAgent(raw: readonly SessionConfigOption[] | null | undefined): ConfigOption[] {
  const out: ConfigOption[] = []
  for (const option of raw ?? []) {
    const base = {
      id: option.id,
      name: option.name,
      ...(option.description ? { description: option.description } : {}),
      ...(option.category ? { category: option.category } : {}),
      source: 'config-option' as const,
    }
    const type: string = option.type
    if (type === 'select' && option.type === 'select') out.push({ ...base, type: 'select', currentValue: option.currentValue, options: selectEntries(option.options) })
    else if (type === 'boolean' && option.type === 'boolean') out.push({ ...base, type: 'boolean', currentValue: option.currentValue })
  }
  return out
}

export interface Reported {
  readonly options: readonly ConfigOption[]
  readonly modes: SessionModeState | null
}

export const NOTHING_REPORTED: Reported = { options: [], modes: null }

export function reported(response: { configOptions?: readonly SessionConfigOption[] | null; modes?: SessionModeState | null }): Reported {
  return { options: fromAgent(response.configOptions), modes: response.modes ?? null }
}

const MODE_OPTION_ID = 'mode'

function modeOption(modes: SessionModeState): ConfigOption {
  return {
    id: MODE_OPTION_ID,
    name: 'Mode',
    category: 'mode',
    source: 'session-mode',
    type: 'select',
    currentValue: modes.currentModeId,
    options: modes.availableModes.map((mode) => value({ value: mode.id, name: mode.name, description: mode.description })),
  }
}

// Config options supersede session modes. Only an agent that sends modes and no mode option gets
// one made from its modes, so the web client has a single kind of chip.
export function view(state: Reported): ConfigOption[] {
  const hasMode = state.options.some((option) => option.category === 'mode' || option.id === MODE_OPTION_ID)
  return state.modes !== null && !hasMode ? [modeOption(state.modes), ...state.options] : [...state.options]
}

export function withOptions(state: Reported, options: readonly ConfigOption[]): Reported {
  return { ...state, options }
}

export function withMode(state: Reported, modeId: string): Reported {
  return {
    modes: state.modes === null ? null : { ...state.modes, currentModeId: modeId },
    options: state.options.map((option) => (option.category === 'mode' && option.type === 'select' ? { ...option, currentValue: modeId } : option)),
  }
}

export type Wants = ReadonlyMap<string, readonly ConfigChoice[]>

export interface Failure {
  readonly option: ConfigOption
  readonly value: ConfigChoice
  readonly error: unknown
}

export interface Settled {
  readonly options: ConfigOption[]
  readonly failures: Failure[]
}

// Zed's apply_default_config_options: take the next option, in the agent's order, whose wanted value
// is offered now and differs from the current one, set it, and read the options the agent returns
// before choosing again. A dependent option (an effort list that follows the model) is skipped
// until the option it depends on has been set. Each (option, value, current value) triple is tried
// once, so an agent that normalises a value cannot make this loop forever.
export async function settle(
  start: readonly ConfigOption[],
  wants: Wants,
  keyOf: (option: ConfigOption) => string,
  apply: (option: ConfigOption, value: ConfigChoice) => Promise<ConfigOption[]>,
): Promise<Settled> {
  let options = [...start]
  const failures: Failure[] = []
  const tried = new Set<string>()
  for (;;) {
    const step = nextStep(options, wants, keyOf, tried)
    if (step === undefined) return { options, failures }
    tried.add(step.signature)
    try {
      options = await apply(step.option, step.value)
    } catch (error) {
      failures.push({ option: step.option, value: step.value, error })
    }
  }
}

function nextStep(options: readonly ConfigOption[], wants: Wants, keyOf: (option: ConfigOption) => string, tried: ReadonlySet<string>) {
  for (const option of options) {
    const candidates = wants.get(keyOf(option))
    const wanted = candidates?.find((candidate) => offers(option, candidate))
    if (wanted === undefined || wanted === option.currentValue) continue
    const signature = JSON.stringify([option.id, wanted, option.currentValue])
    if (!tried.has(signature)) return { option, value: wanted, signature }
  }
  return undefined
}

export interface Unmet {
  readonly key: string
  readonly value: ConfigChoice
  readonly reason: 'no-such-option' | 'not-offered'
}

// What `wants` asked for that the options do not show once settling ended, and no failure already explains.
export function unmet(options: readonly ConfigOption[], wants: Wants, keyOf: (option: ConfigOption) => string, failures: readonly Failure[]): Unmet[] {
  const out: Unmet[] = []
  for (const [key, candidates] of wants) {
    const option = options.find((o) => keyOf(o) === key)
    const first = candidates[0]
    if (first === undefined) continue
    if (option === undefined) out.push({ key, value: first, reason: 'no-such-option' })
    else if (!candidates.some((candidate) => candidate === option.currentValue) && !failures.some((f) => f.option.id === option.id)) {
      out.push({ key, value: first, reason: 'not-offered' })
    }
  }
  return out
}

export const idOf = (option: ConfigOption): string => option.id
