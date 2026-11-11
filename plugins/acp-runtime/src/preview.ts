export const PREVIEW_LIMIT = 2000

export interface Preview {
  readonly output: string
  readonly fullOutputLength: number
}

// Lengths count UTF-16 code units, like String.length. The cut never leaves half a surrogate pair.
export function previewOutput(text: string): Preview {
  if (text.length <= PREVIEW_LIMIT) return { output: text, fullOutputLength: text.length }
  const lastUnit = text.charCodeAt(PREVIEW_LIMIT - 1)
  const end = lastUnit >= 0xd800 && lastUnit <= 0xdbff ? PREVIEW_LIMIT - 1 : PREVIEW_LIMIT
  return { output: text.slice(0, end), fullOutputLength: text.length }
}
