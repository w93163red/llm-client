import type { LatexEngine } from '@mishu/protocol'

const HEAD_LINES = 20
const MAGIC = /^%\s*!(?:TeX|TEX|tex)\s+(?:TS-)?(root|program)\s*=\s*(.+?)\s*$/i
const ENGINES: Readonly<Record<string, LatexEngine>> = { pdflatex: 'pdflatex', xelatex: 'xelatex', lualatex: 'lualatex' }

export interface MagicComments {
  readonly root: string | null
  readonly engine: LatexEngine | null
}

export function parseMagicComments(source: string): MagicComments {
  let root: string | null = null
  let engine: LatexEngine | null = null
  for (const line of source.split(/\r?\n/, HEAD_LINES)) {
    const match = MAGIC.exec(line.trim())
    const key = match?.[1]?.toLowerCase()
    const value = match?.[2]
    if (key === undefined || value === undefined) continue
    if (key === 'root' && root === null) root = value
    if (key === 'program' && engine === null) engine = ENGINES[value.toLowerCase()] ?? null
  }
  return { root, engine }
}

export function hasDocumentClass(source: string): boolean {
  return source.split(/\r?\n/).some((line) => /^\s*\\documentclass(?:\s*\[[^\]]*\])?\s*\{/.test(line.replace(/(?<!\\)%.*$/, '')))
}
