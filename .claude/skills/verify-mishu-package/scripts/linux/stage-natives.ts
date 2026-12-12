import { cp, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fetchBun } from '../../../../../scripts/package/bun-runtime.ts'
import { buildServer } from '../../../../../scripts/package/package.ts'

const REPO = resolve(import.meta.dirname, '..', '..', '..', '..', '..')
const [arch, out] = process.argv.slice(2)
if ((arch !== 'arm64' && arch !== 'x64') || out === undefined) throw new Error('usage: stage-natives.ts <arm64|x64> <folder>')

await rm(out, { recursive: true, force: true })
await mkdir(join(out, 'runtime', 'bun', 'bin'), { recursive: true })
const cache = join(REPO, '.scratch', 'package-cache')
await cp(await fetchBun(arch, cache, 'linux'), join(out, 'runtime', 'bun', 'bin', 'bun'))
await buildServer(out, 'linux', arch, cache)
