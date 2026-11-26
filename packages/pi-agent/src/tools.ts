import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import type { ToolCallContent, ToolKind } from '@agentclientprotocol/sdk'
import { z } from 'zod'

// Pi's built-in tools by name. Everything else is an MCP tool (`mcp__<server>__<tool>`), an extension tool or `codemode`.
const BUILTIN_KINDS: Readonly<Record<string, ToolKind>> = {
  read: 'read',
  ls: 'read',
  grep: 'search',
  find: 'search',
  tool_search: 'search',
  write: 'edit',
  edit: 'edit',
  bash: 'execute',
  powershell: 'execute',
  codemode: 'execute',
}

// The tools that cannot change anything. A tool missing from this set asks first, so a tool a future Pi adds is held back by default.
const READS_ONLY: ReadonlySet<string> = new Set(['read', 'ls', 'grep', 'find', 'tool_search'])

const MCP_TOOL = /^mcp__(.+?)__(.+)$/

export interface ToolCall {
  readonly id: string
  readonly name: string
  readonly input: unknown
}

export function toolKind(name: string): ToolKind {
  return BUILTIN_KINDS[name] ?? 'other'
}

// MCP says a tool without the hint may change things, so only an explicit read-only hint skips the question.
export function changesThings(name: string, readOnlyHint: boolean): boolean {
  return MCP_TOOL.test(name) ? !readOnlyHint : !READS_ONLY.has(name)
}

const PathArgs = z.object({ path: z.string() })
const WriteArgs = PathArgs.extend({ content: z.string() })
const EditArgs = PathArgs.extend({ edits: z.array(z.object({ oldText: z.string(), newText: z.string() })) })
const BashArgs = z.object({ command: z.string() })
const PatternArgs = z.object({ pattern: z.string() })

function firstLine(text: string): string {
  return text.split('\n', 1)[0] ?? ''
}

function titleOf(name: string, input: unknown): string {
  const mcp = MCP_TOOL.exec(name)
  if (mcp?.[1] !== undefined && mcp[2] !== undefined) return `${mcp[1]} - ${mcp[2]} (MCP)`
  const path = PathArgs.safeParse(input)
  const command = BashArgs.safeParse(input)
  const pattern = PatternArgs.safeParse(input)
  if (command.success) return firstLine(command.data.command)
  if (pattern.success) return `${name} ${pattern.data.pattern}`
  if (path.success) return `${name === 'write' ? 'Write' : name === 'edit' ? 'Edit' : name === 'read' ? 'Read' : name} ${path.data.path}`
  return name
}

const MAX_PRIOR_BYTES = 256 * 1024

export interface FileReader {
  read(path: string): string | null | undefined
}

// The text a file holds before a write replaces it: null for a file that does not exist, undefined for one too large or unreadable to diff.
export function readPriorText(path: string): string | null | undefined {
  try {
    if (statSync(path).size > MAX_PRIOR_BYTES) return undefined
    return readFileSync(path, 'utf8')
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT' ? null : undefined
  }
}

function diffsOf(name: string, input: unknown, cwd: string, reader: FileReader): ToolCallContent[] {
  const absolute = (path: string): string => (isAbsolute(path) ? path : resolve(cwd, path))
  if (name === 'write') {
    const args = WriteArgs.safeParse(input)
    if (!args.success) return []
    const path = absolute(args.data.path)
    const prior = reader.read(path)
    return prior === undefined ? [] : [{ type: 'diff', path, oldText: prior, newText: args.data.content }]
  }
  if (name === 'edit') {
    const args = EditArgs.safeParse(input)
    if (!args.success) return []
    const path = absolute(args.data.path)
    return args.data.edits.map((edit) => ({ type: 'diff', path, oldText: edit.oldText, newText: edit.newText }))
  }
  return []
}

export interface ToolDescription {
  readonly title: string
  readonly kind: ToolKind
  readonly content: ToolCallContent[]
}

export function describeTool(call: ToolCall, cwd: string, reader: FileReader): ToolDescription {
  return { title: titleOf(call.name, call.input), kind: toolKind(call.name), content: diffsOf(call.name, call.input, cwd, reader) }
}

const ResultBlocks = z.object({
  content: z.array(
    z.union([z.object({ type: z.literal('text'), text: z.string() }), z.object({ type: z.literal('image'), data: z.string(), mimeType: z.string() })]),
  ),
})

export interface ToolOutput {
  readonly content: ToolCallContent[]
  readonly text: string
}

// A tool result is `any` in Pi's events. Its content blocks are parsed here once; a shape that is not content blocks is shown as JSON.
export function outputOf(result: unknown): ToolOutput {
  const parsed = ResultBlocks.safeParse(result)
  if (!parsed.success) {
    const text = typeof result === 'string' ? result : result === undefined ? '' : JSON.stringify(result)
    return { content: text === '' ? [] : [{ type: 'content', content: { type: 'text', text } }], text }
  }
  const content: ToolCallContent[] = parsed.data.content.map((block) => ({ type: 'content', content: block }))
  const text = parsed.data.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
  return { content, text }
}
