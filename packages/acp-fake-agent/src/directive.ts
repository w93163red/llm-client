export interface ToolDirective {
  readonly tool: string
  readonly args: Record<string, unknown>
}

// A directive is one line that starts with `call`; lines before it, such as a preamble added by Mishu, are ignored.
const DIRECTIVE = /^[ \t]*call[ \t]+([a-z][a-z0-9_]*)[ \t]*(\{.*\})[ \t]*$/im

// Lets a test write `call handoff {agent:'fake', prompt:'pong'}`; strict JSON passes through untouched so nested directives can be escaped.
function relax(source: string): string {
  return source.replace(/'/g, '"').replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":')
}

export function parseToolDirective(text: string): ToolDirective | undefined {
  const match = DIRECTIVE.exec(text)
  const tool = match?.[1]
  const source = match?.[2]
  if (tool === undefined || source === undefined) return undefined
  for (const candidate of [source, relax(source)]) {
    try {
      const args: unknown = JSON.parse(candidate)
      if (typeof args === 'object' && args !== null && !Array.isArray(args)) return { tool, args: args as Record<string, unknown> }
    } catch {
      continue
    }
  }
  return undefined
}
