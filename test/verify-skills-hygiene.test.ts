import { execFile, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const SHELLCHECK_TIMEOUT_MS = 60_000
const SCRIPTS_PER_PROCESS = 5

const run = promisify(execFile)

const root = join(import.meta.dirname, '..')
const skillsDir = join(root, '.claude', 'skills')

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? filesUnder(path) : [path]
  })
}

const forbidden: { name: string; pattern: RegExp; examples: string[] }[] = [
  { name: 'absolute home path', pattern: /\/Users\//, examples: ['/Users/ling/x'] },
  {
    name: 'port set to a literal',
    pattern: /--(?:remote-debugging-)?port[= ]+[0-9]{2,5}\b|\b[A-Z_]*PORT=\$?\{?[0-9]{2,5}\b|port[A-Za-z_]*:-[0-9]{2,5}\b|(?<![\w-])port\s*[=:]\s*[0-9]{4,5}\b/i,
    examples: ['chrome --remote-debugging-port=9222', 'export MISHU_WEB_PORT=5199', 'port=${MISHU_PORT:-4317}', 'const port = 4399'],
  },
  {
    name: 'literal port in a listen call or an address',
    pattern: /\blisten\(\s*[0-9]{2,5}\b|(?:127\.0\.0\.1|localhost|0\.0\.0\.0):[0-9]{4,5}\b/,
    examples: ['server.listen(4399)', 'curl http://127.0.0.1:5173/'],
  },
  {
    name: "the user's paper-auto-research checkout or live skill-sources folder",
    pattern: /code['"/, ]+paper-auto-research|\.mishu\/skill-sources/,
    examples: ['cd ~/code/paper-auto-research', "join(homedir(), 'code', 'paper-auto-research')", '$HOME/.mishu/skill-sources/paper-auto-research'],
  },
  {
    name: 'a second default for MISHU_PAPER_UPSTREAM outside scripts/verify/paper-upstream.ts',
    pattern: /MISHU_PAPER_UPSTREAM:-|env\['MISHU_PAPER_UPSTREAM'\]/,
    examples: ['${MISHU_PAPER_UPSTREAM:-$HOME/x}', "process.env['MISHU_PAPER_UPSTREAM'] ?? x"],
  },
  { name: 'shellcheck directive', pattern: /#\s*shellcheck\s+disable/, examples: ['# shellcheck disable=SC1090'] },
]

function chunk<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))
}

function isShellcheckFindings(error: unknown): error is Error & { code: 1; stdout: string } {
  return error instanceof Error && 'code' in error && error.code === 1 && 'stdout' in error && typeof error.stdout === 'string'
}

function violations(text: string): string[] {
  return forbidden.filter(({ pattern }) => pattern.test(text)).map(({ name }) => name)
}

describe('verify-mishu-* skills', () => {
  const skills = readdirSync(skillsDir).filter((name) => name.startsWith('verify-mishu-'))

  it('finds the skills it guards', () => {
    expect(skills).toEqual(expect.arrayContaining(['verify-mishu-web', 'verify-mishu-server']))
  })

  for (const { name, examples } of forbidden) {
    it.each(examples)(`flags ${name}: %s`, (example) => {
      expect(violations(example)).toEqual([name])
    })
  }

  it('lets a free-port script through', () => {
    expect(violations('listen(0, "127.0.0.1") // MISHU_PORT=$PORT')).toEqual([])
  })

  for (const skill of skills) {
    it(`${skill} has no home path, no fixed port and no shellcheck directive`, () => {
      const found = filesUnder(join(skillsDir, skill)).flatMap((file) => {
        const text = readFileSync(file, 'utf8')
        return text.split('\n').flatMap((line, index) => violations(line).map((name) => `${file}:${String(index + 1)} ${name}`))
      })
      expect(found).toEqual([])
    })
  }

  const shellcheck = spawnSync('shellcheck', ['--version'])
  it.skipIf(shellcheck.error !== undefined)('every skill and root verify script is clean under shellcheck at warning level', async () => {
    const scripts = [...filesUnder(skillsDir), ...filesUnder(join(root, 'scripts', 'verify')), ...filesUnder(join(root, 'apps', 'shell', 'scripts'))].filter((file) => file.endsWith('.sh'))
    const batches = chunk(scripts, SCRIPTS_PER_PROCESS)
    const outputs = await Promise.all(
      batches.map((batch) =>
        run('shellcheck', ['--severity=warning', ...batch], { cwd: root, encoding: 'utf8' }).then(
          ({ stdout }) => stdout,
          (error: unknown) => {
            if (isShellcheckFindings(error)) return error.stdout
            throw error
          },
        ),
      ),
    )
    expect(outputs.join('')).toBe('')
  }, SHELLCHECK_TIMEOUT_MS)
})
