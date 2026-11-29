const observers = new Set<FakeIntersectionObserver>()
let startsNear = true

class FakeIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null
  readonly rootMargin: string
  readonly scrollMargin = '0px'
  readonly thresholds: readonly number[] = [0]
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

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }

  report(target: Element, isIntersecting: boolean): void {
    if (!this.#targets.has(target)) return
    const box = target.getBoundingClientRect()
    this.#callback([{ target, isIntersecting, boundingClientRect: box, intersectionRect: box, rootBounds: null, intersectionRatio: isIntersecting ? 1 : 0, time: 0 }], this)
  }
}

export function installIntersectionObserver(): void {
  globalThis.IntersectionObserver = FakeIntersectionObserver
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
