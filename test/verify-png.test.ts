import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { decodePng, png } from '../scripts/verify/png.ts'

function withScanlines(original: Buffer, raw: Buffer): Buffer {
  const idatAt = original.indexOf('IDAT') - 4
  const head = original.subarray(0, idatAt)
  const tail = original.subarray(idatAt + 12 + original.readUInt32BE(idatAt))
  const data = deflateSync(raw)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  return Buffer.concat([head, length, Buffer.from('IDAT'), data, Buffer.alloc(4), tail])
}

describe('decodePng', () => {
  it('reads back the pixels png wrote', () => {
    const raster = decodePng(png(5, 4, (x, y) => [x * 40, y * 60, (x + y) * 10]))
    expect([raster.width, raster.height]).toEqual([5, 4])
    expect(raster.pixel(0, 0)).toEqual([0, 0, 0])
    expect(raster.pixel(4, 3)).toEqual([160, 180, 70])
    expect(raster.pixel(2, 1)).toEqual([80, 60, 30])
  })

  it('undoes the Paeth filter', () => {
    const row0 = Buffer.from([0, 10, 20, 30, 40, 50, 60])
    const row1 = Buffer.from([4, 1, 2, 3, 4, 5, 6])
    const raster = decodePng(withScanlines(png(2, 2, () => [0, 0, 0]), Buffer.concat([row0, row1])))
    expect(raster.pixel(0, 1)).toEqual([11, 22, 33])
    expect(raster.pixel(1, 1)).toEqual([44, 55, 66])
  })
})
