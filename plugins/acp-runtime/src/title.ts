const MAX_TITLE = 48

export function titleFromPrompt(text: string): string {
  const line = text.split('\n').find((candidate) => candidate.trim() !== '') ?? ''
  const flat = line.trim().replace(/\s+/g, ' ')
  const chars = Array.from(flat)
  return chars.length > MAX_TITLE ? `${chars.slice(0, MAX_TITLE - 1).join('')}…` : flat
}
