import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { changesThings, describeTool, NEW_FILE, outputOf, readPriorText, toolKind, UNAVAILABLE } from '../src/tools.ts'

describe('which tools ask first', () => {
  it('lets the read-only built-ins through and holds back everything that writes, runs or is unknown', () => {
    for (const name of ['read', 'ls', 'grep', 'find', 'tool_search']) expect(changesThings(name, false), name).toBe(false)
    for (const name of ['write', 'edit', 'bash', 'powershell', 'codemode', 'a_tool_pi_adds_later']) expect(changesThings(name, false), name).toBe(true)
  })

  it('trusts the read-only hint of an MCP tool and nothing else about it', () => {
    expect(changesThings('mcp__docs__search', true)).toBe(false)
    expect(changesThings('mcp__docs__search', false)).toBe(true)
    expect(changesThings('read', true)).toBe(false)
    expect(changesThings('write', true)).toBe(true)
  })

  it('names the kind of each built-in tool', () => {
    expect([toolKind('read'), toolKind('ls'), toolKind('grep'), toolKind('write'), toolKind('edit'), toolKind('bash'), toolKind('codemode'), toolKind('mcp__a__b')]).toEqual([
      'read', 'read', 'search', 'edit', 'edit', 'execute', 'execute', 'other',
    ])
  })
})

describe('titles', () => {
  const none = { read: () => UNAVAILABLE }
  const title = (name: string, input: unknown) => describeTool({ id: 'x', name, input }, '/work', none).title

  it('says what the call does in a few words', () => {
    expect(title('read', { path: 'src/a.ts' })).toBe('Read src/a.ts')
    expect(title('write', { path: 'b.txt', content: '' })).toBe('Write b.txt')
    expect(title('edit', { path: 'c.txt', edits: [] })).toBe('Edit c.txt')
    expect(title('bash', { command: 'npm test\nsecond line' })).toBe('npm test')
    expect(title('grep', { pattern: 'TODO' })).toBe('grep TODO')
    expect(title('ls', { path: '.' })).toBe('ls .')
    expect(title('codemode', 'return 1')).toBe('codemode')
  })

  it('splits an MCP tool name into its server and tool', () => {
    expect(title('mcp__mishu_agent_comms__send_message', {})).toBe('mishu_agent_comms - send_message (MCP)')
  })
})

describe('diffs of a write or an edit', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('reads the text a file holds before it is replaced, and tells a missing file from one it cannot read', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mishu-pi-tools-'))
    dirs.push(dir)
    writeFileSync(join(dir, 'a.txt'), 'before\n')
    writeFileSync(join(dir, 'huge.txt'), 'x'.repeat(300 * 1024))

    expect(readPriorText(join(dir, 'a.txt'))).toEqual({ kind: 'text', text: 'before\n' })
    expect(readPriorText(join(dir, 'nope.txt'))).toEqual(NEW_FILE)
    expect(readPriorText(join(dir, 'huge.txt'))).toEqual(UNAVAILABLE)
    expect(readPriorText(dir)).toEqual(UNAVAILABLE)
  })

  it('resolves a relative path against the session folder and leaves an absolute one as it is', () => {
    const reader = { read: () => NEW_FILE }
    expect(describeTool({ id: 'x', name: 'write', input: { path: 'sub/a.txt', content: 'c' } }, '/work', reader).content).toEqual([{ type: 'diff', path: '/work/sub/a.txt', oldText: null, newText: 'c' }])
    expect(describeTool({ id: 'x', name: 'write', input: { path: '/etc/a.txt', content: 'c' } }, '/work', reader).content).toMatchObject([{ path: '/etc/a.txt' }])
  })

  it('shows no diff for arguments that are not a write or an edit', () => {
    const reader = { read: () => NEW_FILE }
    expect(describeTool({ id: 'x', name: 'write', input: { path: 1 } }, '/work', reader).content).toEqual([])
    expect(describeTool({ id: 'x', name: 'edit', input: 'nope' }, '/work', reader).content).toEqual([])
    expect(describeTool({ id: 'x', name: 'read', input: { path: 'a' } }, '/work', reader).content).toEqual([])
  })
})

describe('tool output', () => {
  it('keeps text and image blocks, and joins the text', () => {
    expect(outputOf({ content: [{ type: 'text', text: 'a' }, { type: 'image', data: 'AA', mimeType: 'image/png' }, { type: 'text', text: 'b' }] })).toEqual({
      content: [
        { type: 'content', content: { type: 'text', text: 'a' } },
        { type: 'content', content: { type: 'image', data: 'AA', mimeType: 'image/png' } },
        { type: 'content', content: { type: 'text', text: 'b' } },
      ],
      text: 'a\nb',
    })
  })

  it('passes a string through, shows other values as JSON, and shows nothing for no value', () => {
    expect(outputOf('plain').text).toBe('plain')
    expect(outputOf({ n: 1 }).text).toBe('{"n":1}')
    expect(outputOf(undefined)).toEqual({ content: [], text: '' })
  })
})
