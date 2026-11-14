import { useState } from 'react'
import type { Api } from '../../api/client.ts'
import type { SkillSnapshot } from '../../api/skill-review.ts'
import { cx } from '../../lib/cx.ts'
import { SkillLink } from '../../state/skills-page.tsx'
import styles from './Settings.module.css'
import { formatWhen } from './when.ts'

const message = (failure: unknown): string => (failure instanceof Error ? failure.message : 'The request failed.')

export function AdoptBlock({ api }: { api: Api }) {
  const [path, setPath] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const submit = () => {
    setBusy(true)
    setError(null)
    setDone(null)
    api.skillReview.adopt(path.trim(), name.trim() === '' ? undefined : name.trim()).then(
      (row) => {
        setBusy(false)
        setDone(row.name)
        setPath('')
        setName('')
      },
      (failure: unknown) => {
        setBusy(false)
        setError(message(failure))
      },
    )
  }
  return (
    <div className={styles['blk']}>
      <div className={styles['head']}>
        <span className={styles['blkTitle']}>Adopt a skill folder</span>
      </div>
      <div className={cx(styles['lead'], styles['d'])} style={{ marginTop: 8 }}>
        Use a skill that already lives in another folder, such as <code>~/.zcode/skills/paper-writing</code>. The folder stays where it is and is not copied. Claude Code and Codex both load it from there.
      </div>
      <form className={styles['adoptForm']} onSubmit={(event) => { event.preventDefault(); if (path.trim() !== '') submit() }}>
        <input className={styles['text']} spellCheck={false} aria-label="Skill folder path" placeholder="/Users/you/.zcode/skills/paper-writing" value={path} onChange={(event) => { setPath(event.target.value) }} />
        <input className={cx(styles['text'], styles['name'])} spellCheck={false} aria-label="Skill name (optional)" placeholder="name (optional)" value={name} onChange={(event) => { setName(event.target.value) }} />
        <button type="submit" className={cx(styles['btn'], styles['primary'])} disabled={busy || path.trim() === ''}>Adopt</button>
      </form>
      {error !== null && <div className={styles['error']} role="alert">{error}</div>}
      {done !== null && <div className={styles['note']} role="status">Adopted {done}.</div>}
    </div>
  )
}

function SnapshotRow({ snapshot, now, api }: { snapshot: SkillSnapshot; now: number; api: Api }) {
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [restored, setRestored] = useState(false)
  const restore = () => {
    setError(null)
    api.skillReview.restore(snapshot.skill, snapshot.id).then(
      () => {
        setAsking(false)
        setRestored(true)
      },
      (failure: unknown) => { setError(message(failure)) },
    )
  }
  return (
    <div className={styles['snap']} data-testid="snapshot-row" data-skill={snapshot.skill}>
      <div style={{ minWidth: 0 }}>
        <div className={styles['rvL1']}>
          <SkillLink skill={snapshot.skill} className={styles['nm']} />
          <span className={styles['muted']}>{snapshot.reason === 'review' ? 'before a review' : 'before a restore'}, {String(snapshot.files)} files</span>
        </div>
        <div className={styles['rvL2']}>
          <span>{formatWhen(snapshot.at, now)}</span>
          {snapshot.session !== null && <a className={styles['link']} href={`#/sessions/${encodeURIComponent(snapshot.session)}`}>Open session</a>}
        </div>
        {error !== null && <div className={styles['error']} role="alert">{error}</div>}
        {restored && <div className={styles['note']} role="status">Restored. The folder as it was a moment ago is the newest copy.</div>}
      </div>
      {asking ? (
        <div className={styles['rowAction']}>
          <button type="button" className={cx(styles['btn'], styles['primary'])} onClick={restore}>Restore now</button>
          <button type="button" className={styles['btn']} onClick={() => { setAsking(false) }}>Cancel</button>
        </div>
      ) : (
        <button type="button" className={styles['btn']} aria-label={`Restore ${snapshot.skill} from ${snapshot.id}`} onClick={() => { setRestored(false); setAsking(true) }}>Restore</button>
      )}
    </div>
  )
}

export function SnapshotList({ snapshots, now, api }: { snapshots: readonly SkillSnapshot[]; now: number; api: Api }) {
  return (
    <div className={styles['blk']} data-testid="snapshots">
      <div className={styles['head']}>
        <span className={styles['blkTitle']}>Copies kept before edits</span>
      </div>
      <div className={cx(styles['lead'], styles['d'])} style={{ marginTop: 8 }}>
        Before a review edits an adopted skill, the whole folder is copied here once per session. Restore puts the folder back as it was, and keeps what was there as a new copy.
      </div>
      {snapshots.length === 0 ? (
        <div className={styles['empty']}>No copies yet.</div>
      ) : (
        <div className={styles['card']}>
          {snapshots.map((snapshot) => <SnapshotRow key={`${snapshot.skill}/${snapshot.id}`} snapshot={snapshot} now={now} api={api} />)}
        </div>
      )}
    </div>
  )
}
