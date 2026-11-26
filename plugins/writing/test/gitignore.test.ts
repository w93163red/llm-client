import { describe, expect, it } from 'vitest'
import { isIgnored, parseGitignore } from '../src/gitignore.ts'

const ignored = (rules: string, path: string, isDirectory = false, base = ''): boolean => isIgnored([{ rules: parseGitignore(rules), base }], path, isDirectory)

describe('gitignore rules', () => {
  it.each([
    ['a bare name matches at every depth', 'notes.md', 'notes.md', false, true],
    ['a bare name matches in a subfolder', 'notes.md', 'a/b/notes.md', false, true],
    ['a bare name does not match a longer name', 'notes.md', 'my-notes.md', false, false],
    ['a pattern with a slash is anchored to the folder of the file', 'docs/draft.md', 'docs/draft.md', false, true],
    ['an anchored pattern does not match deeper', 'docs/draft.md', 'x/docs/draft.md', false, false],
    ['a leading slash anchors a bare name', '/todo.md', 'sub/todo.md', false, false],
    ['a leading slash anchors a bare name at the root', '/todo.md', 'todo.md', false, true],
    ['a trailing slash matches folders only', 'build/', 'build', true, true],
    ['a trailing slash does not match a file', 'build/', 'build', false, false],
    ['a star stays inside one folder', 'docs/*.md', 'docs/a/b.md', false, false],
    ['a star matches inside one folder', 'docs/*.md', 'docs/b.md', false, true],
    ['a leading double star matches at any depth', '**/drafts/*.md', 'a/b/drafts/x.md', false, true],
    ['a middle double star matches zero folders', 'a/**/b.md', 'a/b.md', false, true],
    ['a middle double star matches many folders', 'a/**/b.md', 'a/x/y/b.md', false, true],
    ['a trailing double star matches what is inside', 'out/**', 'out/x.md', false, true],
    ['a question mark matches one character', 'v?.md', 'v1.md', false, true],
    ['a character class matches a listed character', 'v[12].md', 'v2.md', false, true],
    ['a negated class matches the others', 'v[!1].md', 'v2.md', false, true],
    ['a negated class refuses the listed one', 'v[!1].md', 'v1.md', false, false],
    ['a comment is not a rule', '# notes.md', 'notes.md', false, false],
    ['an escaped hash is a rule', '\\#notes.md', '#notes.md', false, true],
    ['a regex character in a name is literal', 'a+b.md', 'aab.md', false, false],
  ])('%s', (_name, rules, path, isDirectory, expected) => {
    expect(ignored(rules, path, isDirectory)).toBe(expected)
  })

  it('lets the last matching rule win, so a negation brings a file back', () => {
    expect(ignored('*.md\n!keep.md', 'keep.md')).toBe(false)
    expect(ignored('*.md\n!keep.md', 'drop.md')).toBe(true)
    expect(ignored('!keep.md\n*.md', 'keep.md')).toBe(true)
  })

  it('reads paths relative to the folder of the .gitignore, and lets a deeper file override a higher one', () => {
    const layers = [
      { rules: parseGitignore('*.md'), base: '' },
      { rules: parseGitignore('!keep.md\n/only-here.md'), base: 'docs' },
    ]
    expect(isIgnored(layers, 'docs/keep.md', false)).toBe(false)
    expect(isIgnored(layers, 'docs/other.md', false)).toBe(true)
    expect(isIgnored(layers, 'docs/only-here.md', false)).toBe(true)
    expect(isIgnored([{ rules: parseGitignore('/only-here.md'), base: 'docs' }], 'docs/sub/only-here.md', false)).toBe(false)
    expect(isIgnored([{ rules: parseGitignore('/only-here.md'), base: 'docs' }], 'docs/only-here.md', false)).toBe(true)
  })

  it('ignores blank lines, a lone slash and Windows line ends', () => {
    expect(parseGitignore('\n\n/\n  \r\n')).toEqual([])
    expect(ignored('notes.md\r\n', 'notes.md')).toBe(true)
  })

  it('keeps an escaped trailing space as part of the name', () => {
    expect(ignored('name\\ ', 'name ')).toBe(true)
    expect(ignored('name   ', 'name')).toBe(true)
  })
})
