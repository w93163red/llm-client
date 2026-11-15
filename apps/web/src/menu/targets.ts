import { summarizeTool } from '../conversation/derive.ts'
import type { ToolBlock } from '../conversation/reducer.ts'

export function toolCopyText(tool: ToolBlock): string {
  const summary = summarizeTool(tool)
  const lead = tool.title === '' ? tool.toolKind : tool.title
  const detail = summary.kind === 'none' ? '' : summary.kind === 'command' ? `$ ${summary.text}` : summary.text
  return [lead, detail, tool.output].filter((part) => part !== '').join('\n')
}

export function mathOf(target: EventTarget | null): string | undefined {
  const source = target instanceof Element ? target.closest('[data-math]')?.getAttribute('data-math') : null
  return source ?? undefined
}

export function linkOf(target: EventTarget | null): string | undefined {
  const href = target instanceof Element ? target.closest('a')?.getAttribute('href') : null
  return href ?? undefined
}
