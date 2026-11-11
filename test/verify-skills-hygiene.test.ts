import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const skillsDir = join(import.meta.dirname, '..', '.claude', 'skills')

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? filesUnder(path) : [path]
  })
}

const forbidden: { name: string; pattern: RegExp }[] = [
  { name: 'absolute home path', pattern: /\/Users\// },
  { name: 'port assigned a literal', pattern: /\b[A-Z_]*PORT=\$?\{?[0-9]{2,5}\b/ },
  { name: 'port defaulted to a literal', pattern: /port[A-Za-z_]*:-[0-9]{2,5}\b/i },
  { name: 'port flag with a literal', pattern: /--(?:remote-debugging-)?port[= ]+[0-9]{2,5}\b/ },
  { name: 'listen on a literal', pattern: /\blisten\(\s*[0-9]{2,5}\b/ },
  { name: 'host with a literal port', pattern: /(?:127\.0\.0\.1|localhost|0\.0\.0\.0):[0-9]{4,5}\b/ },
  { name: 'port written as a literal', pattern: /(?<![\w-])port\s*[=:]\s*[0-9]{4,5}\b/i },
]

function violations(text: string): string[] {
  return forbidden.filter(({ pattern }) => pattern.test(text)).map(({ name }) => name)
}

describe('verify-mishu-* skills', () => {
  const skills = readdirSync(skillsDir).filter((name) => name.startsWith('verify-mishu-'))

  it('finds the skills it guards', () => {
    expect(skills).toEqual(expect.arrayContaining(['verify-mishu-web', 'verify-mishu-server']))
  })

  it('flags each forbidden shape', () => {
    expect(violations('/Users/ling/x')).toEqual(['absolute home path'])
    expect(violations('export MISHU_WEB_PORT=5199')).toEqual(['port assigned a literal'])
    expect(violations('port=${MISHU_PORT:-4317}')).toEqual(['port defaulted to a literal'])
    expect(violations('chrome --remote-debugging-port=9222')).toEqual(['port flag with a literal'])
    expect(violations('server.listen(4399)')).toEqual(['listen on a literal'])
    expect(violations('curl http://127.0.0.1:5173/')).toEqual(['host with a literal port'])
    expect(violations('const port = 4399')).toEqual(['port written as a literal'])
    expect(violations('listen(0, "127.0.0.1") // MISHU_PORT=$PORT')).toEqual([])
  })

  for (const skill of skills) {
    it(`${skill} has no home path and no fixed port`, () => {
      const found = filesUnder(join(skillsDir, skill)).flatMap((file) => {
        const text = readFileSync(file, 'utf8')
        return text.split('\n').flatMap((line, index) => violations(line).map((name) => `${file}:${String(index + 1)} ${name}`))
      })
      expect(found).toEqual([])
    })
  }
})
