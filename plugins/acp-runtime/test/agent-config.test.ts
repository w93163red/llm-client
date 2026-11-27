import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { boot, removeDir, tempDir } from './helpers.ts'

type Runtime = Awaited<ReturnType<typeof boot>>

let dir = ''
let work = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await tempDir('mishu-config-data-')
  work = await tempDir('mishu-config-work-')
})
afterEach(async () => {
  for (const runtime of running.splice(0)) {
    await runtime.sessions.close()
    await runtime.host.dispose()
  }
  await removeDir(dir)
  await removeDir(work)
})

async function start(env: NodeJS.ProcessEnv = {}): Promise<Runtime> {
  const runtime = await boot(dir, { MISHU_DEV_FAKE_CODEX: '1', MISHU_DEV_FAKE_MODES: '1', ...env })
  running.push(runtime)
  return runtime
}

async function stop(runtime: Runtime): Promise<void> {
  running.splice(running.indexOf(runtime), 1)
  await runtime.sessions.close()
  await runtime.host.dispose()
}

const optionsOf = (runtime: Runtime, id: string) => (runtime.sessions.get(id)?.configOptions ?? []).map((o) => [o.id, o.currentValue])
const errorsOf = (runtime: Runtime, id: string) => runtime.sessions.events(id).flatMap((e) => (e.kind === 'error' ? [e.message] : []))
const assistantTexts = (runtime: Runtime, id: string) => runtime.sessions.events(id).flatMap((e) => (e.kind === 'assistant' ? [e.text] : []))

describe('the options an agent advertises', () => {
  it('are stored in the agent order with their categories, a boolean as a boolean', async () => {
    const runtime = await start()

    const { id } = await runtime.sessions.create({ agent: 'fake', cwd: work })

    expect(runtime.sessions.get(id)?.configOptions?.map((o) => [o.id, o.category, o.type])).toEqual([
      ['model', 'model', 'select'],
      ['thinking_level', 'thought_level', 'select'],
      ['fast', 'model_config', 'boolean'],
    ])
  })

  it('include a custom category and the mode, in Codex order', async () => {
    const runtime = await start()

    const { id } = await runtime.sessions.create({ agent: 'codex', cwd: work })

    expect(runtime.sessions.get(id)?.configOptions?.map((o) => [o.id, o.category])).toEqual([
      ['mode', 'mode'],
      ['model', 'model'],
      ['reasoning_effort', 'thought_level'],
      ['collaboration_mode', 'collaboration_mode'],
    ])
  })

  it('follow a config_option_update the agent sends mid-turn, without becoming the user choice', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'fake', cwd: work })
    await runtime.sessions.setConfig(id, 'model', 'fake-smart')
    await runtime.sessions.setConfig(id, 'thinking_level', 'high')

    await (await runtime.sessions.prompt(id, 'retune')).done

    expect(optionsOf(runtime, id)).toEqual([['model', 'fake-smart'], ['thinking_level', 'low'], ['fast', false]])
    expect(runtime.sessions.get(id)?.config).toEqual({ model: 'fake-smart', thinking_level: 'high' })
  })
})

describe('saving a change', () => {
  it('stores the value the agent confirmed, not the one asked for', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'fake', cwd: work })

    const options = await runtime.sessions.setConfig(id, 'fast', true)

    expect(options.find((o) => o.id === 'fast')?.currentValue).toBe(false)
    expect(runtime.sessions.get(id)?.config).toEqual({ fast: false })
  })

  it('follows a saved option the agent moved with the change, such as an effort reset by a model switch', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'fake', cwd: work })
    await runtime.sessions.setConfig(id, 'model', 'fake-smart')
    await runtime.sessions.setConfig(id, 'thinking_level', 'max')

    await runtime.sessions.setConfig(id, 'model', 'fake-fast')

    expect(runtime.sessions.get(id)?.config).toEqual({ model: 'fake-fast', thinking_level: 'medium' })
  })

  it('refuses a setting or a value the agent does not offer without asking the agent', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'fake', cwd: work })

    await expect(runtime.sessions.setConfig(id, 'nope', 'x')).rejects.toMatchObject({ code: 'bad-request', message: 'the agent has no setting nope' })
    await expect(runtime.sessions.setConfig(id, 'thinking_level', 'max')).rejects.toMatchObject({ code: 'bad-request', message: 'Effort does not offer max' })
  })
})

describe('restoring after the agent resets its settings on load', () => {
  it('puts an effort back after the model it depends on, though the effort was saved first', async () => {
    const first = await start()
    const { id } = await first.sessions.create({ agent: 'fake', cwd: work })
    await first.sessions.setConfig(id, 'thinking_level', 'low')
    await first.sessions.setConfig(id, 'model', 'fake-smart')
    await first.sessions.setConfig(id, 'thinking_level', 'high')
    await (await first.sessions.prompt(id, 'pong')).done
    expect(Object.keys(first.sessions.get(id)?.config ?? {})).toEqual(['thinking_level', 'model'])
    await stop(first)

    const second = await start()
    await (await second.sessions.prompt(id, 'settings')).done

    expect(assistantTexts(second, id)).toEqual(['pong', 'settings: model=fake-smart effort=high fast=false mode=default'])
    expect(errorsOf(second, id)).toEqual([])
    expect(optionsOf(second, id)).toEqual([['model', 'fake-smart'], ['thinking_level', 'high'], ['fast', false]])
  })

  it('restores a boolean, and does not write what the agent reported on load over the saved choice', async () => {
    const first = await start()
    const { id } = await first.sessions.create({ agent: 'fake', cwd: work })
    await first.sessions.setConfig(id, 'model', 'fake-smart')
    await first.sessions.setConfig(id, 'fast', true)
    await (await first.sessions.prompt(id, 'pong')).done
    await stop(first)

    const second = await start()
    await second.sessions.load(id)

    expect(optionsOf(second, id)).toEqual([['model', 'fake-smart'], ['thinking_level', 'medium'], ['fast', true]])
    expect(second.sessions.get(id)?.config).toEqual({ model: 'fake-smart', fast: true })
  })

  it('reports a saved value the agent no longer offers, keeps the rest, and still opens', async () => {
    const first = await start()
    const { id } = await first.sessions.create({ agent: 'fake', cwd: work })
    await first.sessions.setConfig(id, 'model', 'fake-smart')
    await first.sessions.setConfig(id, 'thinking_level', 'max')
    await (await first.sessions.prompt(id, 'pong')).done
    await stop(first)
    const file = join(dir, 'sessions', `${id}.json`)
    await writeFile(file, (await readFile(file, 'utf8')).replace('"max"', '"extreme"'))

    const second = await start()
    await second.sessions.load(id)

    expect(second.sessions.get(id)?.status).toBe('idle')
    expect(errorsOf(second, id)).toEqual(['could not restore the thinking_level setting extreme: the agent does not offer that value'])
    expect(optionsOf(second, id)[0]).toEqual(['model', 'fake-smart'])
  })
})

describe('a mode the agent only lists as a session mode', () => {
  it('gets a mode option that is set with set_mode, saved as the agent mode and restored', async () => {
    const first = await start()
    const { id } = await first.sessions.create({ agent: 'opencode', cwd: work })
    expect(first.sessions.get(id)?.configOptions?.[0]).toMatchObject({ id: 'mode', category: 'mode', source: 'session-mode', currentValue: 'agent' })

    await first.sessions.setConfig(id, 'mode', 'read-only')
    await (await first.sessions.prompt(id, 'pong')).done
    expect(first.sessions.get(id)).toMatchObject({ agentMode: 'read-only', config: {} })
    await stop(first)

    const second = await start()
    await second.sessions.load(id)

    expect(second.sessions.get(id)?.configOptions?.[0]).toMatchObject({ currentValue: 'read-only' })
    expect(errorsOf(second, id)).toEqual([])
  })
})

describe('a mode that is a config option', () => {
  it('is saved as the agent mode, never as a plain setting, so the strict start survives a later change', async () => {
    const first = await start()
    const { id } = await first.sessions.create({ agent: 'codex', cwd: work, agentMode: 'read-only' })
    expect(first.sessions.get(id)?.agentMode).toBe('read-only')

    await first.sessions.setConfig(id, 'mode', 'agent-full-access')
    await (await first.sessions.prompt(id, 'pong')).done
    await stop(first)
    const second = await start()
    await second.sessions.load(id)

    expect(second.sessions.get(id)).toMatchObject({ agentMode: 'agent-full-access', config: {} })
    expect(optionsOf(second, id)[0]).toEqual(['mode', 'agent-full-access'])
  })
})

describe('defaults for a new session', () => {
  it('start on the last confirmed choices for that agent', async () => {
    const runtime = await start()
    const { id: first } = await runtime.sessions.create({ agent: 'fake', cwd: work })
    await runtime.sessions.setConfig(first, 'model', 'fake-smart')
    await runtime.sessions.setConfig(first, 'thinking_level', 'high')

    const { id } = await runtime.sessions.create({ agent: 'fake', cwd: work })

    expect(optionsOf(runtime, id)).toEqual([['model', 'fake-smart'], ['thinking_level', 'high'], ['fast', false]])
    expect(runtime.sessions.get(id)?.config).toEqual({ model: 'fake-smart', thinking_level: 'high' })
    expect(errorsOf(runtime, id)).toEqual([])
  })

  it('survive a restart of the server', async () => {
    const first = await start()
    const { id } = await first.sessions.create({ agent: 'fake', cwd: work })
    await first.sessions.setConfig(id, 'model', 'fake-smart')
    await stop(first)

    const second = await start()
    const created = await second.sessions.create({ agent: 'fake', cwd: work })

    expect(optionsOf(second, created.id)[0]).toEqual(['model', 'fake-smart'])
  })

  it('carry an effort to another agent whose effort has a different id, where the value exists', async () => {
    const runtime = await start()
    const { id: claude } = await runtime.sessions.create({ agent: 'fake', cwd: work })
    await runtime.sessions.setConfig(claude, 'thinking_level', 'low')

    const { id } = await runtime.sessions.create({ agent: 'codex', cwd: work })

    expect(optionsOf(runtime, id)).toContainEqual(['reasoning_effort', 'low'])
  })

  it('show the agent default, with no error, for an effort the other agent does not have', async () => {
    const runtime = await start()
    const { id: claude } = await runtime.sessions.create({ agent: 'fake', cwd: work })
    await runtime.sessions.setConfig(claude, 'model', 'fake-smart')
    await runtime.sessions.setConfig(claude, 'thinking_level', 'max')

    const { id } = await runtime.sessions.create({ agent: 'codex', cwd: work })

    expect(optionsOf(runtime, id)).toContainEqual(['reasoning_effort', 'medium'])
    expect(optionsOf(runtime, id)).toContainEqual(['model', 'fake-fast'])
    expect(errorsOf(runtime, id)).toEqual([])
  })

  it('never inherit a permission mode', async () => {
    const runtime = await start()
    const { id: first } = await runtime.sessions.create({ agent: 'codex', cwd: work })
    await runtime.sessions.setConfig(first, 'mode', 'agent-full-access')

    const { id } = await runtime.sessions.create({ agent: 'codex', cwd: work })

    expect(optionsOf(runtime, id)[0]).toEqual(['mode', 'agent'])
  })

  it('give an explicitly requested mode priority', async () => {
    const runtime = await start()

    const { id } = await runtime.sessions.create({ agent: 'codex', cwd: work, agentMode: 'read-only' })

    expect(optionsOf(runtime, id)[0]).toEqual(['mode', 'read-only'])
  })
})

describe('a model picked before the session starts', () => {
  it('starts the session on that model, and the next session starts on it too', async () => {
    const runtime = await start()

    const { id } = await runtime.sessions.create({ agent: 'fake', cwd: work, model: 'fake-smart' })
    const { id: next } = await runtime.sessions.create({ agent: 'fake', cwd: work })

    expect(optionsOf(runtime, id)[0]).toEqual(['model', 'fake-smart'])
    expect(runtime.sessions.get(id)?.config).toEqual({ model: 'fake-smart' })
    expect(optionsOf(runtime, next)[0]).toEqual(['model', 'fake-smart'])
    expect(errorsOf(runtime, id)).toEqual([])
  })

  it('remembers the pick across a restart of the server', async () => {
    const first = await start()
    await first.sessions.create({ agent: 'fake', cwd: work, model: 'fake-smart' })
    await stop(first)

    const second = await start()
    const { id } = await second.sessions.create({ agent: 'fake', cwd: work })

    expect(optionsOf(second, id)[0]).toEqual(['model', 'fake-smart'])
  })

  it('falls back to the remembered default when the agent does not offer it', async () => {
    const runtime = await start()
    const { id: first } = await runtime.sessions.create({ agent: 'fake', cwd: work })
    await runtime.sessions.setConfig(first, 'model', 'fake-smart')

    const { id } = await runtime.sessions.create({ agent: 'fake', cwd: work, model: 'no-such-model' })
    expect(optionsOf(runtime, id)[0]).toEqual(['model', 'fake-smart'])
    expect(errorsOf(runtime, id)).toEqual([])

    const { id: after } = await runtime.sessions.create({ agent: 'fake', cwd: work })
    expect(optionsOf(runtime, after)[0]).toEqual(['model', 'fake-smart'])
  })

  it('leaves the agent default and remembers nothing when it was never set and the model is not offered', async () => {
    const runtime = await start()

    const { id } = await runtime.sessions.create({ agent: 'fake', cwd: work, model: 'no-such-model' })
    const { id: next } = await runtime.sessions.create({ agent: 'fake', cwd: work })

    expect(optionsOf(runtime, id)[0]).toEqual(['model', 'fake-fast'])
    expect(optionsOf(runtime, next)[0]).toEqual(['model', 'fake-fast'])
  })
})

describe('SessionService.latestModel', () => {
  it('has no model for an agent that never ran', async () => {
    const runtime = await start()
    await runtime.sessions.create({ agent: 'codex', cwd: work })

    expect(runtime.sessions.latestModel('fake')).toBeNull()
  })

  it('lists the models the agent reported, current on the remembered one', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'fake', cwd: work })
    expect(runtime.sessions.latestModel('fake')).toMatchObject({ id: 'model', category: 'model', currentValue: 'fake-fast' })

    await runtime.sessions.setConfig(id, 'model', 'fake-smart')

    const option = runtime.sessions.latestModel('fake')
    expect(option?.currentValue).toBe('fake-smart')
    expect(option?.options).toEqual([
      { value: 'fake-fast', name: 'fake-fast' },
      { value: 'fake-smart', name: 'fake-smart' },
    ])
  })

  it('is current on the remembered model even when the newest session shows another', async () => {
    const first = await start()
    const { id } = await first.sessions.create({ agent: 'fake', cwd: work })
    await first.sessions.setConfig(id, 'model', 'fake-smart')
    await stop(first)
    const file = join(dir, 'sessions', `${id}.json`)
    await writeFile(file, (await readFile(file, 'utf8')).replace(/("currentValue":\s*)"fake-smart"/g, '$1"fake-fast"'))

    const second = await start()

    expect(second.sessions.get(id)?.configOptions?.find((o) => o.id === 'model')?.currentValue).toBe('fake-fast')
    expect(second.sessions.latestModel('fake')?.currentValue).toBe('fake-smart')
  })
})
