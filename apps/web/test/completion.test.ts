import { describe, expect, it } from 'vitest'
import { applyCompletion, completionAt, filterCommands, mentionsStillIn, withoutMention } from '../src/composer/completion.ts'

const at = (marked: string) => {
  const caret = marked.indexOf('|')
  return completionAt(marked.replace('|', ''), caret)
}

describe('completionAt, the slash', () => {
  it('opens at the start of the text, with the query the user typed after the slash', () => {
    expect(at('/|')).toEqual({ kind: 'command', query: '', start: 0, end: 1 })
    expect(at('/rev|')).toEqual({ kind: 'command', query: 'rev', start: 0, end: 4 })
  })

  it('takes the rest of the word as the range to replace when the caret sits inside it, but keeps the query to the caret', () => {
    expect(at('/re|view now')).toEqual({ kind: 'command', query: 're', start: 0, end: 7 })
  })

  it('stays shut when the slash is not the first character, or the caret has left the first word', () => {
    expect(at('hello /re|')).toBeNull()
    expect(at(' /re|')).toBeNull()
    expect(at('/review |')).toBeNull()
    expect(at('/review x|')).toBeNull()
    expect(at('/review\nnext|')).toBeNull()
  })

  it('stays shut for a slash inside a word, such as a path', () => {
    expect(at('src/a|')).toBeNull()
    expect(at('a/b/c|')).toBeNull()
  })

  it('stays shut with the caret before the slash', () => {
    expect(at('|/review')).toBeNull()
  })
})

describe('completionAt, the at sign', () => {
  it('opens at the start of the text, after whitespace and after an opening bracket', () => {
    expect(at('@|')).toEqual({ kind: 'mention', query: '', start: 0, end: 1 })
    expect(at('look at @src/a|')).toEqual({ kind: 'mention', query: 'src/a', start: 8, end: 14 })
    expect(at('line\n@x|')).toEqual({ kind: 'mention', query: 'x', start: 5, end: 7 })
    expect(at('see (@src|')).toEqual({ kind: 'mention', query: 'src', start: 5, end: 9 })
    expect(at('[@a|')).toMatchObject({ kind: 'mention', query: 'a' })
  })

  it('stays shut for an email address and for an at sign in the middle of a word', () => {
    expect(at('write to me@exa|')).toBeNull()
    expect(at('a@b|')).toBeNull()
    expect(at('x.@y|')).toBeNull()
  })

  it('stays shut once whitespace sits between the at sign and the caret', () => {
    expect(at('@src |')).toBeNull()
    expect(at('@src\n|')).toBeNull()
    expect(at('@a b|')).toBeNull()
  })

  it('uses the rightmost at sign that is at a boundary, and keeps going back through one that is not', () => {
    expect(at('@a @b|')).toMatchObject({ query: 'b', start: 3 })
    expect(at('@a@b|')).toMatchObject({ query: 'a@b', start: 0 })
    expect(at('x@a@b|')).toBeNull()
  })

  it('replaces the whole word when the caret is inside it, and keeps the query to the caret', () => {
    expect(at('@sr|c/a.ts more')).toEqual({ kind: 'mention', query: 'sr', start: 0, end: 9 })
  })

  it('works after a slash command word', () => {
    expect(at('/review @sr|')).toMatchObject({ kind: 'mention', query: 'sr', start: 8 })
  })

  it('stays shut for a caret outside the text', () => {
    expect(completionAt('@a', 5)).toBeNull()
    expect(completionAt('@a', -1)).toBeNull()
  })
})

describe('filterCommands', () => {
  const commands = [
    { name: 'init', description: 'Write a review checklist' },
    { name: 'preview', description: 'Show it' },
    { name: 'review', description: 'Look at the diff' },
    { name: 'help', description: 'What the agent can do' },
  ]

  it('puts a name prefix first, then a name substring, then a description substring, each group in the agent order', () => {
    expect(filterCommands(commands, 'rev').map((command) => command.name)).toEqual(['review', 'preview', 'init'])
  })

  it('ignores case and keeps everything for an empty query', () => {
    expect(filterCommands(commands, 'HEL').map((command) => command.name)).toEqual(['help'])
    expect(filterCommands(commands, '')).toEqual(commands)
    expect(filterCommands(commands, 'zzz')).toEqual([])
  })
})

describe('applyCompletion', () => {
  it('replaces the token with the pick and one space, and puts the caret after the space', () => {
    const trigger = completionAt('look at @sr', 11)
    expect(trigger).not.toBeNull()
    expect(applyCompletion('look at @sr', trigger ?? { kind: 'mention', query: '', start: 0, end: 0 }, '@src/a.ts')).toEqual({ text: 'look at @src/a.ts ', caret: 18 })
  })

  it('does not add a second space when one follows, and steps past it', () => {
    const text = '/re now'
    const trigger = completionAt(text, 3)
    expect(applyCompletion(text, trigger ?? { kind: 'command', query: '', start: 0, end: 0 }, '/review')).toEqual({ text: '/review now', caret: 8 })
  })
})

describe('the mentions a message still holds', () => {
  it('keeps a recorded path whose token is in the text, ends at whitespace or the end, and drops the rest', () => {
    const recorded = ['src/a.ts', 'src/b.ts', 'docs/c.md']
    expect(mentionsStillIn('read @src/a.ts and @docs/c.md.', recorded)).toEqual(['src/a.ts'])
    expect(mentionsStillIn('read @src/a.tsx', recorded)).toEqual([])
    expect(mentionsStillIn('mail me@src/b.ts', recorded)).toEqual([])
    expect(mentionsStillIn('(@src/b.ts\nrest', recorded)).toEqual(['src/b.ts'])
    expect(mentionsStillIn('@src/a.ts @src/a.ts', ['src/a.ts', 'src/a.ts'])).toEqual(['src/a.ts'])
  })

  it('removes the token and the space after it, and nothing else', () => {
    expect(withoutMention('read @src/a.ts now', 'src/a.ts')).toBe('read now')
    expect(withoutMention('read @src/a.ts', 'src/a.ts')).toBe('read ')
    expect(withoutMention('a@src/a.ts b @src/a.ts c', 'src/a.ts')).toBe('a@src/a.ts b c')
    expect(withoutMention('nothing', 'src/a.ts')).toBe('nothing')
  })
})
