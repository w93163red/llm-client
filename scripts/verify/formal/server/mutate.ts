import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const [spec, outDir, before, after] = process.argv.slice(2)
if (spec === undefined || outDir === undefined || before === undefined || after === undefined) {
  console.error('usage: node mutate.ts <Spec.tla> <out dir> <exact text> <replacement>')
  process.exit(2)
}
const text = readFileSync(spec, 'utf8')
const count = text.split(before).length - 1
if (count !== 1) {
  console.error(`${spec}: expected the text once, found it ${String(count)} times: ${before}`)
  process.exit(2)
}
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, basename(spec)), text.replace(before, after))
