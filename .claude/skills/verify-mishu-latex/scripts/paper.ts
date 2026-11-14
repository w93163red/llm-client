import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

export interface PaperFacts {
  readonly dir: string
  readonly title: string
  readonly errorLine: number
  readonly introLine: number
  readonly errorText: string
  readonly fixedText: string
}

const TITLE = 'A Tiny Verified Paper'
const ERROR_TEXT = '\\undefinedmacro{oops}'
const FIXED_TEXT = 'fixed'

const BIB = `@article{knuth84,
  author  = {Donald E. Knuth},
  title   = {Literate Programming},
  journal = {The Computer Journal},
  year    = {1984},
  volume  = {27},
  number  = {2},
  pages   = {97--111}
}
`

const FILLER = 'Words fill the page so that the paper runs over more than one page and the viewer has somewhere to scroll to. '.repeat(14)

function sourceLines(): string[] {
  return [
    '\\documentclass{article}',
    '\\usepackage{graphicx}',
    `\\title{${TITLE}}`,
    '\\author{Ada Writer}',
    '\\date{}',
    '\\begin{document}',
    '\\maketitle',
    '\\section{Introduction}',
    'Literate programming~\\cite{knuth84} treats a program as literature.',
    '\\begin{figure}[h]',
    '  \\centering',
    '  \\includegraphics[width=0.3\\linewidth]{figure.png}',
    '  \\caption{A gradient.}',
    '\\end{figure}',
    FILLER,
    '\\newpage',
    '\\section{Results}',
    `This line has a deliberate mistake: ${ERROR_TEXT}.`,
    FILLER,
    '\\newpage',
    '\\section{Discussion}',
    FILLER,
    '\\bibliographystyle{plain}',
    '\\bibliography{refs}',
    '\\end{document}',
  ]
}

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

export function gradientPng(width = 96, height = 64): Buffer {
  const stride = width * 3 + 1
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * stride + 1 + x * 3
      raw[at] = 40 + x
      raw[at + 1] = 90 + y * 2
      raw[at + 2] = 180 - x
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

export function writePaper(dir: string): PaperFacts {
  mkdirSync(dir, { recursive: true })
  const lines = sourceLines()
  writeFileSync(join(dir, 'main.tex'), `${lines.join('\n')}\n`)
  writeFileSync(join(dir, 'refs.bib'), BIB)
  writeFileSync(join(dir, 'figure.png'), gradientPng())
  return {
    dir,
    title: TITLE,
    errorLine: lines.findIndex((line) => line.includes(ERROR_TEXT)) + 1,
    introLine: lines.findIndex((line) => line.startsWith('\\section{Introduction}')) + 1,
    errorText: ERROR_TEXT,
    fixedText: FIXED_TEXT,
  }
}

if (import.meta.main) {
  const [dir, factsFile] = process.argv.slice(2)
  if (dir === undefined || factsFile === undefined) {
    console.error('usage: paper.ts <paper-dir> <facts.json>')
    process.exit(2)
  }
  writeFileSync(factsFile, `${JSON.stringify(writePaper(dir), null, 2)}\n`)
}
