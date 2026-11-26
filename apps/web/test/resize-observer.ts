const observers = new Set<FakeResizeObserver>()

class FakeResizeObserver {
  readonly #callback: ResizeObserverCallback
  readonly #targets = new Set<Element>()

  constructor(callback: ResizeObserverCallback) {
    this.#callback = callback
    observers.add(this)
  }

  observe(target: Element): void {
    this.#targets.add(target)
  }

  unobserve(target: Element): void {
    this.#targets.delete(target)
  }

  disconnect(): void {
    observers.delete(this)
    this.#targets.clear()
  }

  fire(changed: Element): void {
    if (this.#targets.has(changed)) this.#callback([], this)
  }
}

export function installResizeObserver(): void {
  globalThis.ResizeObserver = FakeResizeObserver
}

export function layoutChanged(element: Element): void {
  for (const observer of observers) observer.fire(element)
}
