import { useEffect } from 'react'
import { FENCE_BUTTON_ATTRIBUTE } from './render.ts'

const FEEDBACK_MS = 1500

const COPY_LABEL = 'Copy'
const timers = new WeakMap<Element, number>()

function flash(button: Element, text: string): void {
  window.clearTimeout(timers.get(button))
  button.textContent = text
  timers.set(button, window.setTimeout(() => { button.textContent = COPY_LABEL }, FEEDBACK_MS))
}

export function onFenceClick(event: MouseEvent): void {
  if (!(event.target instanceof Element)) return
  const button = event.target.closest(`[${FENCE_BUTTON_ATTRIBUTE}]`)
  if (button === null) return
  const fence = button.closest('.math-fence')
  if (fence === null) return
  if (button.getAttribute(FENCE_BUTTON_ATTRIBUTE) === 'toggle') {
    const showSource = fence.getAttribute('data-view') !== 'source'
    if (showSource) fence.setAttribute('data-view', 'source')
    else fence.removeAttribute('data-view')
    button.setAttribute('aria-pressed', String(showSource))
    return
  }
  const source = fence.querySelector('.math-fence-source')?.textContent ?? ''
  navigator.clipboard.writeText(source).then(
    () => { flash(button, 'Copied') },
    () => { flash(button, 'Copy failed') },
  )
}

export function useMathFences(): void {
  useEffect(() => {
    document.addEventListener('click', onFenceClick)
    return () => { document.removeEventListener('click', onFenceClick) }
  }, [])
}
