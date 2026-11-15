import { useMemo } from 'react'
import { splitMath } from '../math/find.ts'
import { canDraw, mathMark } from '../math/render.ts'
import { useMathRender } from '../math/useMath.ts'

export function MathText({ text, streaming = false, inline = false }: { text: string; streaming?: boolean; inline?: boolean }) {
  const render = useMathRender(text)
  const parts = useMemo(() => (render === null ? null : splitMath(text, streaming, (piece) => (inline ? piece.fence === null : canDraw(piece, render)))), [render, text, streaming, inline])
  if (render === null || parts === null) return text
  return parts.map((part, index) => {
    if (part.kind === 'text') return part.value
    const mark = mathMark(part.piece, render, inline)
    return <span key={index} data-testid="math" className={mark.className} data-math={part.piece.raw} title={mark.title} dangerouslySetInnerHTML={{ __html: mark.html }} />
  })
}
