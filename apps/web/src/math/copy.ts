import { useEffect } from 'react'

const PARAGRAPH = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'UL', 'OL'])
const LINE = new Set(['LI', 'DIV', 'BR'])

function walk(node: Node): string {
  if (node instanceof Text) return node.data
  const raw = node instanceof Element ? node.getAttribute('data-math') : null
  if (raw !== null) return raw
  const inner = Array.from(node.childNodes, walk).join('')
  if (!(node instanceof Element)) return inner
  if (PARAGRAPH.has(node.tagName)) return `${inner}\n\n`
  return LINE.has(node.tagName) ? `${inner}\n` : inner
}

export function mathSourceText(fragment: Node): string {
  return walk(fragment).replace(/\n{3,}/g, '\n\n').replace(/\n+$/, '')
}

const closestMath = (node: Node): Element | null => (node instanceof Element ? node : node.parentElement)?.closest('[data-math]') ?? null

export function copyMathAsTex(event: ClipboardEvent): void {
  const selection = window.getSelection()
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0 || event.clipboardData === null) return
  const range = selection.getRangeAt(0).cloneRange()
  const first = closestMath(range.startContainer)
  const last = closestMath(range.endContainer)
  if (first !== null) range.setStartBefore(first)
  if (last !== null) range.setEndAfter(last)
  const fragment = range.cloneContents()
  if (fragment.querySelector('[data-math]') === null) return
  event.clipboardData.setData('text/plain', mathSourceText(fragment))
  event.preventDefault()
}

export function useMathCopy(): void {
  useEffect(() => {
    document.addEventListener('copy', copyMathAsTex)
    return () => { document.removeEventListener('copy', copyMathAsTex) }
  }, [])
}
