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

const NPM_WORD = /\bnpm\b|\bnpx\b|npm-cli/

// Each pattern names files where the word is data about something else, never a command the repo or the product runs.
const NPM_AS_DATA: readonly { readonly files: RegExp; readonly why: string }[] = [
  { files: /^docs\/(?:decisions|release-log)\.md$/, why: 'the decision log and the release log record what happened' },
  { files: /\/fixtures\//, why: 'transcripts of real agent sessions' },
  { files: /^packages\/acp-fake-agent\/(?:src\/agent|test\/agent\.test)\.ts$/, why: 'the commands the fake agent pretends to run' },
  { files: /^apps\/web\/test\/work(?:-group)?\.test\.tsx?$/, why: 'tool calls of an agent in a transcript' },
  { files: /^packages\/pi-agent\/test\/tools\.test\.ts$/, why: 'a bash tool call of an agent' },
  { files: /^plugins\/skill-review\//, why: 'the commands a reviewed session ran, and the tools a skill may require' },
  { files: /^\.claude\/skills\/verify-mishu-web\/(?:scripts\/scenarios\/real-(?:shells|work-group)\.ts|features\/real-server\.md)$/, why: 'what the fake agent shows in a drive' },
  { files: /^(?:plugins\/acp-runtime\/test\/installer\.test\.ts|plugins\/acp-runtime\/src\/installer\.ts)$/, why: 'the folders an install by an earlier version left, and the folder where a user\'s own npm puts claude' },
  { files: /^docs\/install\.md$/, why: 'the folder where a user\'s own npm puts claude' },
  { files: /^test\/(?:verify-isolation|verify-loopback)\.test\.ts$/, why: 'a skill helper written with npm is still recognised as a server start' },
  { files: /^test\/package-manager\.test\.ts$/, why: 'this guard' },
]

describe('no npm is left to replace', () => {
  const found = trackedFiles()
    .filter((file) => !NPM_AS_DATA.some((entry) => entry.files.test(file)) && file !== 'bun.lock')
    .flatMap((file) => {
      const text = readFileSync(join(root, file))
      if (text.includes(0)) return []
      return text.toString('utf8').split('\n').flatMap((line, index) => (NPM_WORD.test(line) ? [`${file}:${String(index + 1)}: ${line.trim().slice(0, 120)}`] : []))
    })

  it('finds no npm, npx or npm-cli in any tracked file that is not data about something else', () => {
    expect(found).toEqual([])
  })

  it('knows each exemption it grants: every entry still matches a tracked file that holds the word', () => {
    for (const entry of NPM_AS_DATA) {
      const files = trackedFiles().filter((file) => entry.files.test(file))
      expect(files.length, entry.why).toBeGreaterThan(0)
    }
  })

  it('has dropped the names of the npm based installer from the shell, the server and the packager', () => {
    const named = trackedFiles()
      .filter((file) => !/^docs\/(?:decisions|release-log)\.md$/.test(file) && file !== 'test/package-manager.test.ts')
      .filter((file) => /MISHU_NPM_CLI|npmCli|NPMCLI/.test(readFileSync(join(root, file), 'utf8')))
    expect(named).toEqual([])
  })

  it('installs the native modules of the package with bun, from a stage that has a package.json', () => {
    const packager = readFileSync(join(root, 'scripts/package/package.ts'), 'utf8')
    expect(packager).toContain("run(['bun', 'add', '--cwd', stage,")
    expect(packager).toContain("await writeFile(join(stage, 'package.json'), '{\"private\":true}')")
    expect(packager).toContain("if (os === 'linux') await dropNonGlibc(")
  })
})
