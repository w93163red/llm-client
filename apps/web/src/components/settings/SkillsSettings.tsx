import { FilePenLine, FilePlus, Minus, MessageSquareText, Puzzle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { AgentId, supportsFork } from '@mishu/protocol'
import type { AgentSkillFolders, OutcomeKind, ReviewLogEntry, ReviewSettings, SkillRow } from '../../api/skill-review.ts'
import { reviewLine } from '../../conversation/reviews.ts'
import { cx } from '../../lib/cx.ts'
import { useApi } from '../../state/api-context.tsx'
import { SkillLink } from '../../state/skills-page.tsx'
import { AgentTile } from '../AgentTile.tsx'
import { AdoptBlock, SnapshotList } from './AdoptedSkills.tsx'
import { NumberField, Row, Segmented, Switch, TextField } from './Controls.tsx'
import type { SectionProps } from './sections.ts'
import { SkillSources } from './SkillSources.tsx'
import styles from './Settings.module.css'
import { useSkillReviewSettings } from './useSkillReviewSettings.ts'
import { formatWhen } from './when.ts'

const CLOCK_TICK_MS = 3000
const SHOWN_REVIEWS = 5

const KIND_ICONS: Record<OutcomeKind, LucideIcon> = {
  saved: FilePlus,
  patched: FilePenLine,
  proposed: MessageSquareText,
  blocked: MessageSquareText,
  nothing: Minus,
  cancelled: Minus,
  failed: Minus,
}

const FORK_UNSUPPORTED = 'None of the installed agents reports session fork support, so a fork review is not available.'

function useForkSupport(): boolean | null {
  const api = useApi()
  const [supported, setSupported] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    api.listAgents().then(
      (agents) => { if (live) setSupported(agents.some((agent) => agent.installed && supportsFork(agent.capabilities))) },
      () => { if (live) setSupported(false) },
    )
    return () => { live = false }
  }, [api])
  return supported
}

function AgentFolders({ agents, publishTo }: { agents: readonly AgentSkillFolders[]; publishTo: readonly string[] }) {
  return (
    <div className={styles['agentFolders']}>
      {agents.map(({ agent, label, reads }) => {
        const id = AgentId.safeParse(agent)
        const published = reads.some((folder) => publishTo.includes(folder))
        return (
          <div key={agent} className={styles['agentFolder']} data-testid="agent-folder" data-agent={agent} data-published={String(published)}>
            <div className={styles['agentName']}>
              {id.success && <AgentTile agent={id.data} size="sm" />}
              {label}
              <span className={cx(styles['tag'], published ? styles['tagNeutral'] : styles['tagOutline'])}>{published ? 'Published' : 'Not published'}</span>
            </div>
            {reads.map((folder) => (
              <div key={folder} className={cx(styles['path'], publishTo.includes(folder) ? undefined : styles['muted'])}>{folder}</div>
            ))}
          </div>
        )
      })}
    </div>
  )
}

function RunStyleRow({ settings, canFork, update }: { settings: ReviewSettings; canFork: boolean; update: (patch: Partial<ReviewSettings>) => void }) {
  return (
    <>
      <Row
        title="Run the review"
        hint={
          <>
            {settings.style === 'fork'
              ? 'In a fork of the session. Your transcript stays clean, and a new message from you cancels the review.'
              : 'In the session itself. The review turn shows in the transcript.'}
            {!canFork && <span className={styles['reason']}> {FORK_UNSUPPORTED}</span>}
          </>
        }
      >
        <Segmented
          label="Run the review"
          value={settings.style}
          choices={[
            { value: 'inline', label: 'Inline' },
            { value: 'fork', label: 'Background fork', disabled: !canFork && settings.style !== 'fork' },
          ]}
          onChange={(style) => { update({ style }) }}
        />
      </Row>
      {settings.style === 'fork' && (
        <Row sub title="Wait until idle" hint="Queues reviews while any agent works. After 30 minutes a review runs anyway.">
          <Switch checked={settings.waitUntilIdle} label="Wait until idle" onChange={(waitUntilIdle) => { update({ waitUntilIdle }) }} />
        </Row>
      )}
    </>
  )
}

function PromptRow({ prompt, save }: { prompt: string; save: (next: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <div className={styles['prompt']}>
      <div className={styles['promptHead']}>
        <MessageSquareText width={14} height={14} aria-hidden />
        Review prompt
        {draft === null && (
          <button type="button" className={styles['btn']} onClick={() => { setDraft(prompt) }}>Edit prompt</button>
        )}
      </div>
      {draft === null ? (
        <pre className={cx(styles['promptText'], 'scroll')}>{prompt}</pre>
      ) : (
        <>
          <textarea className={styles['promptEdit']} aria-label="Review prompt" value={draft} onChange={(event) => { setDraft(event.target.value) }} />
          <div className={styles['promptActions']}>
            <button
              type="button"
              className={cx(styles['btn'], styles['primary'])}
              disabled={draft.trim() === '' || draft === prompt}
              onClick={() => {
                save(draft)
                setDraft(null)
              }}
            >
              Save prompt
            </button>
            <button type="button" className={styles['btn']} onClick={() => { setDraft(null) }}>Cancel</button>
          </div>
        </>
      )}
    </div>
  )
}

function ReviewList({ entries, now }: { entries: readonly ReviewLogEntry[]; now: number }) {
  const [all, setAll] = useState(false)
  const newestFirst = [...entries].reverse()
  const shown = all ? newestFirst : newestFirst.slice(0, SHOWN_REVIEWS)
  return (
    <div className={styles['blk']} data-testid="review-log">
      <div className={styles['head']}>
        <span className={styles['blkTitle']}>Recent reviews</span>
        {entries.length > SHOWN_REVIEWS && (
          <button type="button" className={cx(styles['link'], styles['headLink'])} onClick={() => { setAll(!all) }}>
            {all ? 'Show fewer' : `Show all ${String(entries.length)}`}
          </button>
        )}
      </div>
      {entries.length === 0 ? (
        <div className={styles['empty']}>No reviews yet.</div>
      ) : (
        <div className={styles['card']}>
          {shown.map((entry) => {
            const Icon = KIND_ICONS[entry.outcome.kind]
            const { prefix, skills } = reviewLine(entry)
            const none = skills.length === 0
            const agent = AgentId.safeParse(entry.agent)
            return (
              <div key={entry.id} className={styles['rv']} data-testid="review-entry">
                <span className={cx(styles['rvIcon'], none && styles['rvNone'])}><Icon aria-hidden /></span>
                <div style={{ minWidth: 0 }}>
                  <div className={cx(styles['rvL1'], none && styles['muted'])}>
                    <span data-testid="review-line">
                      {prefix.replace(/^Skill review: /, '')}
                      {skills.map((skill, index) => (
                        <span key={skill}>
                          {index > 0 && ', '}
                          <SkillLink skill={skill} className={styles['nm']} />
                        </span>
                      ))}
                    </span>
                  </div>
                  <div className={styles['rvL2']}>
                    {agent.success && <AgentTile agent={agent.data} size="sm" />}
                    <span>{entry.title}, after {String(entry.toolCalls)} tool calls, {entry.style === 'inline' ? 'inline' : 'background'}</span>
                  </div>
                </div>
                <div className={styles['rvEnd']}>
                  <span className={styles['tm']}>{formatWhen(entry.at, now)}</span>
                  <a className={styles['link']} href={`#/sessions/${encodeURIComponent(entry.session)}`}>Open session</a>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function autoUpdateReason(skill: SkillRow): string | undefined {
  if (skill.ownerFrom === 'source') return `Pulled from the source ${skill.source ?? ''}, so a review never edits it.`
  return skill.ownerFrom === 'user-registry' ? 'Set in your ownership registry.' : undefined
}

function SkillTable({ skills, focus, toggle, release, now }: { skills: readonly SkillRow[]; focus: string | null; toggle: (name: string, next: boolean) => void; release: (name: string) => void; now: number }) {
  const focused = useRef<HTMLDivElement>(null)
  const count = skills.length
  useEffect(() => {
    if (focus !== null && count > 0) focused.current?.scrollIntoView({ block: 'center' })
  }, [focus, count])
  return (
    <div className={styles['blk']} id="skill-owners">
      <div className={styles['head']}>
        <span className={styles['blkTitle']}>Who owns each skill</span>
      </div>
      <div className={cx(styles['lead'], styles['d'])} style={{ marginTop: 8 }}>
        Reviews patch agent-owned skills freely. Yours stay read-only unless you turn on auto-update. A skill that is not listed counts as yours. A skill your own registry lists keeps the owner and auto-update set there.
      </div>
      {count === 0 ? (
        <div className={styles['empty']}>No skills in the library yet.</div>
      ) : (
        <div className={styles['tbl']} role="table" aria-label="Skills">
          <div role="row" className={styles['rowGroup']}>
            <div role="columnheader" className={styles['th']}>Skill</div>
            <div role="columnheader" className={styles['th']}>Owner</div>
            <div role="columnheader" className={styles['th']}>Auto-update</div>
            <div role="columnheader" className={styles['th']}>Last change</div>
          </div>
          {skills.map((skill) => (
            <div key={skill.name} role="row" className={styles['rowGroup']} data-testid="skill-row" data-skill={skill.name} data-focused={skill.name === focus}>
              <div role="cell" ref={skill.name === focus ? focused : undefined} className={styles['td']}>
                <div className={styles['nameCell']}>
                  <span className={styles['mono']}>{skill.name}</span>
                  {skill.source !== null && (
                    <div className={styles['when']} data-testid="skill-source">source: {skill.source}. Pulled from git, so a review never edits it.</div>
                  )}
                  {skill.adoptedFrom !== null && skill.source === null && (
                    <div className={cx(styles['when'], styles['path'])} data-testid="skill-adopted">
                      Adopted from {skill.adoptedFrom}
                      <button type="button" className={cx(styles['link'], styles['inlineLink'])} aria-label={`Stop using ${skill.name}`} onClick={() => { release(skill.name) }}>Stop using</button>
                    </div>
                  )}
                  {skill.ownerFrom === 'user-registry' && <div className={styles['when']} data-testid="skill-registry">Set in your registry</div>}
                  {skill.blockedIn.map((folder) => (
                    <div key={folder} className={cx(styles['when'], styles['path'])} data-testid="skill-blocked">Not loaded from {folder}: a skill of yours has this name.</div>
                  ))}
                  {skill.unreadableIn.map((folder) => (
                    <div key={folder} className={cx(styles['when'], styles['path'])} data-testid="skill-unreadable">Could not read {folder}: it may or may not load this skill.</div>
                  ))}
                </div>
              </div>
              <div role="cell" className={styles['td']}>
                <span className={cx(styles['tag'], skill.owner === 'agent' ? styles['tagNeutral'] : styles['tagOutline'])}>{skill.owner === 'agent' ? 'Agent' : 'You'}</span>
              </div>
              <div role="cell" className={styles['td']}>
                {skill.owner === 'agent' ? (
                  <span className={styles['muted']}>Always</span>
                ) : (
                  <Switch checked={skill.autoUpdate} label={`Auto-update ${skill.name}`} disabled={skill.ownerFrom !== 'mishu'} title={autoUpdateReason(skill)} onChange={(next) => { toggle(skill.name, next) }} />
                )}
              </div>
              <div role="cell" className={styles['td']}>
                <div className={styles['lc']}>
                  {skill.lastChange === null ? (
                    <div className={cx(styles['ell'], styles['muted'])}>{skill.source === null ? 'Edited by you' : 'Updated by Sync'}</div>
                  ) : (
                    <>
                      <div className={styles['ell']}>{skill.lastChange.summary}</div>
                      <div className={styles['when']}>{formatWhen(skill.lastChange.at, now)}</div>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function SkillsSettings({ entry, focusSkill }: SectionProps) {
  const api = useApi()
  const { settings, frame, error, streamProblem, update } = useSkillReviewSettings(api)
  const canFork = useForkSupport() ?? true
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => { setNow(Date.now()) }, CLOCK_TICK_MS)
    return () => { clearInterval(timer) }
  }, [])

  const toggle = (name: string, autoUpdate: boolean) => {
    api.skillReview.setAutoUpdate(name, autoUpdate).catch((failure: unknown) => { console.error('could not change auto-update', failure) })
  }
  const release = (name: string) => {
    api.skillReview.release(name).catch((failure: unknown) => { console.error('could not stop using the skill', failure) })
  }

  return (
    <section aria-label="Skills">
      <h2 className={styles['pageTitle']}>Skills</h2>
      <p className={styles['lead']}>Skills are instructions an agent loads when a task matches. Reviews keep the library up to date from what happens in your sessions.</p>

      <div className={styles['blk']}>
        <div className={styles['head']}>
          <span className={styles['blkTitle']}>Self-improvement</span>
          <span className={styles['src']}><Puzzle aria-hidden />{entry.plugin} plugin</span>
        </div>
        {error !== null && <div className={styles['error']} role="alert">{error}</div>}
        {settings === null ? (
          <div className={styles['empty']}>{frame === null ? 'The skill-review plugin is not running. Turn it on in Plugins.' : error === null ? 'Loading settings' : 'Settings could not be loaded.'}</div>
        ) : (
          <>
            <Row
              strong
              title="Review the skill library during sessions"
              hint="After a stretch of work, the agent checks whether a correction or a new technique belongs in a skill, and writes it. The app counts tool calls itself, so this works the same for every agent."
            >
              <Switch checked={settings.enabled} label="Review the skill library during sessions" onChange={(enabled) => { update({ enabled }) }} />
            </Row>
            <Row title="Start a review after" hint="Tool calls without a skill write, counted per session. A skill write or a review resets the count, and a review never runs twice in one turn.">
              <div className={styles['ctl']}>
                <NumberField label="Tool calls before a review" value={settings.threshold} min={1} max={10_000} onCommit={(threshold) => { update({ threshold }) }} />
                <span className={styles['unit']}>tool calls</span>
              </div>
            </Row>
            <RunStyleRow settings={settings} canFork={canFork} update={update} />
            <Row title="Also review subagent sessions" hint="Sessions started by another session.">
              <Switch checked={settings.includeSubagents} label="Also review subagent sessions" onChange={(includeSubagents) => { update({ includeSubagents }) }} />
            </Row>
            <Row title="Skip non-interactive sessions" hint="Headless and scheduled runs.">
              <Switch checked={settings.skipNonInteractive} label="Skip non-interactive sessions" onChange={(skipNonInteractive) => { update({ skipNonInteractive }) }} />
            </Row>
            <Row stack title="Size limits" hint="A review cannot push a file past its limit. A file already over it can only shrink.">
              <div className={styles['ctl']} style={{ alignSelf: 'flex-start' }}>
                <span className={styles['unit']}>SKILL.md body</span>
                <NumberField wide label="SKILL.md body limit" value={settings.bodyLimit} min={1000} max={1_000_000} onCommit={(bodyLimit) => { update({ bodyLimit }) }} />
                <span className={styles['unit']} style={{ marginLeft: 12 }}>Each references file</span>
                <NumberField wide label="References file limit" value={settings.refsLimit} min={1000} max={1_000_000} onCommit={(refsLimit) => { update({ refsLimit }) }} />
                <span className={styles['unit']}>characters</span>
              </div>
            </Row>
            <Row stack title="Your ownership registry" hint="A JSON file of skill owners. A skill listed there keeps the owner and auto-update you set in it, and wins over the switch below. It is read again at every review and never written. Leave it empty to use only the switches here.">
              <TextField value={settings.userRegistry} label="Ownership registry path" placeholder="/Users/you/.claude/state/skill-provenance.json" absolute onCommit={(userRegistry) => { update({ userRegistry }) }} />
            </Row>
            <Row stack title="Skill for writing papers" hint="When a session edits .tex or .bib files, or uses this skill, the review saves a correction of your prose as an edit to it. Leave it empty to turn that off.">
              <TextField value={settings.writingSkill} label="Writing skill name" placeholder="paper-writing" onCommit={(writingSkill) => { update({ writingSkill }) }} />
            </Row>
            <Row stack title="Skill library" hint="Reviews write only to this folder.">
              <div className={styles['path']} data-testid="library-path">{settings.library}</div>
            </Row>
            <Row stack title="Loaded by agents from" hint="Each library skill is linked into these folders. Below, the folders each agent reads. Claude Code, Codex, OpenCode and Pi load them when a session starts. A skill of yours with the same name stays where it is.">
              {settings.publishTo.length === 0 ? (
                <div className={styles['muted']}>No folders. Agents do not see the library.</div>
              ) : (
                settings.publishTo.map((folder) => <div key={folder} className={styles['path']} data-testid="publish-path">{folder}</div>)
              )}
              {frame !== null && frame !== undefined && <AgentFolders agents={frame.agentFolders} publishTo={settings.publishTo} />}
            </Row>
            <div className={cx(styles['row'], styles['stack'])}>
              <PromptRow prompt={settings.prompt} save={(prompt) => { update({ prompt }) }} />
            </div>
          </>
        )}
      </div>

      {streamProblem !== null && <div className={styles['quiet']} role="status">Could not refresh. Showing what was loaded last.</div>}
      <ReviewList entries={frame?.log ?? []} now={now} />
      <SkillTable skills={frame?.skills ?? []} focus={focusSkill} toggle={toggle} release={release} now={now} />
      {frame !== null && frame !== undefined && (
        <>
          <SkillSources api={api} list={frame.sources} settings={settings} update={update} now={now} />
          <AdoptBlock api={api} />
          <SnapshotList snapshots={frame.snapshots} now={now} api={api} />
        </>
      )}
    </section>
  )
}
