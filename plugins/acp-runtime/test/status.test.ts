import { describe, expect, it } from 'vitest'
import { nextStatus } from '../src/status.ts'

describe('live status machine', () => {
  it('walks a turn with a permission request', () => {
    let status = nextStatus('closed', 'open')
    expect(status).toBe('idle')
    status = nextStatus(status, 'prompt')
    expect(status).toBe('running')
    status = nextStatus(status, 'permission-requested')
    expect(status).toBe('needs-permission')
    status = nextStatus(status, 'permission-answered')
    expect(status).toBe('running')
    expect(nextStatus(status, 'done')).toBe('idle')
  })

  it('moves a cancelled turn waiting for permission straight to idle', () => {
    expect(nextStatus('needs-permission', 'done')).toBe('idle')
  })

  it('lets a failed session prompt again or reopen, and any live state close', () => {
    expect(nextStatus('failed', 'prompt')).toBe('running')
    expect(nextStatus('failed', 'open')).toBe('idle')
    expect(nextStatus('running', 'close')).toBe('closed')
  })

  it('refuses a second prompt while one runs, and a prompt on a closed session', () => {
    expect(() => nextStatus('running', 'prompt')).toThrow('session is running; "prompt" is not allowed')
    expect(() => nextStatus('closed', 'prompt')).toThrow('session is closed; "prompt" is not allowed')
  })
})
