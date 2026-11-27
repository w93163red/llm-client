import type { FileChanges as Changes } from '@mishu/protocol'
import styles from './FileChanges.module.css'

const GROUPS = [
  { key: 'added', label: 'Will be deleted' },
  { key: 'modified', label: 'Will be reverted' },
  { key: 'deleted', label: 'Will come back' },
] as const

export function FileChangeList({ changes }: { changes: Changes }) {
  return (
    <div className={styles['list']} data-testid="file-changes">
      {GROUPS.map(({ key, label }) =>
        changes[key].length === 0 ? null : (
          <div key={key} className={styles['group']} data-testid={`file-changes-${key}`}>
            <div className={styles['head']}>{`${label} (${String(changes[key].length)})`}</div>
            <ul className={styles['files']}>
              {changes[key].map((path) => (
                <li key={path} title={path}><bdi>{path}</bdi></li>
              ))}
            </ul>
          </div>
        ),
      )}
      {changes.more > 0 && <div className={styles['more']} data-testid="file-changes-more">{`and ${String(changes.more)} more`}</div>}
    </div>
  )
}
