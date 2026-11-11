import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const [spec, outDir, ...replacements] = process.argv.slice(2)
if (spec === undefined || outDir === undefined || replacements.length === 0 || replacements.length % 2 !== 0) {
  console.error('usage: node mutate.ts <Spec.tla> <out dir> <exact text> <replacement> [<exact text> <replacement> ...]')
  process.exit(2)
}
let text = readFileSync(spec, 'utf8')
for (let i = 0; i < replacements.length; i += 2) {
  const before = replacements[i] ?? ''
  const count = text.split(before).length - 1
  if (count !== 1) {
    console.error(`${spec}: expected the text once, found it ${String(count)} times: ${before}`)
    process.exit(2)
  }
  text = text.replace(before, replacements[i + 1] ?? '')
}
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, basename(spec)), text)
