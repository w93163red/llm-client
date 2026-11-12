import { afterEach, describe, expect, it } from 'vitest'
import { defineService, PluginHost, PluginOpError } from '@mishu/plugin-host'
import type { BuiltinRegistry, PluginHostOptions, PluginStatus } from '@mishu/plugin-host'

const isBox = (value: unknown): value is { readonly n: number } => typeof value === 'object' && value !== null && 'n' in value
const Alpha = defineService('alpha', isBox)
const Beta = defineService('beta', isBox)

const hosts: PluginHost[] = []

function hostWith(builtins: BuiltinRegistry, options: Omit<PluginHostOptions, 'builtins'> = {}) {
  const host = new PluginHost({ builtins, applyTimeoutMs: 40, ...options })
  hosts.push(host)
  return host
}

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()))
})

const states = (host: PluginHost) => Object.fromEntries(host.statuses().map((s) => [s.name, s.state]))

function chain(log: string[] = []): BuiltinRegistry {
  return {
    base: {
      provides: [Alpha],
      apply(ctx) {
        log.push('base up')
        ctx.provide(Alpha, { n: 1 })
        ctx.effect(() => () => {
          log.push('base down')
        })
      },
    },
    mid: {
      inject: [Alpha],
      provides: [Beta],
      apply(ctx) {
        log.push('mid up')
        ctx.provide(Beta, { n: ctx.use(Alpha).n + 1 })
        ctx.effect(() => () => {
          log.push('mid down')
        })
      },
    },
    leaf: {
      inject: [Beta],
      apply(ctx) {
        log.push('leaf up')
        ctx.contribute('panel.tab', { id: 'leaf', payload: { label: 'Leaf' } })
        ctx.effect(() => () => {
          log.push('leaf down')
        })
      },
    },
  }
}

const rejection = async (promise: Promise<unknown>): Promise<PluginOpError> => {
  const error = await promise.then(
    () => null,
    (cause: unknown) => cause,
  )
  if (!(error instanceof PluginOpError)) throw new Error(`expected a PluginOpError, got ${String(error)}`)
  return error
}

describe('disable and enable', () => {
  it('disable takes a plugin out of the slots and services, and enable brings it back', async () => {
    const host = hostWith({ ...chain(), tail: { apply(ctx) { ctx.contribute('panel.tab', { id: 'tail', payload: { label: 'Tail' } }) } } })
    await host.boot()
    expect(await host.disable('tail')).toEqual({ name: 'tail', state: 'disabled', reason: 'user' })
    expect(host.slots.list('panel.tab').map((tab) => tab.id)).toEqual(['leaf'])
    expect(await host.enable('tail')).toEqual({ name: 'tail', state: 'active' })
    expect(host.slots.list('panel.tab').map((tab) => tab.id)).toEqual(['leaf', 'tail'])
    expect(host.liveFibers('tail')).toBe(1)
  })

  it('refuses to disable an essential plugin', async () => {
    const host = hostWith({ core: { essential: true, apply() {} } })
    await host.boot()
    const error = await rejection(host.disable('core'))
    expect([error.code, error.message]).toEqual(['essential', 'core is essential and cannot be disabled'])
    expect(host.status('core')?.state).toBe('active')
  })

  it('refuses a transition the state does not allow', async () => {
    const host = hostWith({ one: { apply() {} } })
    await host.boot()
    expect((await rejection(host.enable('one'))).message).toBe('cannot enable one while it is active')
    expect((await rejection(host.retry('one'))).message).toBe('cannot retry one while it is active')
    await host.disable('one')
    expect((await rejection(host.disable('one'))).message).toBe('cannot disable one while it is disabled')
    expect((await rejection(host.enable('ghost'))).code).toBe('unknown-plugin')
  })
})

describe('dependents', () => {
  it('answers with the plugins that would stop, and stops nothing', async () => {
    const host = hostWith(chain())
    await host.boot()
    const error = await rejection(host.disable('base'))
    expect([error.code, error.dependents, error.message]).toEqual(['has-dependents', ['leaf', 'mid'], 'base is needed by leaf, mid'])
    expect(states(host)).toEqual({ base: 'active', mid: 'active', leaf: 'active' })
    expect(host.describe('base')?.dependents).toEqual(['leaf', 'mid'])
  })

  it('a cascade stops the dependents first and leaves them failed with the reason', async () => {
    const log: string[] = []
    const host = hostWith(chain(log))
    await host.boot()
    log.length = 0
    expect(await host.disable('base', { cascade: true })).toEqual({ name: 'base', state: 'disabled', reason: 'user' })
    expect(log).toEqual(['leaf down', 'mid down', 'base down'])
    expect(host.status('mid')).toEqual({
      name: 'mid',
      state: 'failed',
      error: { code: 'missing-service', message: 'needs service "alpha"; its provider base is disabled (user)' },
    })
    expect(host.status('leaf')).toEqual({
      name: 'leaf',
      state: 'failed',
      error: { code: 'missing-service', message: 'needs service "beta"; its provider mid failed: needs service "alpha"; its provider base is disabled (user)' },
    })
    expect(host.slots.list('panel.tab')).toEqual([])
  })

  it('never has an active plugin whose provider is stopped, at any status change', async () => {
    const host = hostWith(chain())
    await host.boot()
    const broken: string[] = []
    host.subscribe(() => {
      for (const info of host.list()) {
        if (info.status.state !== 'active') continue
        for (const service of info.injects) {
          const supplied = host.list().some((other) => other.status.state === 'active' && other.provides.includes(service))
          if (!supplied) broken.push(`${info.name} is active without ${service}`)
        }
      }
    })
    await host.disable('base', { cascade: true })
    await host.enable('base', { cascade: true })
    expect(broken).toEqual([])
    expect(states(host)).toEqual({ base: 'active', mid: 'active', leaf: 'active' })
  })

  it('enable with a cascade restarts what failed for want of the provider, deepest provider first', async () => {
    const log: string[] = []
    const host = hostWith(chain(log))
    await host.boot()
    await host.disable('base', { cascade: true })
    log.length = 0
    await host.enable('base')
    expect(states(host)).toEqual({ base: 'active', mid: 'failed', leaf: 'failed' })
    await host.disable('base')
    await host.enable('base', { cascade: true })
    expect(log).toEqual(['base up', 'base down', 'base up', 'mid up', 'leaf up'])
    expect(states(host)).toEqual({ base: 'active', mid: 'active', leaf: 'active' })
  })

  it('counts a provider only when it actually provided the service', async () => {
    const host = hostWith({
      real: { provides: [Alpha], apply: (ctx) => { ctx.provide(Alpha, { n: 1 }) } },
      idle: { provides: [Alpha], apply() {} },
      user: { inject: [Alpha], apply: (ctx) => { ctx.use(Alpha) } },
    })
    await host.boot()
    expect(host.describe('idle')?.dependents).toEqual([])
    expect(host.describe('real')?.dependents).toEqual(['user'])
    expect(await host.disable('idle')).toEqual({ name: 'idle', state: 'disabled', reason: 'user' })
  })
})

describe('retry', () => {
  it('starts a failed plugin on a new fiber and picks up a fixed definition', async () => {
    const host = hostWith({ flaky: { apply() { throw new Error('first try fails') } } })
    await host.boot()
    expect(host.status('flaky')).toEqual({ name: 'flaky', state: 'failed', error: { code: 'apply-failed', message: 'first try fails' } })
    const fixed = await host.retry('flaky', { plugin: { apply(ctx) { ctx.contribute('panel.tab', { id: 'ok', payload: { label: 'Ok' } }) } } })
    expect(fixed).toEqual({ name: 'flaky', state: 'active' })
    expect(host.slots.list('panel.tab').map((tab) => tab.id)).toEqual(['ok'])
    expect(host.liveFibers('flaky')).toBe(1)
  })

  it('a late provide from the hung first attempt is refused after the retry', async () => {
    let release: () => void = () => {}
    const hung = new Promise<void>((resolve) => { release = resolve })
    let attempts = 0
    let late = 'not run'
    const host = hostWith({
      slow: {
        provides: [Alpha],
        async apply(ctx) {
          attempts += 1
          if (attempts === 1) {
            await hung
            try {
              ctx.provide(Alpha, { n: 1 })
              late = 'accepted'
            } catch (error) {
              late = error instanceof Error ? error.message : 'thrown'
            }
            return
          }
          ctx.provide(Alpha, { n: 2 })
        },
      },
    })
    await host.boot()
    expect(host.status('slow')).toEqual({ name: 'slow', state: 'failed', error: { code: 'apply-timeout', message: 'apply did not finish within 40 ms' } })
    expect(host.liveFibers('slow')).toBe(0)
    expect(await host.retry('slow')).toEqual({ name: 'slow', state: 'active' })
    release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(late).toBe('plugin slow is no longer running')
    expect(host.service(Alpha)?.n).toBe(2)
    expect(host.liveFibers('slow')).toBe(1)
  })

  it('a hung retry does not block a later operation on another plugin', async () => {
    const host = hostWith({
      stuck: { apply() { throw new Error('boom') } },
      other: { apply() {} },
    })
    await host.boot()
    const hungAgain = host.retry('stuck', { plugin: { apply: () => new Promise<void>(() => {}) } })
    const disabled = host.disable('other')
    expect(await disabled).toEqual({ name: 'other', state: 'disabled', reason: 'user' })
    expect((await hungAgain).state).toBe('failed')
  })
})

describe('remove and add', () => {
  it('remove drops the plugin and its registrations, and a cascade fails its dependents', async () => {
    const host = hostWith(chain())
    await host.boot()
    expect((await rejection(host.remove('base'))).code).toBe('has-dependents')
    await host.remove('base', { cascade: true })
    expect(host.status('base')).toBeUndefined()
    expect(host.statuses().map((s) => s.name)).toEqual(['mid', 'leaf'])
    expect(host.status('mid')).toEqual({ name: 'mid', state: 'failed', error: { code: 'missing-service', message: 'needs service "alpha", which no plugin provides' } })
  })

  it('remove works on a disabled plugin, and add puts the name back', async () => {
    const host = hostWith({ one: { apply() {} } })
    await host.boot()
    await host.disable('one')
    await host.remove('one')
    expect(host.statuses()).toEqual([])
    expect(await host.add('one', { apply() {} })).toEqual({ name: 'one', state: 'active' })
    expect((await rejection(host.add('one', { apply() {} }))).code).toBe('duplicate-name')
  })

  it('add starts a plugin that injects a running service', async () => {
    const host = hostWith({ base: chain()['base'] ?? { apply() {} } })
    await host.boot()
    expect(await host.add('late', { inject: [Alpha], apply: (ctx) => { ctx.use(Alpha) } })).toEqual({ name: 'late', state: 'active' })
  })
})

describe('boot choices', () => {
  it('starts a denylisted plugin disabled(user), and enable starts it', async () => {
    const host = hostWith({ one: { apply() {} }, two: { apply() {} } }, { disabled: ['two', 'gone'] })
    await host.boot()
    expect(host.status('two')).toEqual({ name: 'two', state: 'disabled', reason: 'user' })
    expect(await host.enable('two')).toEqual({ name: 'two', state: 'active' })
  })

  it('ignores the denylist for an essential plugin', async () => {
    const host = hostWith({ core: { essential: true, apply() {} } }, { disabled: ['core'] })
    await host.boot()
    expect(host.status('core')?.state).toBe('active')
  })

  it('refuses enable while safe mode or an unreadable config holds the plugin', async () => {
    const safe = hostWith({ one: { apply() {} } }, { safeMode: true })
    await safe.boot()
    expect((await rejection(safe.enable('one'))).code).toBe('safe-mode')
    const unreadable = hostWith({ one: { apply() {} } }, { configUnreadable: true })
    await unreadable.boot()
    expect(unreadable.status('one')).toEqual({ name: 'one', state: 'disabled', reason: 'config-unreadable' })
    expect((await rejection(unreadable.enable('one'))).code).toBe('config-unreadable')
  })

  it('refuses operations after dispose', async () => {
    const host = hostWith({ one: { apply() {} } })
    await host.boot()
    await host.dispose()
    expect((await rejection(host.disable('one'))).code).toBe('disposed')
  })

  it('reports each status change to a subscriber, in order', async () => {
    const host = hostWith({ one: { apply() {} } })
    const seen: string[] = []
    host.subscribe((status: PluginStatus) => { seen.push(`${status.name}:${status.state}`) })
    await host.boot()
    await host.disable('one')
    await host.enable('one')
    expect(seen).toEqual(['one:starting', 'one:active', 'one:stopping', 'one:disabled', 'one:starting', 'one:active'])
  })
})
