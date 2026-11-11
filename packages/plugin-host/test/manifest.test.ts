import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parsePluginManifest, readPluginManifest } from '@mishu/plugin-host'
import type { Grants } from '@mishu/protocol'

const fixture = (name: string) => fileURLToPath(new URL(`fixtures/${name}`, import.meta.url))

const caps: Grants = {
  tabs: [{ origin: 'https://ci.example.com', methods: ['getStatus', 'listJobs'] }],
  kube: { contexts: ['staging'], write: false },
  writes: [{ system: 'skills', name: 'library', gate: 'human' }],
  human: true,
}

const valid = {
  name: 'notes',
  version: '1.0.0',
  exports: { '.': './dist/host.js', './client': './dist/client.js' },
  mishu: { manifestVersion: 1, bundle: { patch: './mishu.patch.yml' } },
}

function failingPath(packageJson: unknown, grantCaps: Grants = caps): string | null {
  const result = parsePluginManifest(packageJson, grantCaps)
  return result.kind === 'invalid-manifest' ? result.path : null
}

describe('readPluginManifest', () => {
  it('returns the parsed manifest for a valid bundle folder', async () => {
    expect(await readPluginManifest(fixture('ok'), caps)).toMatchObject({
      kind: 'ok',
      manifest: {
        name: 'skill-review',
        version: '0.3.0-beta.1',
        exports: { '.': './dist/host.js', './client': './dist/client.js', './icon': './icon.svg' },
        mishu: {
          minHostApi: '1.0',
          grants: { writes: [{ system: 'skills', name: 'library', gate: 'human' }], human: true },
        },
      },
    })
  })

  it('reports not-bundle when package.json has no mishu key', async () => {
    expect(await readPluginManifest(fixture('no-key'), caps)).toEqual({ kind: 'not-bundle' })
  })

  it('reports not-bundle when the folder has no package.json', async () => {
    expect(await readPluginManifest(fixture('no-package-json'), caps)).toEqual({ kind: 'not-bundle' })
  })

  it('names the export path that escapes the bundle', async () => {
    expect(await readPluginManifest(fixture('bad-export'), caps)).toEqual({
      kind: 'invalid-manifest',
      path: 'exports["."]',
      message: 'must start with "./" and have no empty, "." or ".." segment',
    })
  })

  it('reports invalid-manifest at the root for malformed JSON', async () => {
    expect(await readPluginManifest(fixture('malformed-json'), caps)).toEqual({
      kind: 'invalid-manifest',
      path: '',
      message: 'package.json is not valid JSON',
    })
  })
})

describe('parsePluginManifest field rules', () => {
  it('accepts the minimal bundle', () => {
    expect(parsePluginManifest(valid, caps).kind).toBe('ok')
  })

  it.each([
    ['a', 'name'],
    ['Notes', 'name'],
    ['1notes', 'name'],
    ['notes_v2', 'name'],
    ['@mishu/notes', 'name'],
    ['n'.repeat(41), 'name'],
  ])('rejects name %j', (name, path) => {
    expect(failingPath({ ...valid, name })).toBe(path)
  })

  it.each([['ab'], ['n'.repeat(40)], ['x-2-y']])('accepts name %j', (name) => {
    expect(failingPath({ ...valid, name })).toBeNull()
  })

  it('requires manifestVersion to be literally 1', () => {
    expect(failingPath({ ...valid, mishu: { ...valid.mishu, manifestVersion: 2 } })).toBe('mishu.manifestVersion')
    expect(failingPath({ ...valid, mishu: { ...valid.mishu, manifestVersion: '1' } })).toBe('mishu.manifestVersion')
  })

  it.each([['dist/host.js'], ['./'], ['./dist//host.js'], ['./dist/./host.js'], ['./../host.js'], ['/abs/host.js']])(
    'rejects export path %j',
    (path) => {
      expect(failingPath({ ...valid, exports: { '.': path } })).toBe('exports["."]')
    },
  )

  it('requires dependencies to be empty', () => {
    expect(failingPath({ ...valid, dependencies: { 'left-pad': '1.3.0' } })).toBe('dependencies')
    expect(failingPath({ ...valid, dependencies: {} })).toBeNull()
  })

  it.each([['1'], ['1.0.0'], ['v1.0'], ['1.x']])('rejects minHostApi %j', (minHostApi) => {
    expect(failingPath({ ...valid, mishu: { ...valid.mishu, minHostApi } })).toBe('mishu.minHostApi')
  })

  it('requires the client export when the bundle declares a web client', () => {
    const manifest = { ...valid, exports: { '.': './dist/host.js' }, mishu: { ...valid.mishu, client: { platform: 'web' } } }
    expect(failingPath(manifest)).toBe('mishu.client')
  })

  it('names the first field that fails when several do', () => {
    expect(failingPath({ ...valid, name: 'X', version: 'one', mishu: { ...valid.mishu, manifestVersion: 3 } })).toBe('name')
  })
})

describe('parsePluginManifest grant caps', () => {
  const withGrants = (grants: Grants) => ({ ...valid, mishu: { ...valid.mishu, grants } })

  it('accepts grants inside the caps', () => {
    expect(
      failingPath(
        withGrants({
          tabs: [{ origin: 'https://ci.example.com', methods: ['listJobs'] }],
          kube: { contexts: ['staging'], write: false },
          writes: [{ system: 'skills', name: 'library', gate: 'human' }],
          human: true,
        }),
      ),
    ).toBeNull()
  })

  it.each<[Grants, string]>([
    [{ tabs: [{ origin: 'https://evil.example.com', methods: [] }] }, 'mishu.grants.tabs.0.origin'],
    [{ tabs: [{ origin: 'https://ci.example.com', methods: ['listJobs', 'cancelJob'] }] }, 'mishu.grants.tabs.0.methods.1'],
    [{ kube: { contexts: ['prod'], write: false } }, 'mishu.grants.kube.contexts.0'],
    [{ kube: { contexts: ['staging'], write: true } }, 'mishu.grants.kube.write'],
    [{ writes: [{ system: 'skills', name: 'other', gate: 'human' }] }, 'mishu.grants.writes.0'],
    [{ writes: [{ system: 'skills', name: 'library', gate: 'card' }] }, 'mishu.grants.writes.0.gate'],
  ])('rejects %j at %s', (grants, path) => {
    expect(failingPath(withGrants(grants))).toBe(path)
  })

  it('allows a write that any cap for its system and name allows, as it does for tab methods', () => {
    const duplicateCaps: Grants = {
      tabs: [
        { origin: 'https://ci.example.com', methods: ['listJobs'] },
        { origin: 'https://ci.example.com', methods: ['cancelJob'] },
      ],
      writes: [
        { system: 'skills', name: 'library', gate: 'human' },
        { system: 'skills', name: 'library', gate: 'card' },
      ],
    }
    expect(failingPath(withGrants({ writes: [{ system: 'skills', name: 'library', gate: 'card' }] }), duplicateCaps)).toBeNull()
    expect(failingPath(withGrants({ tabs: [{ origin: 'https://ci.example.com', methods: ['listJobs', 'cancelJob'] }] }), duplicateCaps)).toBeNull()
    expect(failingPath(withGrants({ writes: [{ system: 'skills', name: 'library', gate: 'card' }] }), { writes: [{ system: 'skills', name: 'library', gate: 'human' }] })).toBe('mishu.grants.writes.0.gate')
  })

  it('treats empty caps as allowing no grants', () => {
    expect(failingPath(withGrants({ human: true }), {})).toBe('mishu.grants.human')
    expect(failingPath(withGrants({ human: false }), {})).toBeNull()
  })
})
