import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import type { AgentId, PermissionOptionKind } from '@mishu/protocol'
import { diffsOf, summarizeTool } from '../conversation/derive.ts'
import type { PendingPermission, ToolBlock } from '../conversation/reducer.ts'
import { cx } from '../lib/cx.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { AgentTile } from './AgentTile.tsx'
import { DiffLines } from './DiffCard.tsx'
import { StateDot } from './StateDot.tsx'
import styles from './ApprovalCard.module.css'

const LABELS: Record<PermissionOptionKind, string> = {
  reject_once: 'Reject',
  reject_always: 'Always reject',
  allow_once: 'Allow once',
  allow_always: 'Always allow',
}

const KIND_ORDER: readonly PermissionOptionKind[] = ['reject_always', 'reject_once', 'allow_once', 'allow_always']
const PREVIEW_LINES = 8

export interface ApprovalCardProps {
  permission: PendingPermission
  tool: ToolBlock | undefined
  agent: AgentId
  modeLabel: string | undefined
  onAnswer: (kind: PermissionOptionKind) => Promise<void>
  onStop: () => void
}

function Heading({ title, path }: { title: string; path: string | null }) {
  if (path === null || !title.endsWith(path)) return <>{title}</>
  return (
    <>
      {title.slice(0, -path.length)}
      <span className={styles['path']}>{path}</span>
    </>
  )
}

export function ApprovalCard({ permission, tool, agent, modeLabel, onAnswer, onStop }: ApprovalCardProps) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const diff = tool === undefined ? undefined : diffsOf(tool)[0]
  const summary = tool === undefined ? null : summarizeTool(tool)
  const options = KIND_ORDER.flatMap((kind) => permission.options.filter((option) => option.kind === kind))

  const answer = async (kind: PermissionOptionKind) => {
    setBusy(true)
    setFailure(null)
    try {
      await onAnswer(kind)
    } catch {
      setFailure('The answer did not reach the agent. Try again.')
      setBusy(false)
    }
  }

  return (
    <div className={styles['approval']} role="alertdialog" aria-label="Permission request" data-testid="approval-card" data-request-id={permission.requestId}>
      <div className={styles['strip']}>
        <StateDot kind="warn" />
        Waiting for approval
        <span className={styles['who']}>
          <AgentTile agent={agent} />
          {AGENT_NAMES[agent]}
        </span>
      </div>
      <div className={styles['body']}>
        <div className={styles['head']}>
          <Heading title={permission.title} path={summary?.kind === 'path' ? summary.text : null} />
        </div>
        {diff !== undefined && (
          <>
            <div className={styles['sub']}>
              <span className={styles['add']}>{`+${String(diff.added)}`}</span> <span className={styles['del']}>{`−${String(diff.removed)}`}</span>
            </div>
            <div className={styles['diff']}>
              <DiffLines diff={diff} limit={PREVIEW_LINES} />
            </div>
          </>
        )}
      </div>
      {failure !== null && <div className={styles['failure']} role="alert">{failure}</div>}
      <div className={styles['foot']}>
        <span className={styles['note']}>
          {modeLabel !== undefined && (
            <>
              <ShieldCheck />
              {`${modeLabel} is on`}
            </>
          )}
        </span>
        <button type="button" className={cx(styles['btn'], styles['outline'])} data-testid="approval-stop" onClick={onStop}>
          Stop
        </button>
        {options.map((option) => (
          <button
            key={option.optionId}
            type="button"
            disabled={busy}
            className={cx(styles['btn'], option.kind === 'allow_always' ? styles['primary'] : styles['outline'], option.kind.startsWith('reject') && styles['danger'])}
            data-testid={`permission-${option.kind}`}
            onClick={() => void answer(option.kind)}
          >
            {LABELS[option.kind]}
          </button>
        ))}
      </div>
    </div>
  )
}
