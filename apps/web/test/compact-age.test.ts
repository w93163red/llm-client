import { describe, expect, it } from 'vitest'
import { msUntilCompactChanges } from '../src/lib/format.ts'

const NOW = Date.parse('2026-11-10T12:00:00.000Z')
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString()

describe('when a compact age label next changes', () => {
  it('waits for the label to turn from now to 5s, then a second at a time', () => {
    expect(msUntilCompactChanges(ago(0), NOW)).toBe(5000)
    expect(msUntilCompactChanges(ago(2), NOW)).toBe(3000)
    expect(msUntilCompactChanges(ago(5), NOW)).toBe(1000)
    expect(msUntilCompactChanges(ago(59), NOW)).toBe(1000)
  })

  it('waits for the next whole minute, hour or day of the age, to the millisecond', () => {
    expect(msUntilCompactChanges(ago(60), NOW)).toBe(60_000)
    expect(msUntilCompactChanges(new Date(NOW - 125_250).toISOString(), NOW)).toBe(54_750)
    expect(msUntilCompactChanges(ago(3600 + 10), NOW)).toBe(3590 * 1000)
    expect(msUntilCompactChanges(ago(86_400 + 3600), NOW)).toBe(82_800_000)
  })
})
