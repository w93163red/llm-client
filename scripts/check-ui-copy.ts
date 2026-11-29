import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { middleDotLines } from './middle-dot.ts'

const root = join(import.meta.dirname, '..')
const pluginClients = readdirSync(join(root, 'plugins'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => join('plugins', entry.name, 'src', 'client'))
  .filter((source) => existsSync(join(root, source)))
const sources = ['apps/web/src', 'apps/web/index.html', 'apps/shell', ...pluginClients]
const extensions = new Set(['.css', '.go', '.html', '.svg', '.swift', '.ts', '.tsx'])
function check(path: string): void {
  if (!extensions.has(extname(path).toLowerCase())) return
  for (const line of middleDotLines(readFileSync(path, 'utf8'), path)) {
    process.stderr.write(`${relative(root, path)}:${String(line)}: The middle dot (U+00B7) is banned. Use a comma or separate elements.\n`)
    process.exitCode = 1
  }
}

for (const source of sources) {
  const path = join(root, source)
  if (source.endsWith('.html')) {
    check(path)
    continue
  }
  for (const entry of readdirSync(path, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) check(join(entry.parentPath, entry.name))
  }
}
