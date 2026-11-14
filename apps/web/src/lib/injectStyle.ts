export function injectStyle(id: string, css: string): void {
  if (document.head.querySelector(`style[data-mishu-style="${id}"]`) !== null) return
  const element = document.createElement('style')
  element.dataset['mishuStyle'] = id
  element.textContent = css
  document.head.append(element)
}
