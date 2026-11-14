import { opendir, readFile, realpath } from 'node:fs/promises'
import { dirname, join, resolve, relative, sep } from 'node:path'
import type { LatexProject, LatexRoot } from '@mishu/protocol'
import { ConfineError, confine } from './confine.ts'
import { hasDocumentClass, parseMagicComments } from './magic.ts'

const SKIPPED_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.venv', '__pycache__'])
const MAX_DEPTH = 4
const MAX_ENTRIES = 4000
const MAX_TEX_FILES = 400
const HEAD_BYTES = 64 * 1024
const LATEXMKRC = new Set(['latexmkrc', '.latexmkrc'])

async function head(path: string): Promise<string> {
  const text = await readFile(path, { encoding: 'utf8', flag: 'r' }).catch(() => '')
  return text.length > HEAD_BYTES ? text.slice(0, HEAD_BYTES) : text
}

interface Walk {
  readonly tex: string[]
  readonly rc: string[]
}

async function walk(root: string, buildDir: string): Promise<Walk> {
  const found: Walk = { tex: [], rc: [] }
  let entries = 0
  const visit = async (dir: string, depth: number): Promise<void> => {
    let handle
    try {
      handle = await opendir(dir)
    } catch {
      return
    }
    const subdirs: string[] = []
    for await (const entry of handle) {
      if (++entries > MAX_ENTRIES) break
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && entry.name !== buildDir && !entry.name.startsWith('.') && depth < MAX_DEPTH) subdirs.push(join(dir, entry.name))
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.tex') && found.tex.length < MAX_TEX_FILES) found.tex.push(join(dir, entry.name))
        else if (LATEXMKRC.has(entry.name)) found.rc.push(join(dir, entry.name))
      }
    }
    for (const sub of subdirs.sort()) await visit(sub, depth + 1)
  }
  await visit(root, 0)
  return found
}

export function rcOutDir(rc: string): string | null {
  const match = /^\s*\$(?:out_dir|aux_dir)\s*=\s*(?:'([^']*)'|"([^"$@]*)")\s*;/m.exec(rc)
  return match?.[1] ?? match?.[2] ?? null
}

export async function detectProject(folder: string, buildDir: string): Promise<LatexProject | null> {
  const cwd = await realpath(folder).catch(() => null)
  if (cwd === null) return null
  const { tex, rc } = await walk(cwd, buildDir)
  const roots = new Map<string, LatexRoot>()
  for (const file of tex) {
    const source = await head(file)
    const magic = parseMagicComments(source)
    let rootFile: string | null = null
    if (hasDocumentClass(source)) rootFile = file
    else if (magic.root !== null) {
      const target = resolve(dirname(file), magic.root.endsWith('.tex') ? magic.root : `${magic.root}.tex`)
      const real = await confine(cwd, target).catch((error: unknown) => {
        if (error instanceof ConfineError) return null
        throw error
      })
      if (real !== null) rootFile = join(real.root, real.relative)
    }
    if (rootFile === null) continue
    const key = relative(cwd, rootFile).split(sep).join('/')
    if (key.startsWith('..')) continue
    if (!roots.has(key)) roots.set(key, { path: key, engine: parseMagicComments(await head(rootFile)).engine })
  }
  const ordered = [...roots.values()].sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path))
  if (ordered.length === 0 && rc.length === 0) return null
  return { roots: ordered, latexmkrc: rc.length > 0 }
}

function rank(path: string): number {
  const depth = path.split('/').length - 1
  const name = path.split('/').pop() ?? path
  return depth * 10 + (name === 'main.tex' ? 0 : name === 'paper.tex' ? 1 : 2)
}
