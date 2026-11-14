import { useMemo } from 'react'
import { splitMath } from '../math/find.ts'
import { useMathRender } from '../math/useMath.ts'

export function MathText({ text }: { text: string }) {
  const render = useMathRender(text)
  const parts = useMemo(() => (render === null ? null : splitMath(text)), [render, text])
  if (render === null || parts === null) return text
  return parts.map((part, index) => {
    if (part.kind === 'text') return part.value
    const html = render(part.piece.tex, part.piece.display)
    return html === null ? part.piece.raw : <span key={index} data-testid="math" dangerouslySetInnerHTML={{ __html: html }} />
  })
}
