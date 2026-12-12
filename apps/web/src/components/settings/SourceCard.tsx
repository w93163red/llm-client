import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import type { Api } from '../../api/client.ts'
import type { SourceRow, SourceStatus } from '../../api/skill-review.ts'
import { cn } from '../../lib/utils.ts'
import { Button } from '../Fields.tsx'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '../ui/alert-dialog.tsx'
import { Badge } from '../ui/badge.tsx'
import { Card } from '../ui/card.tsx'
import { MONO_PATH, Problem } from './Controls.tsx'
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

const CONFIRM: Readonly<Record<'reset' | 'remove', { readonly title: string; readonly say: (name: string) => string; readonly go: string }>> = {
  reset: { title: 'Reset to remote', say: (name) => `Reset ${name} to the remote? Local changes in Mishu's own clone are discarded. Your remote is not touched.`, go: 'Reset now' },
  remove: { title: 'Remove source', say: (name) => `Remove ${name}? Its skills are unlinked and Mishu's own clone is deleted. The remote repository is never touched.`, go: 'Remove now' },
}

const DOT = 'before:size-1.5 before:rounded-full before:bg-muted-foreground before:content-[""] data-[status=current]:before:bg-(--success) data-[status=behind]:before:bg-(--business) data-[status=ahead]:before:bg-(--business) data-[status=diverged]:before:bg-(--warn) data-[status=dirty]:before:bg-(--warn) data-[status=missing]:before:bg-destructive data-[status=unreadable]:before:bg-destructive'

const GROUP = 'flex min-w-0 flex-col gap-1 text-xs/[18px]'
const GROUP_TITLE = 'font-medium text-muted-foreground'
const ROW = 'flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5'
const TOOL = 'font-mono text-xs/[18px] text-foreground [overflow-wrap:anywhere]'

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
  const failure = action.error === null ? null : <Problem className="mt-0">{action.error}</Problem>
  return (
    <Card size="sm" className="min-w-0 gap-2.5 rounded-(--r-xl) px-4 py-3.5 shadow-none" data-testid="source-card" data-source={source.name} data-status={source.status}>
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="min-w-0 text-sm/[22px] font-medium [overflow-wrap:anywhere]">{source.name}</span>
        <Badge variant="secondary" className={cn('gap-1.5 text-[11px]/[17px]', DOT)} data-testid="source-status" data-status={source.status}>{statusText(source)}</Badge>
        <span className="ml-auto flex-none text-xs/[18px] text-muted-foreground tabular-nums" data-testid="source-fetched" title={source.lastFetchAt ?? undefined}>
          {source.lastFetchAt === null ? 'Never fetched' : `Fetched ${formatAgo(source.lastFetchAt, now)}`}
        </span>
      </div>
      <div className={MONO_PATH} data-testid="source-url">{source.url}</div>
      <div className="flex flex-wrap gap-x-[18px] gap-y-0.5 text-xs/[18px] text-muted-foreground [&_code]:font-mono [&_code]:text-foreground">
        <span>Branch <code data-testid="source-branch">{branch}</code></span>
        <span>Commit <code data-testid="source-commit">{source.commit === null ? 'none' : source.commit.slice(0, SHORT_COMMIT)}</code></span>
        <span>Folder <code>{source.subfolder}/</code></span>
      </div>
      {note !== undefined && <div className="text-xs/[18px] text-muted-foreground" data-testid="source-note">{note}</div>}
      {source.error !== null && <div className="rounded-(--r-md) bg-destructive/10 px-3 py-2 text-xs/[18px] text-destructive [overflow-wrap:anywhere]" data-testid="source-error">{source.error}</div>}

      <div className={GROUP}>
        <div className={GROUP_TITLE}>Skills</div>
        {source.skills.length === 0 && <div className="text-muted-foreground">No skills found.</div>}
        {source.skills.map((skill) => (
          <div key={skill.name} className={ROW} data-testid="source-skill" data-skill={skill.name} data-state={skill.conflict === null ? 'linked' : 'conflict'}>
            <span className={TOOL}>{skill.name}</span>
            {skill.conflict === null ? (
              <span className="text-muted-foreground">{skill.linked ? 'linked' : 'not linked'}</span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-muted-foreground [overflow-wrap:anywhere] [&_svg]:size-3 [&_svg]:text-(--warn)"><TriangleAlert aria-hidden />{skill.conflict}</span>
            )}
          </div>
        ))}
        {source.skipped.map((skipped) => (
          <div key={skipped.folder} className={ROW} data-testid="source-skipped">
            <span className={TOOL}>{skipped.folder}</span>
            <span className="text-muted-foreground">skipped, {skipped.why}</span>
          </div>
        ))}
      </div>

      {source.requirements.length > 0 && (
        <div className={GROUP}>
          <div className={GROUP_TITLE}>Tools these skills need on your PATH</div>
          {source.requirements.map((requirement) => (
            <div key={requirement.tool} className={cn(ROW, !requirement.found && '[&_.tool]:font-semibold')} data-testid="source-requirement" data-tool={requirement.tool} data-found={requirement.found}>
              <span className={cn(TOOL, 'tool')}>{requirement.tool}</span>
              {requirement.found ? <span className="text-muted-foreground">found</span> : <Badge variant="destructive" className="h-auto py-0 text-[11px]/[17px]">missing</Badge>}
              <span className="text-muted-foreground">{requirement.found && requirement.path !== null ? `${requirement.path}, ` : ''}needed by {requirement.needs.join(', ')}</span>
            </div>
          ))}
          {missing && <div className="text-muted-foreground">Mishu never installs tools. Install the missing ones yourself.</div>}
        </div>
      )}

      {asking === null && failure}
      <div className="flex items-center gap-2">
        <Button aria-label={`Sync ${source.name}`} disabled={action.busy || source.syncing} onClick={() => { action.run(() => api.skillReview.syncSource(source.name)).catch(() => undefined) }}>
          {action.busy || source.syncing ? 'Syncing' : 'Sync'}
        </Button>
        {RESETTABLE.includes(source.status) && (
          <Button aria-label={`Reset ${source.name} to remote`} onClick={() => { setAsking('reset') }}>Reset to remote</Button>
        )}
        <Button className="ml-auto" aria-label={`Remove ${source.name}`} onClick={() => { setAsking('remove') }}>Remove</Button>
      </div>

      <AlertDialog open={asking !== null} onOpenChange={(open) => { if (!open && !action.busy) setAsking(null) }}>
        <AlertDialogContent data-testid="source-confirm">
          {asking !== null && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{CONFIRM[asking].title}</AlertDialogTitle>
                <AlertDialogDescription>{CONFIRM[asking].say(source.name)}</AlertDialogDescription>
              </AlertDialogHeader>
              {failure}
              <AlertDialogFooter>
                <AlertDialogCancel size="sm" className="rounded-(--r-sm) px-2.5 text-xs font-medium" disabled={action.busy}>Cancel</AlertDialogCancel>
                <Button tone="primary" disabled={action.busy} onClick={() => { confirm(asking) }}>{CONFIRM[asking].go}</Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
