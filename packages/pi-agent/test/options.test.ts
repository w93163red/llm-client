import { describe, expect, it } from 'vitest'
import { configOptions, modeState, modelValue } from '../src/options.ts'
import { model } from './harness.ts'

describe('config options', () => {
  it('lists the models Pi offers by provider, and the thinking levels of the current model', () => {
    const a = model('alpha', 'big')
    const options = configOptions({ models: [a, model('alpha', 'small'), model('beta', 'one')], model: a, levels: ['off', 'low', 'high'], level: 'low' })

    expect(options).toEqual([
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        type: 'select',
        currentValue: 'alpha/big',
        options: [
          { group: 'alpha', name: 'alpha', options: [{ value: 'alpha/big', name: 'BIG' }, { value: 'alpha/small', name: 'SMALL' }] },
          { group: 'beta', name: 'beta', options: [{ value: 'beta/one', name: 'ONE' }] },
        ],
      },
      {
        id: 'thinking_level',
        name: 'Thinking',
        category: 'thought_level',
        type: 'select',
        currentValue: 'low',
        options: [{ value: 'off', name: 'Off' }, { value: 'low', name: 'Low' }, { value: 'high', name: 'High' }],
      },
    ])
  })

  it('leaves out the thinking option for a model that cannot think, and keeps a current model that Pi no longer lists', () => {
    const gone = model('old', 'retired')

    const options = configOptions({ models: [model('alpha', 'big')], model: gone, levels: ['off'], level: 'off' })

    expect(options.map((o) => o.id)).toEqual(['model'])
    expect(options[0]).toMatchObject({ currentValue: 'old/retired', options: [{ group: 'alpha' }, { group: 'old', options: [{ value: 'old/retired' }] }] })
  })

  it('shows no model option when the session has no model', () => {
    expect(configOptions({ models: [], model: undefined, levels: [], level: 'off' })).toEqual([])
  })

  it('names a model by provider and id', () => {
    expect(modelValue(model('p', 'm'))).toBe('p/m')
  })
})

describe('modes', () => {
  it('offers Auto, which is Pi as it runs, and Ask first, the strict one', () => {
    expect(modeState('ask')).toMatchObject({ currentModeId: 'ask', availableModes: [{ id: 'auto', name: 'Auto' }, { id: 'ask', name: 'Ask first' }] })
  })
})
