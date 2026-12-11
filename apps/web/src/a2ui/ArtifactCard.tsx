import { FileText } from 'lucide-react'
import { useMemo } from 'react'
import type { UiBlock } from '../conversation/reducer.ts'
import { artifactTitle } from './artifact-title.ts'
import styles from './UiSurface.module.css'

export function ArtifactCard({ block, selected, onOpen }: { block: UiBlock; selected: boolean; onOpen: () => void }) {
  const title = useMemo(() => artifactTitle(block.messages), [block.messages])
  return (
    <div className={styles['card']} data-testid="artifact-card" data-surface-id={block.surfaceId} data-selected={selected}>
      <span className={styles['cardIcon']}><FileText aria-hidden="true" /></span>
      <span className={styles['cardText']}>
        <span className={styles['cardTitle']} data-testid="artifact-card-title">{title}</span>
        <span className={styles['cardKind']}>Interactive document</span>
      </span>
      <button type="button" className={styles['cardOpen']} data-testid="artifact-open" aria-label={`Open ${title} in the side panel`} onClick={onOpen}>Open</button>
    </div>
  )
}
