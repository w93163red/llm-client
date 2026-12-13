import { FilePenLine, FilePlus, Minus, MessageSquareText } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { AgentId, supportsFork } from '@mishu/protocol'
import type { AgentSkillFolders, OutcomeKind, ReviewLogEntry, ReviewSettings, SkillRow } from '../../api/skill-review.ts'
import { reviewLine } from '../../conversation/reviews.ts'
import { cn } from '../../lib/utils.ts'
import { useApi } from '../../state/api-context.tsx'
import { SkillLink } from '../../state/skills-page.tsx'
import { AgentTile } from '../AgentTile.tsx'
import { Button } from '../Fields.tsx'
import { Badge } from '../ui/badge.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../ui/collapsible.tsx'
import { Item, ItemContent, ItemMedia } from '../ui/item.tsx'
import { Textarea } from '../ui/textarea.tsx'
import { AdoptBlock, SnapshotList } from './AdoptedSkills.tsx'
import { Block, Empty, Lead, MONO_PATH, NumberField, Panel, PageHead, PluginSource, Problem, Row, Segmented, Switch, TextField } from './Controls.tsx'
import type { SectionProps } from './sections.ts'
import { SkillSources } from './SkillSources.tsx'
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

const LINK = 'text-xs/[18px] font-medium whitespace-nowrap text-(--link) no-underline hover:underline'
const SKILL_NAME = 'overflow-hidden font-mono text-xs/5 text-ellipsis whitespace-nowrap text-foreground no-underline hover:underline'
const MUTED = 'text-muted-foreground'

function AgentFolders({ agents, publishTo }: { agents: readonly AgentSkillFolders[]; publishTo: readonly string[] }) {
  return (
    <div className="mt-1.5 flex flex-col gap-2.5">
      {agents.map(({ agent, label, reads }) => {
        const id = AgentId.safeParse(agent)
        const published = reads.some((folder) => publishTo.includes(folder))
        return (
          <div key={agent} className="flex min-w-0 flex-col gap-0.5" data-testid="agent-folder" data-agent={agent} data-published={String(published)}>
            <div className="flex items-center gap-1.5 text-[13px]/5 text-foreground">
              {id.success && <AgentTile agent={id.data} size="sm" />}
              {label}
              <Badge variant={published ? 'secondary' : 'outline'} className="text-[11px]/[17px] text-muted-foreground">{published ? 'Published' : 'Not published'}</Badge>
            </div>
            {reads.map((folder) => (
              <div key={folder} className={cn(MONO_PATH, !publishTo.includes(folder) && 'opacity-70')}>{folder}</div>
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
            {!canFork && <span className="text-(--warn-label)"> {FORK_UNSUPPORTED}</span>}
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
    <div className="overflow-hidden rounded-(--r-lg) bg-muted">
      <div className="flex items-center gap-2 pt-2.5 pr-2.5 pb-1 pl-4 text-xs text-muted-foreground">
        <MessageSquareText width={14} height={14} aria-hidden />
        Review prompt
        {draft === null && (
          <Button className="ml-auto" onClick={() => { setDraft(prompt) }}>Edit prompt</Button>
        )}
      </div>
      {draft === null ? (
        <pre className="scroll m-0 max-h-32 overflow-auto px-4 pt-1 pb-3.5 font-mono text-[11.5px]/[18px] whitespace-pre-wrap text-muted-foreground">{prompt}</pre>
      ) : (
        <>
          <Textarea className="field-sizing-fixed mx-4 mt-1 mb-2 block h-[220px] w-[calc(100%-32px)] resize-y rounded-(--r-md) bg-background px-2.5 py-2 font-mono text-[11.5px]/[18px] md:text-[11.5px]/[18px]" aria-label="Review prompt" value={draft} onChange={(event) => { setDraft(event.target.value) }} />
          <div className="flex gap-2 px-4 pb-3">
            <Button
              tone="primary"
              disabled={draft.trim() === '' || draft === prompt}
              onClick={() => {
                save(draft)
                setDraft(null)
              }}
            >
              Save prompt
            </Button>
            <Button onClick={() => { setDraft(null) }}>Cancel</Button>
          </div>
        </>
      )}
    </div>
  )
}

function ReviewEntry({ entry, now }: { entry: ReviewLogEntry; now: number }) {
  const Icon = KIND_ICONS[entry.outcome.kind]
  const { prefix, skills } = reviewLine(entry)
  const none = skills.length === 0
  const agent = AgentId.safeParse(entry.agent)
  return (
    <Item size="xs" className="grid grid-cols-[20px_minmax(0,1fr)_auto] gap-2.5 rounded-none border-0 border-b px-2 py-2 last:border-b-0" data-testid="review-entry">
      <ItemMedia className={cn('size-5 rounded-md bg-muted text-muted-foreground [&_svg]:size-3', none && 'bg-transparent ring-1 ring-border')}><Icon aria-hidden /></ItemMedia>
      <ItemContent className="min-w-0 gap-0">
        <div className={cn('flex min-w-0 items-center gap-1.5 text-[13px]/5', none && MUTED)}>
          <span data-testid="review-line">
            {prefix.replace(/^Skill review: /, '')}
            {skills.map((skill, index) => (
              <span key={skill}>
                {index > 0 && ', '}
                <SkillLink skill={skill} className={SKILL_NAME} />
              </span>
            ))}
          </span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-xs/[18px] whitespace-nowrap text-muted-foreground [&>span:last-child]:overflow-hidden [&>span:last-child]:text-ellipsis">
          {agent.success && <AgentTile agent={agent.data} size="sm" />}
          <span>{entry.title}, after {String(entry.toolCalls)} tool calls, {entry.style === 'inline' ? 'inline' : 'background'}</span>
        </div>
      </ItemContent>
      <div className="flex flex-col items-end gap-px">
        <span className="text-[11px]/4 text-muted-foreground tabular-nums">{formatWhen(entry.at, now)}</span>
        <a className={LINK} href={`#/sessions/${encodeURIComponent(entry.session)}`}>Open session</a>
      </div>
    </Item>
  )
}

function ReviewList({ entries, now }: { entries: readonly ReviewLogEntry[]; now: number }) {
  const [all, setAll] = useState(false)
  const newestFirst = [...entries].reverse()
  const more = newestFirst.slice(SHOWN_REVIEWS)
  const toggle = entries.length > SHOWN_REVIEWS && (
    <CollapsibleTrigger className={cn(LINK, 'ml-auto cursor-pointer')}>
      {all ? 'Show fewer' : `Show all ${String(entries.length)}`}
    </CollapsibleTrigger>
  )
  return (
    <Collapsible open={all} onOpenChange={setAll}>
      <Block title="Recent reviews" testId="review-log" aside={toggle}>
        {entries.length === 0 ? (
          <Empty>No reviews yet.</Empty>
        ) : (
          <Panel>
            {newestFirst.slice(0, SHOWN_REVIEWS).map((entry) => <ReviewEntry key={entry.id} entry={entry} now={now} />)}
            <CollapsibleContent>
              {more.map((entry) => <ReviewEntry key={entry.id} entry={entry} now={now} />)}
            </CollapsibleContent>
          </Panel>
        )}
      </Block>
    </Collapsible>
  )
}

function autoUpdateReason(skill: SkillRow): string | undefined {
  if (skill.ownerFrom === 'source') return `Pulled from the source ${skill.source ?? ''}, so a review never edits it.`
  return skill.ownerFrom === 'user-registry' ? 'Set in your ownership registry.' : undefined
}

const COLUMNS = 'grid grid-cols-[minmax(0,1.55fr)_64px_92px_minmax(0,1.15fr)] gap-0'
const CELL = 'flex min-w-0 items-center gap-1.5 border-b px-2 py-[7px]'
const SKILL_NOTE = 'text-[11px]/4 text-muted-foreground tabular-nums'

function SkillTable({ skills, focus, toggle, release, now }: { skills: readonly SkillRow[]; focus: string | null; toggle: (name: string, next: boolean) => void; release: (name: string) => void; now: number }) {
  const focused = useRef<HTMLDivElement>(null)
  const count = skills.length
  useEffect(() => {
    if (focus !== null && count > 0) focused.current?.scrollIntoView({ block: 'center' })
  }, [focus, count])
  return (
    <Block title="Who owns each skill" id="skill-owners">
      <Lead>
        Reviews patch agent-owned skills freely. Yours stay read-only unless you turn on auto-update. A skill that is not listed counts as yours. A skill your own registry lists keeps the owner and auto-update set there.
      </Lead>
      {count === 0 ? (
        <Empty>No skills in the library yet.</Empty>
      ) : (
        <Panel className="gap-0 px-1.5 py-0.5 text-[13px]/5">
          <div role="table" aria-label="Skills">
            <div role="row" className={COLUMNS}>
              {['Skill', 'Owner', 'Auto-update', 'Last change'].map((title) => (
                <div key={title} role="columnheader" className={cn(CELL, 'text-xs/[18px] font-normal text-muted-foreground')}>{title}</div>
              ))}
            </div>
            {skills.map((skill) => (
              <Item key={skill.name} size="xs" role="row" className={cn(COLUMNS, 'items-stretch rounded-none border-0 p-0 data-[focused=true]:bg-(--business-tertiary) [&:last-child>div]:border-b-0')} data-testid="skill-row" data-skill={skill.name} data-focused={skill.name === focus}>
                <div role="cell" ref={skill.name === focus ? focused : undefined} className={CELL}>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="min-w-0 overflow-hidden font-mono text-xs/5 text-ellipsis whitespace-nowrap">{skill.name}</span>
                    {skill.source !== null && (
                      <div className={SKILL_NOTE} data-testid="skill-source">source: {skill.source}. Pulled from git, so a review never edits it.</div>
                    )}
                    {skill.adoptedFrom !== null && skill.source === null && (
                      <div className={cn(SKILL_NOTE, MONO_PATH)} data-testid="skill-adopted">
                        Adopted from {skill.adoptedFrom}
                        <button type="button" className={cn(LINK, 'ml-2 cursor-pointer bg-transparent p-0')} aria-label={`Stop using ${skill.name}`} onClick={() => { release(skill.name) }}>Stop using</button>
                      </div>
                    )}
                    {skill.ownerFrom === 'user-registry' && <div className={SKILL_NOTE} data-testid="skill-registry">Set in your registry</div>}
                    {skill.blockedIn.map((folder) => (
                      <div key={folder} className={cn(SKILL_NOTE, MONO_PATH)} data-testid="skill-blocked">Not loaded from {folder}: a skill of yours has this name.</div>
                    ))}
                    {skill.unreadableIn.map((folder) => (
                      <div key={folder} className={cn(SKILL_NOTE, MONO_PATH)} data-testid="skill-unreadable">Could not read {folder}: it may or may not load this skill.</div>
                    ))}
                  </div>
                </div>
                <div role="cell" className={CELL}>
                  <Badge variant={skill.owner === 'agent' ? 'secondary' : 'outline'} className="text-[11px]/[17px] text-muted-foreground">{skill.owner === 'agent' ? 'Agent' : 'You'}</Badge>
                </div>
                <div role="cell" className={CELL}>
                  {skill.owner === 'agent' ? (
                    <span className={MUTED}>Always</span>
                  ) : (
                    <Switch size="sm" checked={skill.autoUpdate} label={`Auto-update ${skill.name}`} disabled={skill.ownerFrom !== 'mishu'} title={autoUpdateReason(skill)} onChange={(next) => { toggle(skill.name, next) }} />
                  )}
                </div>
                <div role="cell" className={CELL}>
                  <div className="min-w-0 text-[13px]/[18px]">
                    {skill.lastChange === null ? (
                      <div className={cn('overflow-hidden text-ellipsis whitespace-nowrap', MUTED)}>{skill.source === null ? 'Edited by you' : 'Updated by Sync'}</div>
                    ) : (
                      <>
                        <div className="overflow-hidden text-ellipsis whitespace-nowrap">{skill.lastChange.summary}</div>
                        <div className={SKILL_NOTE}>{formatWhen(skill.lastChange.at, now)}</div>
                      </>
                    )}
                  </div>
                </div>
              </Item>
            ))}
          </div>
        </Panel>
      )}
    </Block>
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
      <PageHead title="Skills" lead="Skills are instructions an agent loads when a task matches. Reviews keep the library up to date from what happens in your sessions." />

      <Block title="Self-improvement" aside={<PluginSource plugin={entry.plugin} />}>
        {error !== null && <Problem>{error}</Problem>}
        {settings === null ? (
          <Empty>{frame === null ? 'The skill-review plugin is not running. Turn it on in Plugins.' : error === null ? 'Loading settings' : 'Settings could not be loaded.'}</Empty>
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
              <div className="flex flex-none items-center gap-2 text-[13px] text-muted-foreground">
                <NumberField label="Tool calls before a review" value={settings.threshold} min={1} max={10_000} onCommit={(threshold) => { update({ threshold }) }} />
                <span className="text-xs text-muted-foreground">tool calls</span>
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
              <div className="flex flex-none flex-wrap items-center gap-2 self-start text-[13px] text-muted-foreground">
                <span className="text-xs text-muted-foreground">SKILL.md body</span>
                <NumberField wide label="SKILL.md body limit" value={settings.bodyLimit} min={1000} max={1_000_000} onCommit={(bodyLimit) => { update({ bodyLimit }) }} />
                <span className="ml-3 text-xs text-muted-foreground">Each references file</span>
                <NumberField wide label="References file limit" value={settings.refsLimit} min={1000} max={1_000_000} onCommit={(refsLimit) => { update({ refsLimit }) }} />
                <span className="text-xs text-muted-foreground">characters</span>
              </div>
            </Row>
            <Row stack title="Your ownership registry" hint="A JSON file of skill owners. A skill listed there keeps the owner and auto-update you set in it, and wins over the switch below. It is read again at every review and never written. Leave it empty to use only the switches here.">
              <TextField value={settings.userRegistry} label="Ownership registry path" placeholder="/Users/you/.claude/state/skill-provenance.json" absolute onCommit={(userRegistry) => { update({ userRegistry }) }} />
            </Row>
            <Row stack title="Skill for writing papers" hint="When a session edits .tex or .bib files, or uses this skill, the review saves a correction of your prose as an edit to it. Leave it empty to turn that off.">
              <TextField value={settings.writingSkill} label="Writing skill name" placeholder="paper-writing" onCommit={(writingSkill) => { update({ writingSkill }) }} />
            </Row>
            <Row stack title="Skill library" hint="Reviews write only to this folder.">
              <div className={MONO_PATH} data-testid="library-path">{settings.library}</div>
            </Row>
            <Row stack title="Loaded by agents from" hint="Each library skill is linked into these folders. Below, the folders each agent reads. Claude Code, Codex, OpenCode and Pi load them when a session starts. A skill of yours with the same name stays where it is.">
              {settings.publishTo.length === 0 ? (
                <div className={MUTED}>No folders. Agents do not see the library.</div>
              ) : (
                settings.publishTo.map((folder) => <div key={folder} className={MONO_PATH} data-testid="publish-path">{folder}</div>)
              )}
              {frame !== null && frame !== undefined && <AgentFolders agents={frame.agentFolders} publishTo={settings.publishTo} />}
            </Row>
            <div className="py-3.5">
              <PromptRow prompt={settings.prompt} save={(prompt) => { update({ prompt }) }} />
            </div>
          </>
        )}
      </Block>

      {streamProblem !== null && <div className="mt-3 text-xs text-muted-foreground" role="status">Could not refresh. Showing what was loaded last.</div>}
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
