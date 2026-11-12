import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const lib = join(import.meta.dirname, '..', '.claude', 'skills', 'verify-mishu-skill-review', 'scripts', 'lib.sh')

function run(script: string, env: NodeJS.ProcessEnv = {}) {
  const result = spawnSync('bash', ['-c', `. "${lib}"\n${script}`], { encoding: 'utf8', env: { ...process.env, ...env } })
  return { out: result.stdout, status: result.status }
}

describe('verify-mishu-skill-review lib.sh check helpers', () => {
  it('counts a passing and a failing check and prints one PASS or FAIL line each', () => {
    const { out } = run('check "true works" true\ncheck "false fails" false\necho "$pass $failed"')

    expect(out).toBe('PASS  true works\nFAIL  false fails\n1 1\n')
  })

  it('expect runs a jq filter on the last argument, with --arg passed through, and shows the json when it fails', () => {
    const { out } = run(`expect "has a" '.a == 1' '{"a":1}'
expect "arg" --arg v 2 '.b == $v' '{"b":"2"}'
expect "wrong" '.a == 2' '{"a":1}'
echo "$pass $failed"`)

    expect(out).toBe('PASS  has a\nPASS  arg\nFAIL  wrong ({"a":1})\n2 1\n')
  })

  it('appends every line to the file named by SUMMARY', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mishu-lib-'))
    try {
      const summary = join(dir, 'summary.txt')
      run('ok "one"\nbad "two" "why"', { SUMMARY: summary })

      expect(readFileSync(summary, 'utf8')).toBe('PASS  one\nFAIL  two (why)\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
