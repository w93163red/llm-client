import { useEffect, useRef, useState } from 'react'
import { MessageProcessor } from '@a2ui/web_core'
import type { ActionPayload, ProcessableMessage, SurfaceModel } from '@a2ui/web_core'
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1'
import type { ReactCatalogComponent } from '@a2ui/react'
import { messageOf } from '@mishu/protocol'
import type { ActionSummary, UiMessage } from '@mishu/protocol'
import { summarizeAction } from './summarize.ts'

export interface SurfaceFeed {
  readonly surface: SurfaceModel<ReactCatalogComponent> | undefined
  readonly problem: string | null
}

interface Live {
  readonly processor: MessageProcessor<ReactCatalogComponent>
  processed: number
}

const EMPTY: SurfaceFeed = { surface: undefined, problem: null }

export function useSurfaceFeed(surfaceId: string, messages: readonly UiMessage[], onAction: (action: ActionPayload, summary: ActionSummary | undefined) => Promise<void>): SurfaceFeed {
  const [feed, setFeed] = useState<SurfaceFeed>(EMPTY)
  const live = useRef<Live | null>(null)
  const handler = useRef(onAction)

  useEffect(() => {
    handler.current = onAction
  }, [onAction])

  useEffect(() => {
    const processor: MessageProcessor<ReactCatalogComponent> = new MessageProcessor<ReactCatalogComponent>([basicCatalog], (action) => {
      const surface = processor.getSurface(action.surfaceId)
      return handler.current(action, surface === undefined ? undefined : summarizeAction(surface, action))
    })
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
