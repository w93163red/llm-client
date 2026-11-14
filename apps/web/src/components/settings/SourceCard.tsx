import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import type { Api } from '../../api/client.ts'
import type { SourceRow, SourceStatus } from '../../api/skill-review.ts'
import { cx } from '../../lib/cx.ts'
import styles from './Settings.module.css'
import sources from './Sources.module.css'
import { useAction } from './useAction.ts'
import { formatAgo } from './when.ts'

const RESETTABLE: readonly SourceStatus[] = ['dirty', 'diverged', 'ahead']
const SHORT_COMMIT = 7

const NOTES: Readonly<Partial<Record<SourceStatus, string>>> = {
  dirty: 'The clone has local changes, so Sync leaves it alone.',
  diverged: 'The clone and the remote both have new commits, so Sync leaves it alone.',
  ahead: 'The clone has commits the remote does not. Mishu never pushes them.',
  detached: 'The clone is not on a branch, so there is nothing to pull.',
  missing: 'Mishu\'s clone is gone from disk. Remove the source and add it again.',
  unreadable: 'Git cannot read the clone.',
}

const CONFIRM: Readonly<Record<'reset' | 'remove', { readonly say: (name: string) => string; readonly go: string }>> = {
  reset: { say: (name) => `Reset ${name} to the remote? Local changes in Mishu's own clone are discarded. Your remote is not touched.`, go: 'Reset now' },
  remove: { say: (name) => `Remove ${name}? Its skills are unlinked and Mishu's own clone is deleted. The remote repository is never touched.`, go: 'Remove now' },
}

function statusText({ status, ahead, behind }: SourceRow): string {
  if (status === 'behind') return `behind ${String(behind)}`
  if (status === 'ahead') return `ahead ${String(ahead)}`
  if (status === 'diverged') return `diverged, ${String(ahead)} ahead and ${String(behind)} behind`
  return status
}

export function SourceCard({ source, now, api }: { source: SourceRow; now: number; api: Api }) {
  const [asking, setAsking] = useState<'reset' | 'remove' | null>(null)
  const action = useAction()
  const branch = source.branch ?? source.checkedOut ?? 'default'
  const missing = source.requirements.some((requirement) => !requirement.found)
  const note = NOTES[source.status]
  const confirm = (kind: 'reset' | 'remove') => {
    const work = kind === 'reset' ? () => api.skillReview.resetSource(source.name) : () => api.skillReview.removeSource(source.name)
    action.run(work).then((done) => { if (done) setAsking(null) }, () => undefined)
  }
  return (
    <div className={sources['src']} data-testid="source-card" data-source={source.name} data-status={source.status}>
      <div className={sources['top']}>
        <span className={sources['name']}>{source.name}</span>
        <span className={sources['chip']} data-testid="source-status" data-status={source.status}>{statusText(source)}</span>
        <span className={sources['fetched']} data-testid="source-fetched" title={source.lastFetchAt ?? undefined}>
          {source.lastFetchAt === null ? 'Never fetched' : `Fetched ${formatAgo(source.lastFetchAt, now)}`}
        </span>
      </div>
      <div className={sources['url']} data-testid="source-url">{source.url}</div>
      <div className={sources['meta']}>
        <span>Branch <code data-testid="source-branch">{branch}</code></span>
        <span>Commit <code data-testid="source-commit">{source.commit === null ? 'none' : source.commit.slice(0, SHORT_COMMIT)}</code></span>
        <span>Folder <code>{source.subfolder}/</code></span>
      </div>
      {note !== undefined && <div className={sources['note']} data-testid="source-note">{note}</div>}
      {source.error !== null && <div className={sources['problem']} data-testid="source-error">{source.error}</div>}

      <div className={sources['group']}>
        <div className={sources['gt']}>Skills</div>
        {source.skills.length === 0 && <div className={styles['muted']}>No skills found.</div>}
        {source.skills.map((skill) => (
          <div key={skill.name} className={sources['item']} data-testid="source-skill" data-skill={skill.name} data-state={skill.conflict === null ? 'linked' : 'conflict'}>
            <span className={sources['tool']}>{skill.name}</span>
            {skill.conflict === null ? (
              <span className={sources['ok']}>{skill.linked ? 'linked' : 'not linked'}</span>
            ) : (
              <span className={sources['warn']}><TriangleAlert aria-hidden />{skill.conflict}</span>
            )}
          </div>
        ))}
        {source.skipped.map((skipped) => (
          <div key={skipped.folder} className={sources['item']} data-testid="source-skipped">
            <span className={sources['tool']}>{skipped.folder}</span>
            <span className={styles['muted']}>skipped, {skipped.why}</span>
          </div>
        ))}
      </div>

      {source.requirements.length > 0 && (
        <div className={sources['group']}>
          <div className={sources['gt']}>Tools these skills need on your PATH</div>
          {source.requirements.map((requirement) => (
            <div key={requirement.tool} className={sources['item']} data-testid="source-requirement" data-tool={requirement.tool} data-found={requirement.found}>
              <span className={sources['tool']}>{requirement.tool}</span>
              {requirement.found ? <span className={sources['ok']}>found</span> : <span className={sources['missing']}>missing</span>}
              <span className={styles['muted']}>{requirement.found && requirement.path !== null ? `${requirement.path}, ` : ''}needed by {requirement.needs.join(', ')}</span>
            </div>
          ))}
          {missing && <div className={styles['muted']}>Mishu never installs tools. Install the missing ones yourself.</div>}
        </div>
      )}

      {action.error !== null && <div className={styles['error']} style={{ marginTop: 0 }} role="alert">{action.error}</div>}
      {asking === null ? (
        <div className={sources['actions']}>
          <button type="button" className={styles['btn']} aria-label={`Sync ${source.name}`} disabled={action.busy || source.syncing} onClick={() => { action.run(() => api.skillReview.syncSource(source.name)).catch(() => undefined) }}>
            {action.busy || source.syncing ? 'Syncing' : 'Sync'}
          </button>
          {RESETTABLE.includes(source.status) && (
            <button type="button" className={styles['btn']} aria-label={`Reset ${source.name} to remote`} onClick={() => { setAsking('reset') }}>Reset to remote</button>
          )}
          <button type="button" className={cx(styles['btn'], sources['remove'])} aria-label={`Remove ${source.name}`} onClick={() => { setAsking('remove') }}>Remove</button>
        </div>
      ) : (
        <div className={sources['confirm']} data-testid="source-confirm">
          <div>{CONFIRM[asking].say(source.name)}</div>
          <div className={sources['actions']}>
            <button type="button" className={cx(styles['btn'], styles['primary'])} disabled={action.busy} onClick={() => { confirm(asking) }}>{CONFIRM[asking].go}</button>
            <button type="button" className={styles['btn']} disabled={action.busy} onClick={() => { setAsking(null) }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  )
}
