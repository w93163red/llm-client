export function installScrollIntoView(): void {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { value: () => undefined, configurable: true, writable: true })
}
