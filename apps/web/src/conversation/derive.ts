import type { ToolContent, ToolKind, ToolStatus } from '@mishu/protocol'

export interface ToolLike {
  readonly toolKind: ToolKind
  readonly title: string
  readonly status: ToolStatus
  readonly rawInput: unknown
  readonly content: readonly ToolContent[]
  readonly output: string
}

export interface DiffLine {
  readonly kind: 'add' | 'del'
  readonly line: number
  readonly text: string
}

export interface FileDiff {
  readonly path: string
  readonly lines: readonly DiffLine[]
  readonly added: number
  readonly removed: number
}

type DiffContent = Extract<ToolContent, { type: 'diff' }>

function splitLines(text: string | null): string[] {
  return text === null || text === '' ? [] : text.split('\n')
}

export function diffOf(content: DiffContent): FileDiff {
  const before = splitLines(content.oldText)
  const after = splitLines(content.newText)
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let endBefore = before.length
  let endAfter = after.length
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--
    endAfter--
  }
  const lines: DiffLine[] = [
    ...before.slice(start, endBefore).map((text, i): DiffLine => ({ kind: 'del', line: start + i + 1, text })),
    ...after.slice(start, endAfter).map((text, i): DiffLine => ({ kind: 'add', line: start + i + 1, text })),
  ]
  return { path: content.path, lines, added: endAfter - start, removed: endBefore - start }
}

export function diffsOf(tool: Pick<ToolLike, 'content'>): FileDiff[] {
  return tool.content.filter((item): item is DiffContent => item.type === 'diff').map(diffOf)
}

function stringField(input: unknown, keys: readonly string[]): string | null {
  if (typeof input !== 'object' || input === null) return null
  for (const key of keys) {
    const value = (input as Record<string, unknown>)[key]
    if (typeof value === 'string' && value !== '') return value
  }
  return null
}

export type ToolSummary =
  | { readonly kind: 'path'; readonly text: string }
  | { readonly kind: 'command'; readonly text: string }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'none' }

export function summarizeTool(tool: ToolLike): ToolSummary {
  const path = stringField(tool.rawInput, ['file_path', 'path', 'filePath'])
  if (path !== null) return { kind: 'path', text: path }
  const diff = tool.content.find((item) => item.type === 'diff')
  if (diff) return { kind: 'path', text: diff.path }
  const command = stringField(tool.rawInput, ['command', 'cmd'])
  if (command !== null) return { kind: 'command', text: command }
  const text = stringField(tool.rawInput, ['pattern', 'query', 'url', 'description'])
  return text === null ? { kind: 'none' } : { kind: 'text', text }
}

const PDF_TOKEN = /(?:^|[\s"'=(])((?:\.{0,2}\/)?[\w@%+~./-]+\.pdf)(?=$|[\s"')])/i
const LATEX_OUTPUT = /Output written on (\S+\.pdf)/

export function pdfPathOf(tool: ToolLike): string | null {
  const summary = summarizeTool(tool)
  if (summary.kind === 'path') return /\.pdf$/i.test(summary.text) ? summary.text : null
  const written = LATEX_OUTPUT.exec(tool.output)?.[1]
  if (written !== undefined) return written
  return summary.kind === 'command' ? (PDF_TOKEN.exec(summary.text)?.[1] ?? null) : null
}

const MARKDOWN_TOKEN = /(?:^|[\s"'=(])((?:\.{0,2}\/)?[\w@%+~./-]+\.(?:md|markdown))(?=$|[\s"')])/i

export function markdownPathOf(tool: ToolLike): string | null {
  const summary = summarizeTool(tool)
  if (summary.kind === 'path') return /\.(?:md|markdown)$/i.test(summary.text) ? summary.text : null
  return summary.kind === 'command' ? (MARKDOWN_TOKEN.exec(summary.text)?.[1] ?? null) : null
}

export function isRunning(tool: Pick<ToolLike, 'status'>): boolean {
  return tool.status === 'pending' || tool.status === 'in_progress'
}

export function isBackgroundShell(tool: Pick<ToolLike, 'toolKind' | 'rawInput'>): boolean {
  return (
    tool.toolKind === 'execute' &&
    typeof tool.rawInput === 'object' &&
    tool.rawInput !== null &&
    (tool.rawInput as Record<string, unknown>)['run_in_background'] === true
  )
}

export type Tools<B extends { readonly type: string }> = B & { readonly type: 'tool' } & ToolLike

export function tools<B extends { readonly type: string }>(blocks: readonly B[]): Tools<B>[] {
  return blocks.filter((block): block is Tools<B> => block.type === 'tool')
}

export function backgroundShells<B extends { readonly type: string }>(blocks: readonly B[]): Tools<B>[] {
  return tools(blocks).filter(isBackgroundShell)
}

export interface ChangedFile {
  readonly path: string
  readonly added: number
  readonly removed: number
}

export function changedFiles(blocks: readonly { readonly type: string }[]): ChangedFile[] {
  const byPath = new Map<string, ChangedFile>()
  for (const tool of tools(blocks)) {
    for (const diff of diffsOf(tool)) {
      const known = byPath.get(diff.path)
      byPath.set(diff.path, {
        path: diff.path,
        added: (known?.added ?? 0) + diff.added,
        removed: (known?.removed ?? 0) + diff.removed,
      })
    }
  }
  return [...byPath.values()]
}

export function touchedPaths(blocks: readonly { readonly type: string }[]): string[] {
  const paths = new Set<string>()
  for (const tool of tools(blocks)) {
    const summary = summarizeTool(tool)
    if (summary.kind === 'path') paths.add(summary.text)
  }
  return [...paths]
}
