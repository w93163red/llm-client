import type { LayoutSizes } from '@mishu/protocol'
import type { LayoutApi } from './layout.ts'

export function createMockLayout(initial: LayoutSizes = {}): LayoutApi {
  let sizes: LayoutSizes = { ...initial }
  return {
    get: () => Promise.resolve({ ...sizes }),
    set: (id, size) => {
      const others = Object.entries(sizes).filter(([key]) => key !== id)
      sizes = Object.fromEntries(size === null ? others : [...others, [id, size]])
      return Promise.resolve()
    },
  }
}
