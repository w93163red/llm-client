import { describe, expect, it } from 'vitest'
import { acceptedType, fitScale, normalizeImage } from '../src/attachments/normalize.ts'
import type { Codec } from '../src/attachments/normalize.ts'

function codecOf(width: number, height: number, sizeAt: (scale: number, type: string) => number) {
  const encoded: { scale: number; type: string }[] = []
  let closed = 0
  const codec: Codec = {
    decode: () => Promise.resolve({
      width,
      height,
      encode: (scale, type) => {
        encoded.push({ scale, type })
        return Promise.resolve(new Blob([new Uint8Array(sizeAt(scale, type))], { type }))
      },
      close: () => { closed += 1 },
    }),
  }
  return { codec, encoded, closed: () => closed }
}

const file = (type: string, size = 10) => new File([new Uint8Array(size)], 'x', { type })

describe('fitScale', () => {
  it('shrinks the long edge to the limit and never enlarges', () => {
    expect(fitScale(3136, 1000, 1568)).toBe(0.5)
    expect(fitScale(1000, 4704, 1568)).toBeCloseTo(1 / 3)
    expect(fitScale(800, 600, 1568)).toBe(1)
  })
})

describe('acceptedType', () => {
  it('takes png, jpeg, gif and webp, reads image/jpg as jpeg, and refuses the rest', () => {
    expect(['image/png', 'image/jpg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/heic', ''].map(acceptedType)).toEqual(['image/png', 'image/jpeg', 'image/gif', 'image/webp', null, null, null])
  })
})

describe('normalizeImage', () => {
  it('scales a large image so its long edge is 1568 px and keeps the format', async () => {
    const { codec, encoded, closed } = codecOf(3136, 2000, () => 1000)
    const out = await normalizeImage(file('image/jpeg'), codec)
    expect(out.type).toBe('image/jpeg')
    expect(encoded).toEqual([{ scale: 0.5, type: 'image/jpeg' }])
    expect(closed()).toBe(1)
  })

  it('shrinks by a quarter until the bytes fit in 3.75 MB', async () => {
    const { codec, encoded } = codecOf(1000, 1000, (scale) => (scale > 0.6 ? 4_000_000 : 3_000_000))
    const out = await normalizeImage(file('image/webp'), codec)
    expect(out.size).toBe(3_000_000)
    expect(encoded.map((e) => e.scale)).toEqual([1, 0.75, 0.5625])
  })

  it('moves a png that stays too large to jpeg after two tries', async () => {
    const { codec, encoded } = codecOf(1000, 1000, (_scale, type) => (type === 'image/png' ? 9_000_000 : 1000))
    await normalizeImage(file('image/png'), codec)
    expect(encoded.map((e) => e.type)).toEqual(['image/png', 'image/png', 'image/jpeg'])
  })

  it('gives up after eight tries', async () => {
    const { codec, encoded, closed } = codecOf(1000, 1000, () => 9_000_000)
    await expect(normalizeImage(file('image/jpeg'), codec)).rejects.toThrow('This image is too large to send, even after shrinking it')
    expect(encoded).toHaveLength(8)
    expect(closed()).toBe(1)
  })

  it('passes a gif under the cap through unchanged and turns a larger one into a png', async () => {
    const small = file('image/gif', 1000)
    const never = codecOf(10, 10, () => 1)
    expect(await normalizeImage(small, never.codec)).toBe(small)
    expect(never.encoded).toEqual([])
    const big = codecOf(100, 100, () => 1000)
    expect((await normalizeImage(file('image/gif', 4_000_000), big.codec)).type).toBe('image/png')
  })

  it('refuses a file that is not one of the four types', async () => {
    await expect(normalizeImage(file('image/svg+xml'), codecOf(1, 1, () => 1).codec)).rejects.toThrow('image/svg+xml is not a png, jpeg, gif or webp image')
  })
})
