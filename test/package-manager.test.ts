import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')

function trackedFiles(): string[] {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
}

const manifests = trackedFiles().filter((file) => file.endsWith('package.json') && !file.includes('fixtures/'))

function scriptsOf(file: string): [string, string][] {
  const manifest = JSON.parse(readFileSync(join(root, file), 'utf8')) as { scripts?: Record<string, string> }
  return Object.entries(manifest.scripts ?? {}).map(([name, command]) => [`${file} ${name}`, command])
}

const REPO_NPM_COMMAND = /\bnpm (?:run|ci|test|install|-w)\b|\bnpx (?:vitest|-y vitest)\b/
const FAKE_AGENT_COMMAND = 'npm run watch'

describe('bun is the package manager', () => {
  it('pins bun in the root manifest and keeps only the bun lockfile', () => {
    const rootManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { packageManager?: string }
    expect(rootManifest.packageManager).toBe('bun@1.4.2')
    expect(existsSync(join(root, 'bun.lock'))).toBe(true)
    expect(existsSync(join(root, 'package-lock.json'))).toBe(false)
  })

  it('finds the manifests it guards', () => {
    expect(manifests).toContain('package.json')
    expect(manifests).toContain('apps/web/package.json')
  })

  it.each(manifests.flatMap(scriptsOf))('runs %s without npm', (_where, command) => {
    expect(command).not.toMatch(/\bnpm\b|\bnpx\b/)
  })

  it.each(manifests.flatMap(scriptsOf))('keeps %s on node, not the bun runtime', (_where, command) => {
    expect(command).not.toMatch(/--bun\b/)
  })

  it('recognises an npm repo command and ignores the product npm install of an agent adapter', () => {
    expect(REPO_NPM_COMMAND.test('npm run dev:server')).toBe(true)
    expect(REPO_NPM_COMMAND.test('npx vitest run x')).toBe(true)
    expect(REPO_NPM_COMMAND.test("spawn('npm', ['install', '--prefix', stage])")).toBe(false)
  })

  it('has no npm command for repo tooling in a tracked script or skill helper', () => {
    const files = trackedFiles().filter((file) => /^(?:\.claude\/skills|scripts|apps\/shell\/scripts)\/.*\.(?:sh|ts)$/.test(file) && file !== 'test/package-manager.test.ts')
    const found = files.flatMap((file) =>
      readFileSync(join(root, file), 'utf8')
        .split('\n')
        .flatMap((line, index) => (REPO_NPM_COMMAND.test(line) && !line.includes(FAKE_AGENT_COMMAND) ? [`${file}:${String(index + 1)}: ${line.trim()}`] : [])),
    )
    expect(found).toEqual([])
  })
})
