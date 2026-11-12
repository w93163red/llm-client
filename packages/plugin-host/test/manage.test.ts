import { afterEach, describe, expect, it } from 'vitest'
import { defineService, PluginHost } from '@mishu/plugin-host'
import type { BuiltinRegistry, PluginHostOptions, PluginStatus } from '@mishu/plugin-host'
import { counted, isBox, rejection } from './helpers.ts'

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

describe('disable and enable', () => {
  it('disable takes a plugin out of the slots and services, and enable brings it back', async () => {
    const tail = counted({ apply(ctx) { ctx.contribute('panel.tab', { id: 'tail', payload: { label: 'Tail' } }) } })
    const host = hostWith({ ...chain(), tail: tail.plugin })
    await host.boot()
    expect(await host.disable('tail')).toEqual({ name: 'tail', state: 'disabled', reason: 'user' })
    expect(host.slots.list('panel.tab').map((tab) => tab.id)).toEqual(['leaf'])
    expect(await host.enable('tail')).toEqual({ name: 'tail', state: 'active' })
    expect(host.slots.list('panel.tab').map((tab) => tab.id)).toEqual(['leaf', 'tail'])
    expect(tail.live()).toBe(1)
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
    expect(host.list().find((info) => info.name === 'base')?.dependents).toEqual(['leaf', 'mid'])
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
    const dependents = (name: string) => host.list().find((info) => info.name === name)?.dependents
    expect(dependents('idle')).toEqual([])
    expect(dependents('real')).toEqual(['user'])
    expect(await host.disable('idle')).toEqual({ name: 'idle', state: 'disabled', reason: 'user' })
  })
})

describe('retry', () => {
  it('starts a failed plugin on a new fiber and picks up a fixed definition', async () => {
    const host = hostWith({ flaky: { apply() { throw new Error('first try fails') } } })
    await host.boot()
    expect(host.status('flaky')).toEqual({ name: 'flaky', state: 'failed', error: { code: 'apply-failed', message: 'first try fails' } })
    const fix = counted({ apply(ctx) { ctx.contribute('panel.tab', { id: 'ok', payload: { label: 'Ok' } }) } })
    const fixed = await host.retry('flaky', { plugin: fix.plugin })
    expect(fixed).toEqual({ name: 'flaky', state: 'active' })
    expect(host.slots.list('panel.tab').map((tab) => tab.id)).toEqual(['ok'])
    expect(fix.live()).toBe(1)
  })

  it('a late provide from the hung first attempt is refused after the retry', async () => {
    let release: () => void = () => {}
    const hung = new Promise<void>((resolve) => { release = resolve })
    let attempts = 0
    let late = 'not run'
    const slow = counted({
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
    })
    const host = hostWith({ slow: slow.plugin })
    await host.boot()
    expect(host.status('slow')).toEqual({ name: 'slow', state: 'failed', error: { code: 'apply-timeout', message: 'apply did not finish within 40 ms' } })
    expect(slow.live()).toBe(0)
    expect(await host.retry('slow', { confirmHung: true })).toEqual({ name: 'slow', state: 'active' })
    release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(late).toBe('plugin slow is no longer running')
    expect(host.service(Alpha)?.n).toBe(2)
    expect(slow.live()).toBe(1)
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

describe('a retry while the earlier start still hangs', () => {
  const hangingOnce = () => {
    let starts = 0
    let release: () => void = () => {}
    const hung = new Promise<void>((resolve) => { release = resolve })
    return {
      starts: () => starts,
      release: () => { release() },
      plugin: {
        async apply() {
          starts += 1
          if (starts === 1) await hung
        },
      },
    }
  }
  const hungHost = (hangs: ReturnType<typeof hangingOnce>) => hostWith({ stuck: hangs.plugin })

  it('reports the unfinished start and refuses a retry that is not confirmed', async () => {
    const hangs = hangingOnce()
    const host = hungHost(hangs)
    await host.boot()
    expect(host.list()[0]?.hungAttempts).toBe(1)
    const refused = await rejection(host.retry('stuck'))
    expect(refused.code).toBe('hung-attempt')
    expect(refused.message).toBe('an earlier start of stuck never finished and may still hold ports or files; starting it again runs a second copy next to it')
    expect(hangs.starts()).toBe(1)
    expect(host.status('stuck')?.state).toBe('failed')
  })

  it('starts a second copy once confirmed, and stops counting the first when it ends', async () => {
    const hangs = hangingOnce()
    const host = hungHost(hangs)
    await host.boot()
    expect(await host.retry('stuck', { confirmHung: true })).toEqual({ name: 'stuck', state: 'active' })
    expect(hangs.starts()).toBe(2)
    expect(host.list()[0]?.hungAttempts).toBe(1)
    hangs.release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(host.list()[0]?.hungAttempts).toBe(0)
  })

  it('asks again on enable after a disable, and a settled start needs no confirmation', async () => {
    const hangs = hangingOnce()
    const host = hungHost(hangs)
    await host.boot()
    await host.disable('stuck')
    expect((await rejection(host.enable('stuck'))).code).toBe('hung-attempt')
    hangs.release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(await host.enable('stuck')).toEqual({ name: 'stuck', state: 'active' })
  })

  it('does not restart a dependent whose own earlier start still hangs when its provider comes back', async () => {
    let starts = 0
    const host = hostWith({
      base: { provides: [Alpha], apply(ctx) { ctx.provide(Alpha, { n: 1 }) } },
      user: { inject: [Alpha], async apply() { starts += 1; if (starts === 1) await new Promise<void>(() => {}) } },
    })
    await host.boot()
    await host.disable('base')
    expect((await host.retry('user', { confirmHung: true })).state).toBe('failed')
    expect(host.status('user')).toMatchObject({ error: { code: 'missing-service' } })
    await host.enable('base', { cascade: true })
    expect(starts).toBe(1)
    expect(host.status('user')).toMatchObject({ state: 'failed', error: { code: 'missing-service' } })
  })
})

describe('safe mode at run time', () => {
  it('stops every non-core plugin, latest first, without failing any of them, and refuses enable', async () => {
    const log: string[] = []
    const host = hostWith({ core: { essential: true, apply() {} }, ...chain(log) })
    await host.boot()
    log.length = 0
    await host.enterSafeMode()
    expect(host.safeMode).toBe(true)
    expect(log).toEqual(['leaf down', 'mid down', 'base down'])
    expect(states(host)).toEqual({ core: 'active', base: 'disabled', mid: 'disabled', leaf: 'disabled' })
    expect(host.status('mid')).toEqual({ name: 'mid', state: 'disabled', reason: 'safe-mode' })
    expect((await rejection(host.enable('base'))).code).toBe('safe-mode')
    expect(host.slots.list('panel.tab')).toEqual([])
  })

  it('leaving starts what safe mode stopped, in dependency order, and leaves what the user turned off', async () => {
    const log: string[] = []
    const host = hostWith({ ...chain(log), off: { apply() {} } })
    await host.boot()
    await host.disable('off')
    await host.enterSafeMode()
    log.length = 0
    await host.leaveSafeMode()
    expect(host.safeMode).toBe(false)
    expect(log).toEqual(['base up', 'mid up', 'leaf up'])
    expect(states(host)).toEqual({ base: 'active', mid: 'active', leaf: 'active', off: 'disabled' })
    expect(host.status('off')).toEqual({ name: 'off', state: 'disabled', reason: 'user' })
  })

  it('a plugin that had failed is disabled by safe mode and tried again when it ends', async () => {
    let fails = true
    const host = hostWith({ flaky: { apply() { if (fails) throw new Error('boom') } } })
    await host.boot()
    await host.enterSafeMode()
    expect(host.status('flaky')).toEqual({ name: 'flaky', state: 'disabled', reason: 'safe-mode' })
    fails = false
    await host.leaveSafeMode()
    expect(host.status('flaky')).toEqual({ name: 'flaky', state: 'active' })
  })

  it('leaving does not start a plugin whose earlier start still hangs, and Retry then asks', async () => {
    let starts = 0
    const host = hostWith({ stuck: { async apply() { starts += 1; if (starts === 1) await new Promise<void>(() => {}) } } })
    await host.boot()
    await host.enterSafeMode()
    await host.leaveSafeMode()
    expect(starts).toBe(1)
    expect(host.status('stuck')).toMatchObject({ state: 'failed', error: { code: 'apply-timeout' } })
    expect((await rejection(host.retry('stuck'))).code).toBe('hung-attempt')
  })

  it('a host that booted in safe mode can leave it, and a user-disabled plugin keeps its own reason', async () => {
    const host = hostWith({ one: { apply() {} }, two: { apply() {} } }, { safeMode: true, disabled: ['two'] })
    await host.boot()
    expect(host.status('one')).toEqual({ name: 'one', state: 'disabled', reason: 'safe-mode' })
    expect(host.status('two')).toEqual({ name: 'two', state: 'disabled', reason: 'user' })
    await host.leaveSafeMode()
    expect(states(host)).toEqual({ one: 'active', two: 'disabled' })
  })
})
