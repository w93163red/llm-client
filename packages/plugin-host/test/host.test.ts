import { afterEach, describe, expect, it } from 'vitest'
import { defineService, PluginHost } from '@mishu/plugin-host'
import type { BuiltinRegistry, PluginContext } from '@mishu/plugin-host'

interface Greeter {
  greet(name: string): string
}

const isGreeter = (value: unknown): value is Greeter => typeof value === 'object' && value !== null && 'greet' in value && typeof value.greet === 'function'

const GreeterService = defineService('greeter', isGreeter)

const hosts: PluginHost[] = []

function hostWith(builtins: BuiltinRegistry, options: { safeMode?: boolean; applyTimeoutMs?: number } = {}) {
  const host = new PluginHost({ builtins, ...options })
  hosts.push(host)
  return host
}

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()))
})

const panelTabs = (host: PluginHost) => host.slots.list('panel.tab').map((c) => `${c.plugin}/${c.id}:${c.payload.label}`)

describe('PluginHost boot order', () => {
  it('starts a provider before a consumer listed ahead of it', async () => {
    const log: string[] = []
    const host = hostWith({
      'chat-header': {
        inject: [GreeterService],
        apply(ctx) {
          log.push(`chat-header: ${ctx.use(GreeterService).greet('Ling')}`)
        },
      },
      greeter: {
        provides: [GreeterService],
        apply(ctx) {
          log.push('greeter')
          ctx.provide(GreeterService, { greet: (name) => `hello ${name}` })
        },
      },
    })

    await host.boot()

    expect(log).toEqual(['greeter', 'chat-header: hello Ling'])
    expect(host.statuses()).toEqual([
      { name: 'chat-header', state: 'active' },
      { name: 'greeter', state: 'active' },
    ])
  })

  it('starts a consumer after every plugin that declares what it injects', async () => {
    const log: string[] = []
    const alpha = defineService('alpha', isGreeter)
    const beta = defineService('beta', isGreeter)
    const host = hostWith({
      p0: {
        provides: [beta],
        inject: [alpha],
        apply(ctx) {
          log.push('p0')
          ctx.provide(beta, { greet: () => 'from p0' })
        },
      },
      p1: {
        provides: [beta],
        inject: [beta],
        apply(ctx) {
          log.push(`p1 uses ${ctx.use(beta).greet('')}`)
        },
      },
      p2: {
        provides: [alpha],
        apply(ctx) {
          log.push('p2')
          ctx.provide(alpha, { greet: () => 'from p2' })
        },
      },
    })

    await host.boot()

    expect(log).toEqual(['p2', 'p0', 'p1 uses from p0'])
    expect(host.statuses().map((status) => status.state)).toEqual(['active', 'active', 'active'])
  })

  it('breaks a dependency cycle at a plugin whose injected services are provided now, not merely declared by a failed plugin', async () => {
    const log: string[] = []
    const a = defineService('svcA', isGreeter)
    const b = defineService('svcB', isGreeter)
    const host = hostWith({
      broken: {
        provides: [a],
        apply() {
          throw new Error('boom')
        },
      },
      needy: {
        provides: [b],
        inject: [a],
        apply(ctx) {
          log.push(`needy uses ${ctx.use(a).greet('')}`)
        },
      },
      backup: {
        provides: [b],
        apply(ctx) {
          log.push('backup')
          ctx.provide(b, { greet: () => 'b' })
        },
      },
      late: {
        provides: [a],
        inject: [b],
        apply(ctx) {
          log.push('late')
          ctx.provide(a, { greet: () => 'a' })
        },
      },
    })

    await host.boot()

    expect(log).toEqual(['backup', 'late', 'needy uses a'])
    expect(host.statuses().map((status) => status.state)).toEqual(['failed', 'active', 'active', 'active'])
  })

  it('breaks a dependency cycle at the plugin whose injected services are already provided', async () => {
    const log: string[] = []
    const source = defineService('source', isGreeter)
    const feed = defineService('feed', isGreeter)
    const host = hostWith({
      late: {
        provides: [source],
        inject: [feed],
        apply(ctx) {
          log.push(`late uses ${ctx.use(feed).greet('')}`)
        },
      },
      consumer: {
        provides: [feed],
        inject: [source],
        apply(ctx) {
          log.push('consumer')
          ctx.provide(feed, { greet: () => 'feed' })
        },
      },
      origin: {
        provides: [source],
        apply(ctx) {
          log.push('origin')
          ctx.provide(source, { greet: () => 'origin' })
        },
      },
    })

    await host.boot()

    expect(log).toEqual(['origin', 'consumer', 'late uses feed'])
    expect(host.statuses().map((status) => status.state)).toEqual(['active', 'active', 'active'])
  })

  it('boots once however many times boot() is called', async () => {
    let applied = 0
    const host = hostWith({
      counter: {
        apply() {
          applied++
        },
      },
    })
    await Promise.all([host.boot(), host.boot()])
    await host.boot()
    expect(applied).toBe(1)
  })
})

describe('PluginHost service()', () => {
  it('returns the value a plugin provided, and undefined before boot or for an unprovided key', async () => {
    const host = hostWith({
      greeter: {
        provides: [GreeterService],
        apply(ctx) {
          ctx.provide(GreeterService, { greet: (name) => `hello ${name}` })
        },
      },
    })
    expect(host.service(GreeterService)).toBeUndefined()

    await host.boot()

    expect(host.service(GreeterService)?.greet('Ling')).toBe('hello Ling')
    expect(host.service(defineService('other', isGreeter))).toBeUndefined()
  })

  it('returns undefined again once the provider is disposed', async () => {
    const host = hostWith({
      greeter: {
        provides: [GreeterService],
        apply(ctx) {
          ctx.provide(GreeterService, { greet: () => 'hi' })
        },
      },
    })
    await host.boot()
    await host.dispose()
    expect(host.service(GreeterService)).toBeUndefined()
  })
})

describe('PluginHost slots', () => {
  it('lists contributions per slot by order, then plugin, then id', async () => {
    const host = hostWith({
      terminal: {
        apply(ctx) {
          ctx.contribute('panel.tab', { id: 'terminal', order: 30, payload: { label: 'Terminal' } })
        },
      },
      review: {
        apply(ctx) {
          ctx.contribute('panel.tab', { id: 'review', order: 10, payload: { label: 'Review' } })
          ctx.contribute('panel.tab', { id: 'files', order: 20, payload: { label: 'Files', widthRem: 28 } })
          ctx.contribute('rail.entry', { id: 'search', payload: { label: 'Search', icon: 'search', badge: { kind: 'dot' } } })
        },
      },
    })

    await host.boot()

    expect(panelTabs(host)).toEqual(['review/review:Review', 'review/files:Files', 'terminal/terminal:Terminal'])
    expect(host.slots.list('rail.entry')).toEqual([
      {
        slot: 'rail.entry',
        plugin: 'review',
        id: 'search',
        order: 0,
        payload: { label: 'Search', icon: 'search', badge: { kind: 'dot' } },
      },
    ])
    expect(host.slots.list('settings.section')).toEqual([])
  })

  it('removes a contribution through its disposer and all of them on dispose', async () => {
    let removeFiles: (() => Promise<void>) | undefined
    const host = hostWith({
      review: {
        apply(ctx) {
          ctx.contribute('panel.tab', { id: 'review', payload: { label: 'Review' } })
          removeFiles = ctx.contribute('panel.tab', { id: 'files', order: 1, payload: { label: 'Files' } })
        },
      },
    })
    await host.boot()
    expect(panelTabs(host)).toEqual(['review/review:Review', 'review/files:Files'])

    await removeFiles?.()
    expect(panelTabs(host)).toEqual(['review/review:Review'])

    await host.dispose()
    expect(panelTabs(host)).toEqual([])
  })

  it('rejects a payload that misses a required field', async () => {
    const host = hostWith({
      broken: {
        apply(ctx) {
          ctx.contribute('rail.entry', { id: 'x', payload: JSON.parse('{"label":"X"}') as { label: string; icon: string } })
        },
      },
    })
    await host.boot()
    expect(host.status('broken')).toMatchObject({ state: 'failed', error: { code: 'apply-failed' } })
    expect(host.slots.list('rail.entry')).toEqual([])
  })

  it('keeps a contribution and its rollback whole when a slot subscriber throws', async () => {
    const host = hostWith({
      review: {
        apply(ctx) {
          ctx.contribute('panel.tab', { id: 'review', payload: { label: 'Review' } })
        },
      },
      broken: {
        apply(ctx) {
          ctx.contribute('panel.tab', { id: 'broken', payload: { label: 'Broken' } })
          throw new Error('broken throws on purpose')
        },
      },
    })
    const seen: string[][] = []
    host.slots.subscribe(() => {
      seen.push(panelTabs(host))
    })
    host.slots.subscribe(() => {
      throw new Error('a subscriber throws')
    })

    await host.boot()

    expect([host.status('review')?.state, host.status('broken')]).toEqual([
      'active',
      { name: 'broken', state: 'failed', error: { code: 'apply-failed', message: 'broken throws on purpose' } },
    ])
    expect(panelTabs(host)).toEqual(['review/review:Review'])
    expect(seen).toEqual([['review/review:Review'], ['broken/broken:Broken', 'review/review:Review'], ['review/review:Review']])
    await host.dispose()
    expect([panelTabs(host), seen.at(-1)]).toEqual([[], []])
  })
})

describe('PluginHost trial rollback', () => {
  it('disposes a plugin whose apply throws and keeps the others running', async () => {
    const effects: string[] = []
    const host = hostWith({
      files: {
        apply(ctx) {
          ctx.contribute('panel.tab', { id: 'files', payload: { label: 'Files' } })
        },
      },
      flaky: {
        provides: [GreeterService],
        apply(ctx) {
          ctx.provide(GreeterService, { greet: () => 'half-started' })
          ctx.contribute('panel.tab', { id: 'flaky', payload: { label: 'Flaky' } })
          ctx.effect(() => () => effects.push('flaky cleanup'))
          throw new Error('database is locked')
        },
      },
      terminal: {
        apply(ctx) {
          ctx.contribute('panel.tab', { id: 'terminal', order: 5, payload: { label: 'Terminal' } })
        },
      },
    })

    await host.boot()

    expect(host.statuses()).toEqual([
      { name: 'files', state: 'active' },
      { name: 'flaky', state: 'failed', error: { code: 'apply-failed', message: 'database is locked' } },
      { name: 'terminal', state: 'active' },
    ])
    expect(panelTabs(host)).toEqual(['files/files:Files', 'terminal/terminal:Terminal'])
    expect(effects).toEqual(['flaky cleanup'])
    expect(host.service(GreeterService)).toBeUndefined()
  })

  it('names every declarer when a consumer fails because none of them provided its service', async () => {
    const host = hostWith({
      broken: {
        provides: [GreeterService],
        apply() {
          throw new Error('no locale data')
        },
      },
      idle: { provides: [GreeterService], apply() {} },
      header: { inject: [GreeterService], apply() {} },
    })
    await host.boot()
    expect(host.status('header')).toEqual({
      name: 'header',
      state: 'failed',
      error: { code: 'missing-service', message: 'needs service "greeter"; its providers broken failed: no locale data; idle declares it but never provided it' },
    })
  })

  it('fails a consumer whose provider failed, naming the provider', async () => {
    const host = hostWith({
      greeter: {
        provides: [GreeterService],
        apply() {
          throw new Error('no locale data')
        },
      },
      header: { inject: [GreeterService], apply() {} },
    })
    await host.boot()
    expect(host.status('header')).toEqual({
      name: 'header',
      state: 'failed',
      error: {
        code: 'missing-service',
        message: 'needs service "greeter"; its provider greeter failed: no locale data',
      },
    })
  })

  it('fails a consumer whose required service never appears', async () => {
    const host = hostWith({
      greeter: { provides: [GreeterService], apply() {} },
      header: { inject: [GreeterService], apply() {} },
      orphan: { inject: [defineService('clock', (value): value is number => typeof value === 'number')], apply() {} },
    })
    await host.boot()
    expect(host.statuses()).toEqual([
      { name: 'greeter', state: 'active' },
      {
        name: 'header',
        state: 'failed',
        error: { code: 'missing-service', message: 'needs service "greeter"; its provider greeter declares it but never provided it' },
      },
      {
        name: 'orphan',
        state: 'failed',
        error: { code: 'missing-service', message: 'needs service "clock", which no plugin provides' },
      },
    ])
  })

  it('fails a plugin whose apply hangs and drops its slot entries', async () => {
    const host = hostWith(
      {
        hung: {
          apply(ctx) {
            ctx.contribute('sessions.widget', { id: 'spinner', payload: {} })
            return new Promise<void>(() => {})
          },
        },
        files: {
          apply(ctx) {
            ctx.contribute('panel.tab', { id: 'files', payload: { label: 'Files' } })
          },
        },
      },
      { applyTimeoutMs: 20 },
    )
    await host.boot()
    expect(host.statuses()).toEqual([
      { name: 'hung', state: 'failed', error: { code: 'apply-timeout', message: 'apply did not finish within 20 ms' } },
      { name: 'files', state: 'active' },
    ])
    expect(host.slots.list('sessions.widget')).toEqual([])
    expect(panelTabs(host)).toEqual(['files/files:Files'])
  })

  it('tears down the effects, slot entries and service of a plugin whose apply hangs, without waiting for the apply', async () => {
    const effects: string[] = []
    const host = hostWith(
      {
        hung: {
          provides: [GreeterService],
          apply(ctx) {
            ctx.provide(GreeterService, { greet: () => 'half-started' })
            ctx.effect(() => {
              effects.push('hung setup')
              return () => effects.push('hung cleanup')
            })
            ctx.contribute('panel.tab', { id: 'hung', payload: { label: 'Hung' } })
            return new Promise<void>(() => {})
          },
        },
      },
      { applyTimeoutMs: 20 },
    )

    await host.boot()

    expect(host.status('hung')).toMatchObject({ state: 'failed', error: { code: 'apply-timeout' } })
    expect(effects).toEqual(['hung setup', 'hung cleanup'])
    expect(panelTabs(host)).toEqual([])
    expect(host.service(GreeterService)).toBeUndefined()
  })

  it('disposes within a deadline although a failed plugin injects a service of an active one and its apply never returned', async () => {
    const effects: string[] = []
    const host = hostWith(
      {
        greeter: {
          provides: [GreeterService],
          apply(ctx) {
            ctx.provide(GreeterService, { greet: () => 'hi' })
            ctx.effect(() => () => effects.push('greeter cleanup'))
          },
        },
        header: {
          inject: [GreeterService],
          apply: () => new Promise<void>(() => {}),
        },
      },
      { applyTimeoutMs: 20 },
    )
    await host.boot()
    expect(host.statuses()).toEqual([
      { name: 'greeter', state: 'active' },
      { name: 'header', state: 'failed', error: { code: 'apply-timeout', message: 'apply did not finish within 20 ms' } },
    ])

    const outcome = await Promise.race([host.dispose().then(() => 'disposed'), new Promise<string>((resolve) => setTimeout(resolve, 1000, 'hung'))])

    expect(outcome).toBe('disposed')
    expect(effects).toEqual(['greeter cleanup'])
    expect(host.service(GreeterService)).toBeUndefined()
  })

  it('refuses calls from a plugin context after its plugin failed', async () => {
    let captured: PluginContext | undefined
    const host = hostWith({
      leaky: {
        apply(ctx) {
          captured = ctx
          throw new Error('bad config')
        },
      },
    })
    await host.boot()
    expect(() => captured?.contribute('sessions.widget', { id: 'late', payload: {} })).toThrow(
      'plugin leaky is no longer running',
    )
    expect(host.slots.list('sessions.widget')).toEqual([])
  })

  it('fails a plugin that provides a service it did not declare', async () => {
    const host = hostWith({
      sneaky: {
        apply(ctx) {
          ctx.provide(GreeterService, { greet: () => '' })
        },
      },
    })
    await host.boot()
    expect(host.status('sneaky')).toEqual({
      name: 'sneaky',
      state: 'failed',
      error: { code: 'apply-failed', message: 'plugin sneaky provides "greeter" without declaring it' },
    })
  })
})

describe('service keys check the value they carry', () => {
  const Label = defineService('label', (value): value is string => typeof value === 'string' && value !== '')

  it('fails a plugin that provides a value its key rejects', async () => {
    const host = hostWith({
      labeller: {
        provides: [Label],
        apply(ctx) {
          ctx.provide(Label, '')
        },
      },
    })
    await host.boot()
    expect(host.status('labeller')).toEqual({
      name: 'labeller',
      state: 'failed',
      error: { code: 'apply-failed', message: 'plugin labeller provides "label" with a value its key rejects' },
    })
  })

  it('throws when a reader key rejects what another key provided under the same name', async () => {
    const Lenient = defineService('label', (value): value is object => typeof value === 'object')
    const host = hostWith({
      labeller: {
        provides: [Lenient],
        apply(ctx) {
          ctx.provide(Lenient, { text: 'not a string' })
        },
      },
    })
    await host.boot()
    expect(() => host.service(Label)).toThrow('service "label" does not have the shape its key expects')
  })
})

describe('PluginHost safe mode', () => {
  it('starts only essential built-ins and lists the skipped ones', async () => {
    const applied: string[] = []
    const builtins: BuiltinRegistry = {
      sessions: { essential: true, apply: () => void applied.push('sessions') },
      search: { apply: () => void applied.push('search') },
      chat: { essential: true, apply: () => void applied.push('chat') },
      terminal: { apply: () => void applied.push('terminal') },
    }
    const host = hostWith(builtins, { safeMode: true })

    expect(await host.boot()).toEqual({ safeMode: true, skipped: ['search', 'terminal'] })
    expect(applied).toEqual(['sessions', 'chat'])
    expect(host.status('search')).toEqual({ name: 'search', state: 'disabled', reason: 'safe-mode' })
  })

  it('starts every built-in outside safe mode', async () => {
    const applied: string[] = []
    const host = hostWith({
      sessions: { essential: true, apply: () => void applied.push('sessions') },
      search: { apply: () => void applied.push('search') },
    })
    expect(await host.boot()).toEqual({ safeMode: false, skipped: [] })
    expect(applied).toEqual(['sessions', 'search'])
  })
})

describe('PluginHost host API', () => {
  it('refuses a plugin that needs a newer host API and starts the rest', async () => {
    const applied: string[] = []
    const host = hostWith({
      future: { minHostApi: '1.1', apply: () => void applied.push('future') },
      current: { minHostApi: '1.0', apply: () => void applied.push('current') },
      next: { minHostApi: '2.0', apply: () => void applied.push('next') },
    })
    await host.boot()
    expect(applied).toEqual(['current'])
    expect(host.statuses()).toEqual([
      {
        name: 'future',
        state: 'failed',
        error: { code: 'host-too-old', message: 'needs host API 1.1; this host provides 1.0' },
      },
      { name: 'current', state: 'active' },
      {
        name: 'next',
        state: 'failed',
        error: { code: 'host-too-old', message: 'needs host API 2.0; this host provides 1.0' },
      },
    ])
  })

  it('rejects a built-in registered under an invalid name', () => {
    expect(() => new PluginHost({ builtins: { Files: { apply() {} } } })).toThrow('built-in plugin name "Files" is invalid')
  })
})
