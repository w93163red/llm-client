import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../src/conversation/markdown.ts'
import { groupByFolder } from '../src/sessions/folders.ts'
import { summary } from './fixtures.ts'

describe('groupByFolder', () => {
  it('keeps folders in place while their sessions update, orders roots by update, and leaves out children', () => {
    const older = summary('a', 'Older folder, busy', 'running', { updatedAgo: 1 })
    const newer = summary('b', 'Newer folder', 'idle', { updatedAgo: 500 })
    const sessions = [
      { ...older, cwd: '/w/alpha', createdAt: '2026-11-10T08:00:00.000Z' },
      { ...newer, cwd: '/w/beta', createdAt: '2026-11-10T09:00:00.000Z' },
      { ...summary('c', 'Child', 'running', { parent: 'a' }), cwd: '/w/alpha' },
      { ...summary('d', 'Second in alpha', 'idle', { updatedAgo: 900 }), cwd: '/w/alpha', createdAt: '2026-11-10T07:00:00.000Z' },
    ]
    const { folders } = groupByFolder(sessions)
    expect(folders.map((f) => f.name)).toEqual(['beta', 'alpha'])
    expect(folders[1]?.roots.map((s) => s.title)).toEqual(['Older folder, busy', 'Second in alpha'])
  })
})

describe('renderMarkdown', () => {
  it('escapes raw HTML so the result is safe to inject', () => {
    expect(renderMarkdown('hi <script>x</script> **a**', false)).toBe('<p>hi &lt;script&gt;x&lt;/script&gt; <strong>a</strong></p>')
  })

  it('puts the caret inside the last paragraph while streaming', () => {
    expect(renderMarkdown('hello', true)).toBe('<p>hello<span class="md-caret"></span></p>')
  })
})
