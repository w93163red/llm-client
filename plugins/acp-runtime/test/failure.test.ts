import { describe, expect, it } from 'vitest'
import { describeFailure } from '../src/failure.ts'

const TPM =
  'rate limit exceeded: Request too large for gpt-6.1-sol in organization org-PLACEHOLDER on tokens per min (TPM): Limit 10000, Requested 18451. The input or output tokens must be reduced in order to run successfully.'

describe('describeFailure', () => {
  it('keeps one copy of an error that the transport warning repeated, and the warning apart from it', () => {
    const text = `Warning: Falling back from WebSockets to HTTPS transport. ${TPM}\n\n${TPM}\n\n`
    expect(describeFailure(text)).toEqual({
      message: TPM,
      notices: ['Falling back from WebSockets to HTTPS transport.'],
      pickModel: true,
    })
  })

  it('collapses an error that arrived twice without a warning', () => {
    expect(describeFailure('server error\n\nserver error\n\n')).toEqual({ message: 'server error', notices: [], pickModel: false })
  })

  it('keeps distinct paragraphs in order', () => {
    expect(describeFailure('first problem\n\nsecond problem')).toEqual({ message: 'first problem\n\nsecond problem', notices: [], pickModel: false })
  })

  it('keeps the warning as the message when it is all there is', () => {
    expect(describeFailure('Warning: Falling back from WebSockets to HTTPS transport.\n\n')).toEqual({
      message: 'Warning: Falling back from WebSockets to HTTPS transport.',
      notices: [],
      pickModel: false,
    })
  })

  it('offers a model change for a token limit and not for another rate limit', () => {
    expect(describeFailure('Request too large for gpt-x. Limit 10, Requested 20.').pickModel).toBe(true)
    expect(describeFailure('Rate limit exceeded on requests per min (RPM): Limit 3.').pickModel).toBe(false)
  })
})
