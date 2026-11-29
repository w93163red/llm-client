import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'

const root = join(import.meta.dirname, '..')
const pluginClients = readdirSync(join(root, 'plugins'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => join('plugins', entry.name, 'src', 'client'))
  .filter((source) => existsSync(join(root, source)))
const sources = ['apps/web/src', 'apps/web/index.html', 'apps/shell', ...pluginClients]
const extensions = new Set(['.css', '.go', '.html', '.svg', '.swift', '.ts', '.tsx'])
const middleDot = /\u00b7|&(?:middot|CenterDot|centerdot|#0*183|#x0*b7);/i
const cssMiddleDot = /\\0{0,4}b7(?![a-f0-9])/i
const linesWithMiddleDot = (text: string, css: boolean) => text.split('\n').flatMap((line, index) =>
  middleDot.test(line) || (css && cssMiddleDot.test(line)) ? [index + 1] : [],
)

function check(path: string): void {
  const extension = extname(path)
  if (!extensions.has(extension)) return
  for (const line of linesWithMiddleDot(readFileSync(path, 'utf8'), extension === '.css')) {
    process.stderr.write(`${relative(root, path)}:${String(line)}: The middle dot (U+00B7) is banned in app UI.\n`)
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
