import type { LayoutShown, LayoutSizes } from '@mishu/protocol'
import type { LayoutApi } from './layout.ts'

export function createMockLayout(initial: LayoutSizes = {}, initiallyShown: LayoutShown = {}): LayoutApi {
  let sizes: LayoutSizes = { ...initial }
  let shown: LayoutShown = { ...initiallyShown }
  return {
    get: () => Promise.resolve({ sizes: { ...sizes }, shown: { ...shown } }),
    set: (id, size) => {
      const others = Object.entries(sizes).filter(([key]) => key !== id)
      sizes = Object.fromEntries(size === null ? others : [...others, [id, size]])
      return Promise.resolve()
    },
    setShown: (pane, isShown) => {
      shown = { ...shown, [pane]: isShown }
      return Promise.resolve()
    },
  }
}
