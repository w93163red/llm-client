import { artifactTitle } from './artifact-title.ts'
import { SurfaceBody } from './SurfaceBody.tsx'
import type { UiBlock } from '../conversation/reducer.ts'
import { cx } from '../lib/cx.ts'
import styles from './UiSurface.module.css'

export interface ArtifactViewProps {
  readonly sessionId: string
  readonly blocks: readonly UiBlock[]
  readonly selected: string | null
  readonly onSelect: (surfaceId: string) => void
}

export function ArtifactView({ sessionId, blocks, selected, onSelect }: ArtifactViewProps) {
  return (
    <div className={styles['artifact']} data-testid="artifact-view">
      {blocks.length > 1 && (
        <div className={styles['switch']} role="group" aria-label="Documents in this session">
          {blocks.map((block) => (
            <button
              key={block.surfaceId}
              type="button"
              className={cx(styles['switchItem'], block.surfaceId === selected && styles['switchActive'])}
              aria-pressed={block.surfaceId === selected}
              data-testid={`artifact-switch-${block.surfaceId}`}
              onClick={() => { onSelect(block.surfaceId) }}
            >
              {artifactTitle(block.messages)}
            </button>
          ))}
        </div>
      )}
      {blocks.map((block) => (
        <div key={`${block.surfaceId}-${String(block.since)}`} className={styles['artifactPage']} hidden={block.surfaceId !== selected} data-testid="artifact-page" data-surface-id={block.surfaceId}>
          <SurfaceBody block={block} sessionId={sessionId} kind="artifact" />
        </div>
      ))}
    </div>
  )
}
