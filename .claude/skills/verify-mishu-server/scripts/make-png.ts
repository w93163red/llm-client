import { writeFileSync } from 'node:fs'
import { gradient, png, redNoise, solid } from '../../../../scripts/verify/png.ts'

const [width, height, red, green, blue, out] = process.argv.slice(2)
if (out === undefined) {
  console.error('usage: make-png.ts WIDTH HEIGHT RED GREEN BLUE OUT   (RED = "gradient" or "red-noise" for those patterns)')
  process.exit(2)
}
const pixel = red === 'gradient' ? gradient : red === 'red-noise' ? redNoise : solid(Number(red), Number(green), Number(blue))
writeFileSync(out, png(Number(width), Number(height), pixel))
