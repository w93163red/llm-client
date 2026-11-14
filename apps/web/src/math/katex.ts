import katexCss from 'katex/dist/katex.min.css?inline'
import { injectStyle } from '../lib/injectStyle.ts'
import mathCss from './math.css?inline'
import { MACROS, normalizeEnvironments } from './macros.ts'
import type { MathRender } from './render.ts'

const CACHE_LIMIT = 500

let loaded: MathRender | null = null
let loading: Promise<MathRender> | null = null

export function loadedMath(): MathRender | null {
  return loaded
}

export function loadMath(): Promise<MathRender> {
  loading ??= import('katex').then(({ default: katex }) => {
    injectStyle('katex', katexCss)
    injectStyle('mishu-math', mathCss)
    const cache = new Map<string, string | null>()
    loaded = (tex, display) => {
      const key = `${display ? 'D' : 'I'}${tex}`
      if (cache.has(key)) return cache.get(key) ?? null
      let html: string | null
      try {
        html = katex.renderToString(normalizeEnvironments(tex), { displayMode: display, throwOnError: true, trust: false, strict: 'ignore', maxExpand: 1000, macros: { ...MACROS }, output: 'htmlAndMathml' })
      } catch {
        html = null
      }
      if (cache.size >= CACHE_LIMIT) cache.clear()
      cache.set(key, html)
      return html
    }
    return loaded
  })
  return loading
}
