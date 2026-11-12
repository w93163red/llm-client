import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const lib = join(import.meta.dirname, '..', '.claude', 'skills', 'verify-mishu-shell', 'scripts', 'lib.sh')

const BUILT_AT = 1_700_000_000
const AFTER_BUILD = BUILT_AT + 60
const BEFORE_BUILD = BUILT_AT - 60

function appIsStale(root: string): boolean {
  const result = spawnSync('bash', ['-c', `. "${lib}"\napp_stale "$1"`, 'bash', root], { encoding: 'utf8' })
  return result.status === 0
}

describe('verify-mishu-shell lib.sh app_stale', () => {
  let root: string

  function put(relative: string, mtime: number) {
    const path = join(root, relative)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, 'x')
    utimesSync(path, mtime, mtime)
    return path
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'mishu-stale-'))
    const bin = put('apps/shell/build/Mishu.app/Contents/MacOS/Mishu', BUILT_AT)
    chmodSync(bin, 0o755)
    utimesSync(bin, BUILT_AT, BUILT_AT)
    put('apps/shell/main.go', BEFORE_BUILD)
    put('apps/server/src/main.ts', BEFORE_BUILD)
    put('apps/web/src/main.tsx', BEFORE_BUILD)
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('is stale when the app was never built', () => {
    rmSync(join(root, 'apps/shell/build'), { recursive: true })

    expect(appIsStale(root)).toBe(true)
  })

  it('is fresh when every source is older than the binary', () => {
    expect(appIsStale(root)).toBe(false)
  })

  it.each(['apps/shell/main.go', 'apps/shell/scripts/build-app.sh', 'apps/server/src/main.ts', 'apps/web/src/main.tsx', 'apps/web/src/deep/new.tsx'])(
    'is stale when %s is newer than the binary',
    (path) => {
      put(path, AFTER_BUILD)

      expect(appIsStale(root)).toBe(true)
    },
  )

  it('ignores a newer file inside the build output itself', () => {
    put('apps/shell/build/Mishu.app/Contents/Resources/shell.json', AFTER_BUILD)

    expect(appIsStale(root)).toBe(false)
  })
})
