import { useState } from 'react'
import type { Api } from '../../api/client.ts'
import type { SkillSnapshot } from '../../api/skill-review.ts'
import { SkillLink } from '../../state/skills-page.tsx'
import { Button, Input } from '../Fields.tsx'
import { Item, ItemActions, ItemContent } from '../ui/item.tsx'
import { Block, Empty, Lead, Note, Panel, Problem } from './Controls.tsx'
import { formatWhen } from './when.ts'

const message = (failure: unknown): string => (failure instanceof Error ? failure.message : 'The request failed.')

const SKILL_NAME = 'overflow-hidden font-mono text-xs/5 text-ellipsis whitespace-nowrap text-foreground no-underline hover:underline'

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
    <Block title="Adopt a skill folder">
      <Lead>
        Use a skill that already lives in another folder, such as <code>~/.zcode/skills/paper-writing</code>. The folder stays where it is and is not copied. Claude Code and Codex both load it from there.
      </Lead>
      <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (path.trim() !== '') submit() }}>
        <Input className="flex-[1_1_280px] font-mono text-xs/[18px] md:text-xs/[18px]" spellCheck={false} aria-label="Skill folder path" placeholder="/Users/you/.zcode/skills/paper-writing" value={path} onChange={(event) => { setPath(event.target.value) }} />
        <Input className="flex-[0_1_160px] font-mono text-xs/[18px] md:text-xs/[18px]" spellCheck={false} aria-label="Skill name (optional)" placeholder="name (optional)" value={name} onChange={(event) => { setName(event.target.value) }} />
        <Button type="submit" tone="primary" disabled={busy || path.trim() === ''}>Adopt</Button>
      </form>
      {error !== null && <Problem>{error}</Problem>}
      {done !== null && <Note>Adopted {done}.</Note>}
    </Block>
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
    <Item size="sm" className="grid grid-cols-[minmax(0,1fr)_auto] gap-2.5 rounded-none border-0 border-b px-2 py-2 last:border-b-0" data-testid="snapshot-row" data-skill={snapshot.skill}>
      <ItemContent className="min-w-0 gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5 text-[13px]/5">
          <SkillLink skill={snapshot.skill} className={SKILL_NAME} />
          <span className="text-muted-foreground">{snapshot.reason === 'review' ? 'before a review' : 'before a restore'}, {String(snapshot.files)} files</span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-xs/[18px] whitespace-nowrap text-muted-foreground">
          <span>{formatWhen(snapshot.at, now)}</span>
          {snapshot.session !== null && <a className="text-xs/[18px] font-medium whitespace-nowrap text-(--link) hover:underline" href={`#/sessions/${encodeURIComponent(snapshot.session)}`}>Open session</a>}
        </div>
        {error !== null && <Problem className="mt-1">{error}</Problem>}
        {restored && <Note className="mt-1">Restored. The folder as it was a moment ago is the newest copy.</Note>}
      </ItemContent>
      {asking ? (
        <ItemActions className="mt-1">
          <Button tone="primary" onClick={restore}>Restore now</Button>
          <Button onClick={() => { setAsking(false) }}>Cancel</Button>
        </ItemActions>
      ) : (
        <Button aria-label={`Restore ${snapshot.skill} from ${snapshot.id}`} onClick={() => { setRestored(false); setAsking(true) }}>Restore</Button>
      )}
    </Item>
  )
}

export function SnapshotList({ snapshots, now, api }: { snapshots: readonly SkillSnapshot[]; now: number; api: Api }) {
  return (
    <Block title="Copies kept before edits" testId="snapshots">
      <Lead>
        Before a review edits an adopted skill, the whole folder is copied here once per session. Restore puts the folder back as it was, and keeps what was there as a new copy.
      </Lead>
      {snapshots.length === 0 ? (
        <Empty>No copies yet.</Empty>
      ) : (
        <Panel>
          {snapshots.map((snapshot) => <SnapshotRow key={`${snapshot.skill}/${snapshot.id}`} snapshot={snapshot} now={now} api={api} />)}
        </Panel>
      )}
    </Block>
  )
}
