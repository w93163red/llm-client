import { useState } from 'react'
import type { Api } from '../../api/client.ts'
import type { AddSourceRequest, ReviewSettings, SourceRow } from '../../api/skill-review.ts'
import { Button, Input } from '../Fields.tsx'
import { Block, Empty, Lead, NumberField, Problem, Row } from './Controls.tsx'
import { SourceCard } from './SourceCard.tsx'
import { useAction } from './useAction.ts'

const MAX_SYNC_HOURS = 168

const FIELD = 'font-mono text-xs/[18px] md:text-xs/[18px]'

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
    <form className="mt-3 grid grid-cols-[repeat(3,minmax(0,1fr))_auto] items-center gap-2" data-testid="source-form" onSubmit={(event) => { event.preventDefault(); if (url.trim() !== '' && !action.busy) submit() }}>
      <Input type="text" className={`col-span-full ${FIELD}`} spellCheck={false} aria-label="Source git URL" placeholder="git@github.com:owner/repo.git" value={url} onChange={(event) => { setUrl(event.target.value); action.clear() }} />
      <Input type="text" className={FIELD} spellCheck={false} aria-label="Source branch (optional)" placeholder="branch (optional)" value={branch} onChange={(event) => { setBranch(event.target.value); action.clear() }} />
      <Input type="text" className={FIELD} spellCheck={false} aria-label="Source subfolder (optional)" placeholder="skills" value={subfolder} onChange={(event) => { setSubfolder(event.target.value); action.clear() }} />
      <Input type="text" className={FIELD} spellCheck={false} aria-label="Source name (optional)" placeholder="name (optional)" value={name} onChange={(event) => { setName(event.target.value); action.clear() }} />
      <Button type="submit" tone="primary" disabled={action.busy || url.trim() === ''}>{action.busy ? 'Adding' : 'Add'}</Button>
      {action.error !== null && <Problem className="col-span-full mt-0">{action.error}</Problem>}
    </form>
  )
}

export function SkillSources({ api, list, settings, update, now }: { api: Api; list: readonly SourceRow[]; settings: ReviewSettings | null; update: (patch: Partial<ReviewSettings>) => void; now: number }) {
  const syncAll = useAction()
  const syncButton = list.length > 0 && (
    <Button className="ml-auto" data-testid="sync-all" disabled={syncAll.busy} onClick={() => { syncAll.run(() => api.skillReview.syncSources()).catch(() => undefined) }}>
      {syncAll.busy ? 'Syncing' : 'Sync all'}
    </Button>
  )
  return (
    <Block title="Skill sources" testId="skill-sources" aside={syncButton}>
      <Lead>
        Pull skills from a git repository. Mishu keeps its own clone, only fast-forwards it, and never commits or pushes. Your own git and its credentials sign in, so Mishu stores no token. A review never edits these skills.
      </Lead>
      <AddSourceForm api={api} />
      {syncAll.error !== null && <Problem>{syncAll.error}</Problem>}
      {settings !== null && (
        <Row title="Sync every" hint="Hours between automatic fetches. 0 syncs only when you press Sync, and when Mishu starts.">
          <div className="flex flex-none items-center gap-2 text-[13px] text-muted-foreground">
            <NumberField label="Sync every N hours" value={settings.sourceSyncHours} min={0} max={MAX_SYNC_HOURS} onCommit={(sourceSyncHours) => { update({ sourceSyncHours }) }} />
            <span className="text-xs text-muted-foreground">hours</span>
          </div>
        </Row>
      )}
      {list.length === 0 ? (
        <Empty>No sources yet.</Empty>
      ) : (
        <div className="mt-3 flex flex-col gap-2.5">
          {list.map((source) => <SourceCard key={source.name} source={source} now={now} api={api} />)}
        </div>
      )}
    </Block>
  )
}
