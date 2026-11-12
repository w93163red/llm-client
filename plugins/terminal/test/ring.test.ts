import { describe, expect, it } from 'vitest'
import { Ring } from '../src/ring.ts'

const text = (chunks: readonly Buffer[]) => Buffer.concat(chunks).toString('utf8')

describe('Ring', () => {
  it('counts every byte ever written in its cursor, including the dropped ones', () => {
    const ring = new Ring(8)
    ring.append(Buffer.from('abcdef'))
    ring.append(Buffer.from('ghijkl'))

    expect(ring.cursor).toBe(12)
    expect(text(ring.replayFrom(undefined).chunks)).toBe('efghijkl')
    expect(ring.replayFrom(undefined).from).toBe(4)
  })

  it('replays from a cursor the client already reached, and nothing from the end', () => {
    const ring = new Ring(100)
    ring.append(Buffer.from('hello '))
    ring.append(Buffer.from('world'))

    expect(ring.replayFrom(6)).toMatchObject({ from: 6 })
    expect(text(ring.replayFrom(6).chunks)).toBe('world')
    expect(text(ring.replayFrom(8).chunks)).toBe('rld')
    expect(ring.replayFrom(11).chunks).toEqual([])
  })

  it('clamps a cursor beyond the end to the end and one before the start to the start', () => {
    const ring = new Ring(4)
    ring.append(Buffer.from('abcdefgh'))

    expect(ring.replayFrom(999)).toEqual({ from: 8, chunks: [] })
    expect(ring.replayFrom(1)).toMatchObject({ from: 4 })
    expect(text(ring.replayFrom(1).chunks)).toBe('efgh')
  })

  it('does not begin a replay in the middle of a UTF-8 character that the ring cut', () => {
    const ring = new Ring(4)
    ring.append(Buffer.from('aé€'))

    const replay = ring.replayFrom(0)
    expect(text(replay.chunks)).toBe('€')
    expect(replay.from).toBe(3)
    expect(replay.from + Buffer.concat(replay.chunks).length).toBe(ring.cursor)
  })

  it('keeps a cursor that lands inside a character exactly, because the client already holds the earlier bytes', () => {
    const ring = new Ring(100)
    ring.append(Buffer.from('€'))

    const replay = ring.replayFrom(1)
    expect(replay.from).toBe(1)
    expect(Buffer.concat(replay.chunks)).toEqual(Buffer.from([0x82, 0xac]))
  })
})
