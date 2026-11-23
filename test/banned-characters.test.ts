import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')
const MIDDLE_DOT = String.fromCodePoint(0xb7)

const banned: { name: string; pattern: RegExp; examples: string[] }[] = [
  { name: 'middle dot', pattern: /\u00b7/, examples: [`a ${MIDDLE_DOT} b`] },
  { name: 'middle dot entity', pattern: /&(?:middot|#183|#x0*b7);/i, examples: ['middot', '#183', '#xB7'].map((body) => `a &${body}; b`) },
]

function hits(text: string): string[] {
  return banned.filter(({ pattern }) => pattern.test(text)).map(({ name }) => name)
}

function trackedTextFiles(): string[] {
  const paths = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
  return paths.filter((path) => !readFileSync(join(root, path)).includes(0))
}

describe('banned characters', () => {
  for (const { name, examples } of banned) {
    it.each(examples)(`flags the ${name} in %s`, (example) => {
      expect(hits(example)).toEqual([name])
    })
  }

  it('appear in no tracked text file', () => {
    const found = trackedTextFiles().flatMap((path) =>
      readFileSync(join(root, path), 'utf8')
        .split('\n')
        .flatMap((line, index) => hits(line).map((name) => `${path}:${String(index + 1)} ${name}`)),
    )
    expect(found).toEqual([])
  })
})
