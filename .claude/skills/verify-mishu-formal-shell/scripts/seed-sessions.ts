import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createMishuServer } from '../../../../apps/server/src/index.ts'
import { isolationEnv } from '../../../../scripts/verify/isolation.ts'

const [dataDir = '', countText = '1000'] = process.argv.slice(2)
const count = Number(countText)
if (dataDir === '' || !Number.isInteger(count) || count < 1) {
  console.error('usage: seed-sessions.ts <data dir> [count]')
  process.exit(2)
}

const server = await createMishuServer({ dataDir, host: '127.0.0.1', port: 0, env: { ...process.env, ...isolationEnv(dirname(dataDir)), MISHU_DEV_FAKE_AGENT: '1' } })
const created = await fetch(`${server.url}/api/sessions`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ agent: 'fake', cwd: '/work' }),
})
if (!created.ok) throw new Error(`creating the template session failed with ${String(created.status)}`)
const { id } = (await created.json()) as { id: string }
await server.close()

const dir = join(dataDir, 'sessions')
const template = await readFile(join(dir, `${id}.json`), 'utf8')
for (let n = 0; n < count; n++) {
  const copy = `seed-${String(n)}`
  await writeFile(join(dir, `${copy}.json`), template.replaceAll(id, copy))
}
console.log(`seeded ${String((await readdir(dir)).length)} sessions in ${dir}`)
