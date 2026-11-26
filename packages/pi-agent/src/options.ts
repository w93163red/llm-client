import type { SessionConfigOption, SessionModeState } from '@agentclientprotocol/sdk'
import { z } from 'zod'
import type { PiModel, PiThinkingLevel } from './pi.ts'

// "Ask first" is the strict mode Mishu offers in the new-session screen. Pi's own behaviour is `auto`: it never asks.
export const MODES = {
  auto: { name: 'Auto', description: 'Run every tool without asking, as Pi does by default.' },
  ask: { name: 'Ask first', description: 'Ask before writing or editing a file, running a command, or calling a tool that may change things.' },
} as const

export const ModeId = z.enum(['auto', 'ask'])
export type ModeId = z.infer<typeof ModeId>

export const DEFAULT_MODE: ModeId = 'auto'

export function modeState(current: ModeId): SessionModeState {
  return { currentModeId: current, availableModes: ModeId.options.map((id) => ({ id, name: MODES[id].name, description: MODES[id].description })) }
}

export const MODEL_OPTION = 'model'
export const THINKING_OPTION = 'thinking_level'

export const modelValue = (model: Pick<PiModel, 'provider' | 'id'>): string => `${model.provider}/${model.id}`

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

export interface OptionState {
  readonly models: readonly PiModel[]
  readonly model: PiModel | undefined
  readonly levels: readonly PiThinkingLevel[]
  readonly level: PiThinkingLevel
}

// The models and thinking levels come from Pi's own configuration (models.json, settings.json, logins). Nothing here names a provider or a model.
export function configOptions(state: OptionState): SessionConfigOption[] {
  const out: SessionConfigOption[] = []
  const listed = state.model !== undefined && !state.models.some((m) => modelValue(m) === modelValue(state.model as PiModel)) ? [...state.models, state.model] : state.models
  if (state.model !== undefined) {
    const providers = [...new Set(listed.map((m) => m.provider))]
    out.push({
      id: MODEL_OPTION,
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: modelValue(state.model),
      options: providers.map((provider) => ({
        group: provider,
        name: provider,
        options: listed.filter((m) => m.provider === provider).map((m) => ({ value: modelValue(m), name: m.name })),
      })),
    })
  }
  if (state.levels.length > 1) {
    out.push({
      id: THINKING_OPTION,
      name: 'Thinking',
      category: 'thought_level',
      type: 'select',
      currentValue: state.level,
      options: state.levels.map((level) => ({ value: level, name: capitalize(level) })),
    })
  }
  return out
}
