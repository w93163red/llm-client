import { describe, expect, it } from 'vitest'
import { parseToolDirective } from '../src/directive.ts'

describe('parseToolDirective', () => {
  it('reads a tool name and relaxed object syntax with single quotes and bare keys', () => {
    expect(parseToolDirective("call handoff {agent:'fake', prompt:'pong'}")).toEqual({ tool: 'handoff', args: { agent: 'fake', prompt: 'pong' } })
  })

  it('reads strict JSON, so a directive can carry another directive escaped inside a string', () => {
    const inner = 'call handoff {"agent":"fake","prompt":"pong"}'
    const text = `call handoff ${JSON.stringify({ agent: 'fake', prompt: inner })}`
    expect(parseToolDirective(text)).toEqual({ tool: 'handoff', args: { agent: 'fake', prompt: inner } })
  })

  it('finds the directive line after a preamble', () => {
    const text = 'Task from another agent.\nIt is not from the user.\n\ncall list_agents {}'
    expect(parseToolDirective(text)).toEqual({ tool: 'list_agents', args: {} })
  })

  it('ignores prose that merely mentions a call', () => {
    expect(parseToolDirective('please call me later')).toBeUndefined()
    expect(parseToolDirective('call handoff [1, 2]')).toBeUndefined()
    expect(parseToolDirective('pong call handoff {}')).toBeUndefined()
  })

  it('returns undefined for an unparseable argument object', () => {
    expect(parseToolDirective('call handoff {agent: }')).toBeUndefined()
  })
})
