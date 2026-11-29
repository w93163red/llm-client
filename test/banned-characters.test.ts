import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { middleDotLines } from '../scripts/middle-dot.ts'

const root = join(import.meta.dirname, '..')
function settingsCopy(separator: string): string {
  return `Codex ${separator} Ask first`
}

function trackedFiles(): string[] {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
}

describe('banned characters', () => {
  it('reports the literal separator removed from NewSession', () => {
    expect(middleDotLines(settingsCopy(String.fromCodePoint(0xb7)), 'NewSession.tsx')).toEqual([1])
  })

  it.each(['middot;', 'middot', 'middotLabel', 'CenterDot;', 'centerdot;', '#183;', '#000183;', '#000183', '#xB7;', '#X000B7;', '#x0b7'])('reports the HTML entity %s in tracked text', (body) => {
    expect(middleDotLines(settingsCopy('&' + body), 'docs/copied-label.md')).toEqual([1])
  })

  it.each(['b7', 'B7', '0b7', '0000B7', '0000b7A'])('reports the CSS escape %s in source and inline styles', (code) => {
    const css = `.summary::after { content: "Codex \\${code} Ask first"; }`
    expect(middleDotLines(css, 'NewSession.module.css')).toEqual([1])
    expect(middleDotLines(`<style>\n${css}\n</style>`, 'index.html')).toEqual([2])
  })

  it('preserves other entities, longer code points and escaped backslashes', () => {
    const entities = ['#1830;', '#xB70;', '#x00B700;', '#8226;', 'CenterDotLabel'].map((body) => '&' + body)
    expect(middleDotLines(entities.join(' '), 'notes.md')).toEqual([])
    expect(middleDotLines('.summary { content: "\\b70 \\\\b7 \\00000b7"; }', 'style.css')).toEqual([])
  })

  it('appear in no tracked text file', () => {
    const found = trackedFiles().flatMap((path) => {
      const bytes = readFileSync(join(root, path))
      if (bytes.includes(0)) return []
      return middleDotLines(bytes.toString('utf8'), path).map((line) => `${path}:${String(line)}`)
    })
    expect(found, 'The middle dot (U+00B7) is banned. Use a comma or separate elements.').toEqual([])
  })
})
