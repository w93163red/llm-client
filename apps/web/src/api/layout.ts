import { LayoutResponse } from '@mishu/protocol'
import type { LayoutId, LayoutPatchRequest, ShellPane } from '@mishu/protocol'
import type { Transport } from './transport.ts'

export interface LayoutApi {
  get(): Promise<LayoutResponse>
  set(id: LayoutId, size: number | null): Promise<void>
  setShown(pane: ShellPane, shown: boolean): Promise<void>
}

export function createHttpLayoutApi(send: Transport): LayoutApi {
  const post = async (body: LayoutPatchRequest) => {
    await send('/api/layout', 'POST', body)
  }
  return {
    get: async () => LayoutResponse.parse(await send('/api/layout', 'GET')),
    set: (id, size) => post({ id, size }),
    setShown: (pane, shown) => post({ pane, shown }),
  }
}
