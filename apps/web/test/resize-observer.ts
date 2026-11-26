const observers = new Set<FakeResizeObserver>()

class FakeResizeObserver {
  readonly #callback: ResizeObserverCallback

  constructor(callback: ResizeObserverCallback) {
    this.#callback = callback
    observers.add(this)
  }

  observe(): void {}

  unobserve(): void {}

  disconnect(): void {
    observers.delete(this)
  }

  fire(): void {
    this.#callback([], this)
  }
}

export function installResizeObserver(): void {
  globalThis.ResizeObserver = FakeResizeObserver
}

export function layoutChanged(): void {
  for (const observer of observers) observer.fire()
}
