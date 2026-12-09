import { useEffect, useRef, useState } from 'react'
import { MessageProcessor } from '@a2ui/web_core'
import type { ActionPayload, ProcessableMessage, SurfaceModel } from '@a2ui/web_core'
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1'
import type { ReactCatalogComponent } from '@a2ui/react'
import { messageOf } from '@mishu/protocol'
import type { UiMessage } from '@mishu/protocol'

export interface SurfaceFeed {
  readonly surface: SurfaceModel<ReactCatalogComponent> | undefined
  readonly problem: string | null
}

interface Live {
  readonly processor: MessageProcessor<ReactCatalogComponent>
  processed: number
}

const EMPTY: SurfaceFeed = { surface: undefined, problem: null }

export function useSurfaceFeed(surfaceId: string, messages: readonly UiMessage[], onAction: (action: ActionPayload) => Promise<void>): SurfaceFeed {
  const [feed, setFeed] = useState<SurfaceFeed>(EMPTY)
  const live = useRef<Live | null>(null)
  const handler = useRef(onAction)

  useEffect(() => {
    handler.current = onAction
  }, [onAction])

  useEffect(() => {
    const processor = new MessageProcessor<ReactCatalogComponent>([basicCatalog], (action) => handler.current(action))
    live.current = { processor, processed: 0 }
    return () => {
      processor.dispose()
      live.current = null
    }
  }, [])

  useEffect(() => {
    const current = live.current
    if (current === null || current.processed >= messages.length) return
    const pending = messages.slice(current.processed) as ProcessableMessage[]
    current.processed = messages.length
    let problem: string | null = null
    try {
      current.processor.processMessages(pending)
    } catch (error) {
      problem = messageOf(error)
    }
    const surface = current.processor.getSurface(surfaceId)
    setFeed((previous) => ({ surface, problem: problem ?? previous.problem }))
  }, [messages, surfaceId])

  return feed
}
