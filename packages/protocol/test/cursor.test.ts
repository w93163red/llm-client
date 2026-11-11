import { describe, expect, it } from 'vitest'
import { Epoch, formatCursor, newEpoch, parseCursor, resolveCursor } from '@mishu/protocol'

const epoch = Epoch.parse('0a1b2c3d')

describe('cursor', () => {
  it('formats epoch and seq joined by a dot', () => {
    expect(formatCursor({ epoch, seq: 42 })).toBe('0a1b2c3d.42')
  })

  it('parses what it formats', () => {
    expect(parseCursor('0a1b2c3d.0')).toEqual({ epoch: '0a1b2c3d', seq: 0 })
    expect(parseCursor('0a1b2c3d.917')).toEqual({ epoch: '0a1b2c3d', seq: 917 })
  })

  it.each([
    [''],
    ['0a1b2c3d'],
    ['0a1b2c3d.'],
    ['.5'],
    ['0a1b2c3.5'],
    ['0a1b2c3d0.5'],
    ['0A1B2C3D.5'],
    ['0a1b2c3d.-1'],
    ['0a1b2c3d.05'],
    ['0a1b2c3d.1.5'],
    ['0a1b2c3d.1e3'],
    ['0a1b2c3d.9007199254740993'],
    [' 0a1b2c3d.5'],
  ])('rejects malformed cursor %j', (raw) => {
    expect(parseCursor(raw)).toBeNull()
    expect(resolveCursor(raw, epoch)).toEqual({ kind: 'reset', reason: 'malformed' })
  })

  it('resumes after the cursor seq when the epoch matches', () => {
    expect(resolveCursor('0a1b2c3d.12', epoch)).toEqual({ kind: 'resume', afterSeq: 12 })
  })

  it('resets a cursor from an earlier server epoch', () => {
    expect(resolveCursor('ffffffff.12', epoch)).toEqual({ kind: 'reset', reason: 'stale-epoch' })
  })

  it('mints 8 lowercase hex epochs that differ between calls', () => {
    const first = newEpoch()
    const second = newEpoch()
    expect(first).toMatch(/^[0-9a-f]{8}$/)
    expect(second).toMatch(/^[0-9a-f]{8}$/)
    expect(first).not.toBe(second)
  })
})
