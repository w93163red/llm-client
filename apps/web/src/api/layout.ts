import { LayoutResponse } from '@mishu/protocol'
import type { LayoutId, LayoutPatchRequest, LayoutSizes } from '@mishu/protocol'
import type { Transport } from './transport.ts'

export interface LayoutApi {
  get(): Promise<LayoutSizes>
  set(id: LayoutId, size: number | null): Promise<void>
}

export function createHttpLayoutApi(send: Transport): LayoutApi {
  return {
    get: async () => LayoutResponse.parse(await send('/api/layout', 'GET')).sizes,
    set: async (id, size) => {
      const body: LayoutPatchRequest = { id, size }
      await send('/api/layout', 'POST', body)
    },
  }
}
