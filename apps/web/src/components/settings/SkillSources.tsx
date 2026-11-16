import { useState } from 'react'
import type { Api } from '../../api/client.ts'
import type { AddSourceRequest, ReviewSettings, SourceRow } from '../../api/skill-review.ts'
import { cx } from '../../lib/cx.ts'
import { NumberField, Row } from './Controls.tsx'
import { SourceCard } from './SourceCard.tsx'
import styles from './Settings.module.css'
import sources from './Sources.module.css'
import { useAction } from './useAction.ts'

const MAX_SYNC_HOURS = 168

function AddSourceForm({ api }: { api: Api }) {
  const [url, setUrl] = useState('')
  const [branch, setBranch] = useState('')
  const [subfolder, setSubfolder] = useState('')
  const [name, setName] = useState('')
  const action = useAction()
  const submit = () => {
    const request: AddSourceRequest = {
      url: url.trim(),
      ...(branch.trim() === '' ? {} : { branch: branch.trim() }),
      ...(subfolder.trim() === '' ? {} : { subfolder: subfolder.trim() }),
      ...(name.trim() === '' ? {} : { name: name.trim() }),
    }
    action.run(() => api.skillReview.addSource(request)).then(
      (done) => {
        if (!done) return
        setUrl('')
        setBranch('')
        setSubfolder('')
        setName('')
      },
      () => undefined,
    )
  }
  return (
    <form className={sources['form']} data-testid="source-form" onSubmit={(event) => { event.preventDefault(); if (url.trim() !== '' && !action.busy) submit() }}>
      <input type="text" className={cx(styles['text'], sources['wideField'])} spellCheck={false} aria-label="Source git URL" placeholder="git@github.com:owner/repo.git" value={url} onChange={(event) => { setUrl(event.target.value); action.clear() }} />
      <input type="text" className={styles['text']} spellCheck={false} aria-label="Source branch (optional)" placeholder="branch (optional)" value={branch} onChange={(event) => { setBranch(event.target.value); action.clear() }} />
      <input type="text" className={styles['text']} spellCheck={false} aria-label="Source subfolder (optional)" placeholder="skills" value={subfolder} onChange={(event) => { setSubfolder(event.target.value); action.clear() }} />
      <input type="text" className={styles['text']} spellCheck={false} aria-label="Source name (optional)" placeholder="name (optional)" value={name} onChange={(event) => { setName(event.target.value); action.clear() }} />
      <button type="submit" className={cx(styles['btn'], styles['primary'])} disabled={action.busy || url.trim() === ''}>{action.busy ? 'Adding' : 'Add'}</button>
      {action.error !== null && <div className={cx(styles['error'], sources['wideField'])} style={{ marginTop: 0 }} role="alert">{action.error}</div>}
    </form>
  )
}

export function SkillSources({ api, list, settings, update, now }: { api: Api; list: readonly SourceRow[]; settings: ReviewSettings | null; update: (patch: Partial<ReviewSettings>) => void; now: number }) {
  const syncAll = useAction()
  return (
    <div className={styles['blk']} data-testid="skill-sources">
      <div className={styles['head']}>
        <span className={styles['blkTitle']}>Skill sources</span>
        {list.length > 0 && (
          <button type="button" className={cx(styles['btn'], sources['headBtn'])} data-testid="sync-all" disabled={syncAll.busy} onClick={() => { syncAll.run(() => api.skillReview.syncSources()).catch(() => undefined) }}>
            {syncAll.busy ? 'Syncing' : 'Sync all'}
          </button>
        )}
      </div>
      <div className={cx(styles['lead'], styles['d'])} style={{ marginTop: 8 }}>
        Pull skills from a git repository. Mishu keeps its own clone, only fast-forwards it, and never commits or pushes. Your own git and its credentials sign in, so Mishu stores no token. A review never edits these skills.
      </div>
      <AddSourceForm api={api} />
      {syncAll.error !== null && <div className={styles['error']} role="alert">{syncAll.error}</div>}
      {settings !== null && (
        <Row title="Sync every" hint="Hours between automatic fetches. 0 syncs only when you press Sync, and when Mishu starts.">
          <div className={styles['ctl']}>
            <NumberField label="Sync every N hours" value={settings.sourceSyncHours} min={0} max={MAX_SYNC_HOURS} onCommit={(sourceSyncHours) => { update({ sourceSyncHours }) }} />
            <span className={styles['unit']}>hours</span>
          </div>
        </Row>
      )}
      {list.length === 0 ? (
        <div className={styles['empty']}>No sources yet.</div>
      ) : (
        <div className={sources['list']}>
          {list.map((source) => <SourceCard key={source.name} source={source} now={now} api={api} />)}
        </div>
      )}
    </div>
  )
}
