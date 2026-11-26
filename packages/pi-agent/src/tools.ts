import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import type { ToolCallContent, ToolKind } from '@agentclientprotocol/sdk'
import { z } from 'zod'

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

const KNOWN_READ_ONLY_TOOLS: ReadonlySet<string> = new Set(['read', 'ls', 'grep', 'find', 'tool_search'])

const MCP_TOOL = /^mcp__(.+?)__(.+)$/

export interface ToolCall {
  readonly id: string
  readonly name: string
  readonly input: unknown
}

export function toolKind(name: string): ToolKind {
  return BUILTIN_KINDS[name] ?? 'other'
}

export function changesThings(name: string, readOnlyHint: boolean): boolean {
  return MCP_TOOL.test(name) ? !readOnlyHint : !KNOWN_READ_ONLY_TOOLS.has(name)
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

export type PriorText = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'new-file' } | { readonly kind: 'unavailable' }

export const NEW_FILE: PriorText = { kind: 'new-file' }
export const UNAVAILABLE: PriorText = { kind: 'unavailable' }

export interface FileReader {
  read(path: string): PriorText
}

export function readPriorText(path: string): PriorText {
  try {
    if (statSync(path).size > MAX_PRIOR_BYTES) return UNAVAILABLE
    return { kind: 'text', text: readFileSync(path, 'utf8') }
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT' ? NEW_FILE : UNAVAILABLE
  }
}

function diffsOf(name: string, input: unknown, cwd: string, reader: FileReader): ToolCallContent[] {
  const absolute = (path: string): string => (isAbsolute(path) ? path : resolve(cwd, path))
  if (name === 'write') {
    const args = WriteArgs.safeParse(input)
    if (!args.success) return []
    const path = absolute(args.data.path)
    const prior = reader.read(path)
    if (prior.kind === 'unavailable') return []
    return [{ type: 'diff', path, oldText: prior.kind === 'text' ? prior.text : null, newText: args.data.content }]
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
