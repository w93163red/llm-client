import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import { A2uiSurface, MarkdownComponentContext } from '@a2ui/react'
import type { ActionPayload } from '@a2ui/web_core'
import { messageOf } from '@mishu/protocol'
import type { ActionSummary } from '@mishu/protocol'
import { useMaybeApi } from '../state/api-context.tsx'
import type { UiBlock } from '../conversation/reducer.ts'
import { cx } from '../lib/cx.ts'
import { SurfaceMarkdown } from './SurfaceMarkdown.tsx'
import { useSurfaceFeed } from './useSurfaceFeed.ts'
import styles from './UiSurface.module.css'

type Delivery =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'sent' }
  | { readonly kind: 'failed'; readonly message: string }

const NOT_CONNECTED = 'This chat is not connected to a session, so the action was not sent.'

export function SurfaceBody({ block, sessionId, kind, toolbar }: { block: UiBlock; sessionId: string | undefined; kind: 'a2ui' | 'artifact'; toolbar?: ReactNode }) {
  const api = useMaybeApi()
  const [delivery, setDelivery] = useState<Delivery>({ kind: 'idle' })

  const send = useCallback(async ({ name, surfaceId, sourceComponentId, context }: ActionPayload, summary: ActionSummary | undefined) => {
    if (api === null || sessionId === undefined) {
      setDelivery({ kind: 'failed', message: NOT_CONNECTED })
      return
    }
    setDelivery({ kind: 'sending' })
    try {
      await api.a2uiAction(sessionId, { name, surfaceId, sourceComponentId, context }, summary)
      setDelivery({ kind: 'sent' })
    } catch (error) {
      setDelivery({ kind: 'failed', message: messageOf(error) })
    }
  }, [api, sessionId])

  const { surface, problem } = useSurfaceFeed(block.surfaceId, block.messages, send)
  if (block.deleted) return null

  return (
    <div className={cx(styles['block'], kind === 'artifact' && styles['inPanel'])} data-testid={`${kind}-block`} data-surface-id={block.surfaceId}>
      {toolbar}
      {problem !== null && <div className={styles['problem']} role="alert" data-testid="a2ui-problem">This interface could not be shown completely: {problem}</div>}
      {surface !== undefined && (
        <div className={styles['surface']} data-testid={`${kind}-surface`}>
          <MarkdownComponentContext value={SurfaceMarkdown}>
            <A2uiSurface surface={surface} />
          </MarkdownComponentContext>
        </div>
      )}
      {delivery.kind === 'sending' && <div className={styles['status']} role="status" data-testid="a2ui-status">Sending to the agent</div>}
      {delivery.kind === 'sent' && <div className={styles['status']} role="status" data-testid="a2ui-status">Sent to the agent</div>}
      {delivery.kind === 'failed' && <div className={styles['failed']} role="alert" data-testid="a2ui-status">{delivery.message}</div>}
    </div>
  )
}
