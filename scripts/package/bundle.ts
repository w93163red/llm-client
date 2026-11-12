import { rolldown } from 'rolldown'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function bundleEntry(entry: string, file: string, external: readonly string[] = []): Promise<void> {
  const build = await rolldown({
    input: entry,
    platform: 'node',
    external: external.map((name) => new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(/|$)`)),
    logLevel: 'warn',
  })
  await build.write({ file, format: 'esm', sourcemap: false })
  await build.close()
}

// node scripts/package/bundle.ts <entry.ts> <out.mjs>
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [entry, out] = process.argv.slice(2)
  if (entry === undefined || out === undefined) throw new Error('usage: bundle.ts <entry.ts> <out.mjs>')
  await bundleEntry(resolve(entry), resolve(out))
}
