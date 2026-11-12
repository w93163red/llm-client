export interface AgentFailure {
  readonly message: string
  readonly notices: string[]
  readonly pickModel: boolean
}

const WARNING = 'Warning: '
const TOKEN_LIMIT = /request too large|tokens per min|\bTPM\b/i

const unique = (items: readonly string[]): string[] => [...new Set(items)]

// Codex sends a failure as text. Its transport warning repeats the error inside itself and the error follows as its own paragraph.
export function describeFailure(text: string): AgentFailure {
  const paragraphs = text.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter((paragraph) => paragraph !== '')
  const warnings = paragraphs.filter((paragraph) => paragraph.startsWith(WARNING))
  const errors = unique(paragraphs.filter((paragraph) => !paragraph.startsWith(WARNING)))
  const split = errors.length > 0
  const notices = split
    ? unique(
        warnings
          .map((warning) => errors.reduce((rest, error) => rest.replace(error, ''), warning.slice(WARNING.length)).trim())
          .filter((notice) => notice !== ''),
      )
    : []
  const message = (split ? errors : unique(paragraphs)).join('\n\n')
  return { message, notices, pickModel: TOKEN_LIMIT.test(message) }
}
