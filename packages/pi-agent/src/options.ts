import type { SessionConfigOption, SessionModeState } from '@agentclientprotocol/sdk'
import { z } from 'zod'
import type { PiModel, PiThinkingLevel } from './pi.ts'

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

export function configOptions(state: OptionState): SessionConfigOption[] {
  const out: SessionConfigOption[] = []
  const current = state.model
  const listed = current !== undefined && !state.models.some((m) => modelValue(m) === modelValue(current)) ? [...state.models, current] : state.models
  if (current !== undefined) {
    const providers = [...new Set(listed.map((m) => m.provider))]
    out.push({
      id: MODEL_OPTION,
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: modelValue(current),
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
