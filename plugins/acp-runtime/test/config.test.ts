import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { SessionConfigOption } from '@agentclientprotocol/sdk'
import type { ConfigChoice, ConfigOption } from '@mishu/protocol'
import { defaultKey } from '@mishu/protocol'
import { fromAgent, idOf, settle, unmet, view, withMode } from '../src/config.ts'

const select = (id: string, category: string | undefined, current: string, values: string[]): ConfigOption => ({
  id,
  name: id,
  ...(category === undefined ? {} : { category }),
  source: 'config-option',
  type: 'select',
  currentValue: current,
  options: values.map((value) => ({ value, name: value })),
})

describe('fromAgent', () => {
  it('keeps the agent order, groups, booleans and categories, and drops null fields and unknown types', () => {
    const raw = [
      { id: 'model', name: 'Model', description: null, category: 'model', type: 'select', currentValue: 'a', options: [{ group: 'g', name: 'G', options: [{ value: 'a', name: 'A', description: 'first' }] }] },
      { id: 'fast', name: 'Fast', category: 'model_config', type: 'boolean', currentValue: true },
      { id: 'weird', name: 'Weird', type: 'slider', currentValue: 3 },
    ] as unknown as SessionConfigOption[]

    expect(fromAgent(raw)).toEqual([
      { id: 'model', name: 'Model', category: 'model', source: 'config-option', type: 'select', currentValue: 'a', options: [{ group: 'g', name: 'G', options: [{ value: 'a', name: 'A', description: 'first' }] }] },
      { id: 'fast', name: 'Fast', category: 'model_config', source: 'config-option', type: 'boolean', currentValue: true },
    ])
  })
})

describe('view', () => {
  const modes = { currentModeId: 'agent', availableModes: [{ id: 'read-only', name: 'Read-only' }, { id: 'agent', name: 'Auto' }] }

  it('makes one mode option from session modes when the agent sent no mode option', () => {
    const options = view({ options: [select('model', 'model', 'a', ['a'])], modes })

    expect(options.map((o) => [o.id, o.category, o.source, o.currentValue])).toEqual([
      ['mode', 'mode', 'session-mode', 'agent'],
      ['model', 'model', 'config-option', 'a'],
    ])
  })

  it('ignores the session modes when the agent sent a mode option', () => {
    const options = view({ options: [select('mode', 'mode', 'read-only', ['read-only', 'agent'])], modes })

    expect(options.map((o) => [o.id, o.source, o.currentValue])).toEqual([['mode', 'config-option', 'read-only']])
  })

  it('moves the current mode of both representations together', () => {
    const next = withMode({ options: [select('mode', 'mode', 'agent', ['read-only', 'agent'])], modes }, 'read-only')

    expect([next.modes?.currentModeId, next.options[0]?.currentValue]).toEqual(['read-only', 'read-only'])
  })
})

describe('defaultKey', () => {
  it('keys the three single-selector categories by category and everything else by id', () => {
    expect([select('reasoning_effort', 'thought_level', 'low', ['low']), select('effort', 'thought_level', 'low', ['low']), select('fast', 'model_config', 'on', ['on']), select('x', undefined, 'a', ['a'])].map(defaultKey)).toEqual([
      'thought_level',
      'thought_level',
      'fast',
      'x',
    ])
  })
})

// An agent whose effort values follow its model, like the real ones.
function agentWithDependentEffort(models: Record<string, string[]>, firstEffortThenModel: boolean) {
  let model = Object.keys(models)[0] ?? ''
  let effort = 'medium'
  const log: string[] = []
  const options = (): ConfigOption[] => {
    const modelOption = select('model', 'model', model, Object.keys(models))
    const effortOption = select('effort', 'thought_level', effort, models[model] ?? [])
    return firstEffortThenModel ? [effortOption, modelOption] : [modelOption, effortOption]
  }
  return {
    log,
    options,
    apply: (option: ConfigOption, value: ConfigChoice): Promise<ConfigOption[]> => {
      log.push(`${option.id}=${String(value)}`)
      if (option.id === 'model') {
        model = String(value)
        if (!(models[model] ?? []).includes(effort)) effort = 'medium'
      } else if (option.id === 'effort' && (models[model] ?? []).includes(String(value))) effort = String(value)
      else return Promise.reject(new Error('rejected'))
      return Promise.resolve(options())
    },
  }
}

const MODELS = { fast: ['low', 'medium'], smart: ['low', 'medium', 'high', 'max'] }

describe('settle', () => {
  it.each([false, true])('sets a dependent effort after its model whatever order the agent lists them in (effort first: %s)', async (effortFirst) => {
    const agent = agentWithDependentEffort(MODELS, effortFirst)
    const wants = new Map<string, ConfigChoice[]>([['effort', ['max']], ['model', ['smart']]])

    const settled = await settle(agent.options(), wants, idOf, agent.apply)

    expect(agent.log).toEqual(['model=smart', 'effort=max'])
    expect(settled.options.map((o) => o.currentValue).sort()).toEqual(['max', 'smart'])
    expect(settled.failures).toEqual([])
  })

  it('takes the first candidate the agent offers and leaves a value that cannot be carried alone', async () => {
    const agent = agentWithDependentEffort(MODELS, false)

    const carried = await settle(agent.options(), new Map([['effort', ['max', 'low']]]), idOf, agent.apply)
    const untouched = await settle(agent.options(), new Map([['effort', ['max']]]), idOf, agent.apply)

    expect(agent.log).toEqual(['effort=low'])
    expect(carried.options.find((o) => o.id === 'effort')?.currentValue).toBe('low')
    expect(unmet(untouched.options, new Map([['effort', ['max']]]), idOf, untouched.failures)).toEqual([{ key: 'effort', value: 'max', reason: 'not-offered' }])
  })

  it('keeps going after a rejected value and reports it', async () => {
    const agent = agentWithDependentEffort(MODELS, false)
    const wants = new Map<string, ConfigChoice[]>([['model', ['smart']], ['effort', ['high']]])
    const rejectingModel = (option: ConfigOption, value: ConfigChoice) => (option.id === 'model' ? Promise.reject(new Error('no')) : agent.apply(option, value))

    const settled = await settle(agent.options(), wants, idOf, rejectingModel)

    expect(settled.failures.map((f) => [f.option.id, f.value])).toEqual([['model', 'smart']])
    expect(agent.log).toEqual([])
  })

  it('stops when the agent normalises a value, instead of asking again forever', async () => {
    let calls = 0
    const stubborn = (): Promise<ConfigOption[]> => {
      calls += 1
      return Promise.resolve([select('effort', 'thought_level', 'low', ['low', 'high'])])
    }

    await settle([select('effort', 'thought_level', 'low', ['low', 'high'])], new Map([['effort', ['high']]]), idOf, stubborn)

    expect(calls).toBe(1)
  })

  it('ends with every wanted value that is offered in the final state, for any wants and any listing order', async () => {
    const effort = fc.constantFrom('low', 'medium', 'high', 'max', 'none')
    const model = fc.constantFrom('fast', 'smart', 'gone')
    await fc.assert(
      fc.asyncProperty(effort, model, fc.boolean(), async (wantedEffort, wantedModel, effortFirst) => {
        const agent = agentWithDependentEffort(MODELS, effortFirst)
        const wants = new Map<string, ConfigChoice[]>([['effort', [wantedEffort]], ['model', [wantedModel]]])

        const settled = await settle(agent.options(), wants, idOf, agent.apply)

        const final = Object.fromEntries(settled.options.map((o) => [o.id, o.currentValue]))
        if (wantedModel in MODELS) expect(final['model']).toBe(wantedModel)
        const offered = (MODELS[(final['model'] as keyof typeof MODELS | undefined) ?? 'fast'] ?? []).includes(wantedEffort)
        if (wantedModel in MODELS && offered) expect(final['effort']).toBe(wantedEffort)
        expect(new Set(agent.log).size).toBe(agent.log.length)
      }),
    )
  })
})
