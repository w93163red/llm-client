import { useEffect, useState } from 'react'
import { useWritingSettings } from '../state/writing.tsx'
import { MAY_HAVE_MATH } from './find.ts'
import { loadedMath, loadMath } from './katex.ts'
import type { MathRender } from './render.ts'

export function useMathRender(text: string): MathRender | null {
  const { math } = useWritingSettings()
  const wanted = math && MAY_HAVE_MATH.test(text)
  const [render, setRender] = useState<MathRender | null>(loadedMath)
  useEffect(() => {
    if (!wanted || render !== null) return
    let live = true
    loadMath().then(
      (loaded) => { if (live) setRender(() => loaded) },
      () => undefined,
    )
    return () => { live = false }
  }, [wanted, render])
  return wanted ? render : null
}
