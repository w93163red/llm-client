import { execFile } from 'node:child_process'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import type { Grants } from '@mishu/protocol'
import { inspectPlugins } from '../src/inspect.ts'
import type { InspectOptions, InspectReport } from '../src/inspect.ts'

const run = promisify(execFile)
const fixtures = join(import.meta.dirname, 'fixtures')
const plugin = (name: string) => join(fixtures, 'plugins', name)
const legacy = (name: string) => join(fixtures, name)

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts')

function brief(report: InspectReport): string[] {
  return report.plugins.map((p) =>
    [basename(p.dir), p.state, p.error?.code, p.error?.path, p.reason].filter((part) => part !== undefined && part !== '').join(' '),
  )
}

const inspect = (dirs: string[], options: Omit<InspectOptions, 'dirs'> = {}) => inspectPlugins({ dirs, ...options })

describe('inspectPlugins manifest outcomes', () => {
  const caps: Grants = { writes: [{ system: 'skills', name: 'library', gate: 'card' }], human: true }

  it('names the outcome and path for every folder shape', async () => {
    const report = await inspect([
      legacy('ok'),
      legacy('bad-export'),
      legacy('malformed-json'),
      legacy('no-key'),
      legacy('no-package-json'),
      plugin('grants-too-wide'),
      plugin('no-entry-export'),
      plugin('client-only'),
    ])
    expect(brief(report)).toEqual([
      'ok rejected invalid-manifest mishu.grants.writes.0',
      'bad-export rejected invalid-manifest exports["."]',
      'malformed-json rejected invalid-manifest',
      'no-key rejected not-bundle',
      'no-package-json rejected not-bundle',
      'grants-too-wide rejected invalid-manifest mishu.grants.writes.0',
      'no-entry-export rejected entry-invalid',
      'client-only no-host-entry',
    ])
    expect(report.startOrder).toEqual([])
  })

  it('accepts a grant the caps cover and then reports the missing entry file', async () => {
    const report = await inspect([plugin('grants-too-wide'), legacy('ok')], { caps })
    expect(brief(report)).toEqual(['grants-too-wide active', 'ok rejected entry-unloadable'])
  })

  it('reports a folder given twice once', async () => {
    const report = await inspect([plugin('greeter'), plugin('greeter')])
    expect(brief(report)).toEqual(['greeter active'])
  })

  it('rejects the second folder that carries an already used name', async () => {
    const report = await inspect([plugin('greeter'), plugin('greeter-copy')])
    expect(brief(report)).toEqual(['greeter active', 'greeter-copy rejected duplicate-name'])
  })
})

describe('inspectPlugins boot', () => {
  it('starts a provider before its consumer and fails a consumer of a missing service', async () => {
    const report = await inspect([plugin('consumer'), plugin('orphan'), plugin('greeter')])
    expect(report.startOrder).toEqual(['greeter', 'consumer'])
    expect(report.plugins.map((p) => [p.name, p.state, p.error?.code, p.error?.message])).toEqual([
      ['consumer', 'active', undefined, undefined],
      ['orphan', 'failed', 'missing-service', 'needs service "ghost", which no plugin provides'],
      ['greeter', 'active', undefined, undefined],
    ])
    expect(report.slots['panel.tab']?.map((c) => `${c.plugin}/${c.id}:${(c.payload as { label: string }).label}`)).toEqual([
      'consumer/greeting:hello Mishu',
      'greeter/greeter:Greeter',
    ])
  })

  it('orders slot entries by order, then plugin, then id', async () => {
    const report = await inspect([plugin('greeter'), plugin('rail-search')])
    expect(report.slots).toEqual({
      'panel.tab': [
        { plugin: 'rail-search', id: 'files', order: 5, payload: { label: 'Files', widthRem: 28 } },
        { plugin: 'greeter', id: 'greeter', order: 20, payload: { label: 'Greeter' } },
      ],
      'rail.entry': [
        {
          plugin: 'rail-search',
          id: 'search',
          order: 0,
          payload: { label: 'Search', icon: 'search', badge: { kind: 'count', value: 3 } },
        },
      ],
    })
  })

  it('rolls back a throwing, a hanging and a bad-payload plugin and keeps the rest', async () => {
    const report = await inspect([plugin('half-done'), plugin('hangs'), plugin('bad-payload'), plugin('rail-search')], {
      applyTimeoutMs: 200,
    })
    expect(brief(report)).toEqual([
      'half-done failed apply-failed',
      'hangs failed apply-timeout',
      'bad-payload failed apply-failed',
      'rail-search active',
    ])
    expect(report.plugins[0]?.error?.message).toBe('boom after contributing')
    expect(report.plugins[2]?.error?.message).toContain('invalid panel.tab payload for "nameless"')
    expect(Object.entries(report.slots).map(([slot, entries]) => [slot, entries.map((c) => `${c.plugin}/${c.id}`)])).toEqual([
      ['panel.tab', ['rail-search/files']],
      ['rail.entry', ['rail-search/search']],
    ])
  })

  it('applies the host API gate from the manifest', async () => {
    const report = await inspect([plugin('future-api'), plugin('legacy-api'), plugin('current-api')])
    expect(report.plugins.map((p) => [p.name, p.state, p.error?.code, p.error?.message])).toEqual([
      ['future-api', 'failed', 'host-too-old', 'needs host API 9.0; this host provides 1.0'],
      ['legacy-api', 'failed', 'host-api-unsupported', 'built for host API 0.5; this host provides 1.0'],
      ['current-api', 'active', undefined, undefined],
    ])
    expect(report.startOrder).toEqual(['current-api'])
  })

  it('boots only essential plugins in safe mode', async () => {
    const report = await inspect([plugin('core-shell'), plugin('rail-search'), plugin('greeter')], { safeMode: true })
    expect(report.safeMode).toBe(true)
    expect(brief(report)).toEqual(['core-shell active', 'rail-search disabled safe-mode', 'greeter disabled safe-mode'])
    expect(report.startOrder).toEqual(['core-shell'])
    expect(Object.keys(report.slots)).toEqual(['shell.overlay'])
  })
})

describe('inspect command line', () => {
  it('prints the JSON report and resolves relative paths against INIT_CWD', async () => {
    const { stdout } = await run('node', [CLI, '--safe-mode', 'core-shell', 'greeter'], {
      env: { ...process.env, INIT_CWD: join(fixtures, 'plugins') },
    })
    const report = JSON.parse(stdout) as InspectReport
    expect(report.safeMode).toBe(true)
    expect(brief(report)).toEqual(['core-shell active', 'greeter disabled safe-mode'])
  })

  it('exits 2 with usage when no folder is given', async () => {
    const failure = await run('node', [CLI]).catch((error: unknown) => error as { code: number; stderr: string })
    expect(failure).toMatchObject({ code: 2 })
    expect(failure.stderr).toContain('usage: inspect')
  })

  it('exits 2 for a timeout that is not a positive integer', async () => {
    const failure = await run('node', [CLI, '--apply-timeout-ms', '0', plugin('greeter')]).catch(
      (error: unknown) => error as { code: number; stderr: string },
    )
    expect(failure).toMatchObject({ code: 2 })
    expect(failure.stderr).toContain('--apply-timeout-ms must be a positive integer')
  })
})
