import { describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '@mishu/protocol'
import { writtenFiles } from '../src/view.ts'

const ts = '2026-11-27T10:00:00.000Z'
const start = (seq: number, toolKind: string, rawInput: unknown): TranscriptEvent => ({ seq, ts, kind: 'tool.start', toolCallId: `t${String(seq)}`, title: 'tool', toolKind, rawInput }) as TranscriptEvent
const diff = (seq: number, path: string): TranscriptEvent =>
  ({ seq, ts, kind: 'tool.update', toolCallId: `t${String(seq)}`, status: 'completed', content: [{ type: 'diff', path, oldText: null, newText: 'x' }] })

describe('the files a role session wrote in the run folder', () => {
  const dir = '/runs/demo'

  it('takes the paths of edits, as diffs or as the input of the tool, relative to the run folder', () => {
    const events = [start(1, 'edit', { file_path: '/runs/demo/pass-0/a.md' }), diff(2, '/runs/demo/pass-0/b.json'), start(3, 'edit', { path: 'pass-0/c.txt' })]
    expect(writtenFiles(dir, events)).toEqual(['pass-0/a.md', 'pass-0/b.json', 'pass-0/c.txt'])
  })

  it('lists a file once, and leaves out reads, files outside the folder and paths that climb out of it', () => {
    const events = [start(1, 'read', { file_path: '/runs/demo/target/paper.md' }), start(2, 'edit', { file_path: '/elsewhere/x.md' }), start(3, 'edit', { path: '../x.md' }), diff(4, '/runs/demo/a.md'), diff(5, '/runs/demo/a.md'), diff(6, '/runs/demo-other/a.md')]
    expect(writtenFiles(dir, events)).toEqual(['a.md'])
  })
})
