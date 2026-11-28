const observers = new Set<FakeIntersectionObserver>()
let startsNear = true

class FakeIntersectionObserver {
  readonly root: Element | Document | null
  readonly rootMargin: string
  readonly #callback: IntersectionObserverCallback
  readonly #targets = new Set<Element>()

  constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit = {}) {
    this.#callback = callback
    this.root = options.root ?? null
    this.rootMargin = options.rootMargin ?? '0px'
    observers.add(this)
  }

  observe(target: Element): void {
    this.#targets.add(target)
    this.report(target, startsNear)
  }

  unobserve(target: Element): void {
    this.#targets.delete(target)
  }

  disconnect(): void {
    observers.delete(this)
    this.#targets.clear()
  }

  watches(target: Element): boolean {
    return this.#targets.has(target)
  }

  report(target: Element, isIntersecting: boolean): void {
    if (this.#targets.has(target)) this.#callback([{ target, isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }
}

export function installIntersectionObserver(): void {
  globalThis.IntersectionObserver = FakeIntersectionObserver as unknown as typeof IntersectionObserver
}

export function observerOptionsFor(target: Element): { root: Element | Document | null; rootMargin: string } | undefined {
  const observer = [...observers].find((candidate) => candidate.watches(target))
  return observer === undefined ? undefined : { root: observer.root, rootMargin: observer.rootMargin }
}

export function scrolledTo(target: Element, near: boolean): void {
  for (const observer of observers) observer.report(target, near)
}

export function newTargetsStartNear(near: boolean): void {
  startsNear = near
}
