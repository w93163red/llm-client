import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentInfo } from '@mishu/protocol'
import type { SlotEntryView } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import type { Api } from '../src/api/client.ts'
import type { SkillReviewFrame } from '../src/api/skill-review.ts'
import { SettingsDialog } from '../src/components/settings/SettingsDialog.tsx'
import { settingsPages, skillsPageId } from '../src/components/settings/sections.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { SkillsPageProvider } from '../src/state/skills-page.tsx'
import { Rail } from '../src/components/Rail.tsx'
import { railProps } from './fixtures.ts'

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

const SKILL_REVIEW: SlotEntryView = {
  plugin: 'skill-review',
  id: 'self-improvement',
  order: 20,
  payload: { title: 'Self-improvement', page: { id: 'skills', label: 'Skills', icon: 'book-open' } },
}

const agent = (id: 'claude' | 'codex', capabilities?: object) =>
  AgentInfo.parse({ id, command: id, args: [], envDropPatterns: [], strictMode: { via: 'session-mode', modeId: 'default' }, installed: true, ...(capabilities === undefined ? {} : { capabilities }) })

const frameOf = (api: Api): Promise<NonNullable<SkillReviewFrame>> =>
  new Promise((resolve, reject) => {
    const stop = api.skillReview.watch({
      onState: (frame) => {
        stop()
        if (frame === null) reject(new Error('the plugin is not running'))
        else resolve(frame)
      },
      onProblem: reject,
    })
  })

function open(api: Api, route: { page: string | null; skill: string | null } = { page: 'skills', skill: null }, entries: readonly SlotEntryView[] = [SKILL_REVIEW]) {
  return render(
    <ApiProvider api={api}>
      <SkillsPageProvider page={skillsPageId(entries)}>
        <SettingsDialog entries={entries} route={route} onClose={() => undefined} />
      </SkillsPageProvider>
    </ApiProvider>,
  )
}

describe('settings pages', () => {
  it('asks to close on Escape and on the Close button, and names the dialog Settings', async () => {
    const onClose = vi.fn<() => void>()
    render(
      <ApiProvider api={createMockApi()}>
        <SettingsDialog entries={[SKILL_REVIEW]} route={{ page: 'general', skill: null }} onClose={onClose} />
      </ApiProvider>,
    )
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(screen.getByTestId('settings'), { key: 'Escape' })
    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(2) })
  })

  it('puts Close in a bar above the scrolling page, never inside it or over it', () => {
    open(createMockApi())
    const dialog = screen.getByTestId('settings')
    const page = within(dialog).getByTestId('settings-page')
    const close = within(dialog).getByRole('button', { name: 'Close' })
    expect(page.contains(close)).toBe(false)
    expect(close.parentElement?.parentElement).toBe(page.parentElement)
    expect(close.compareDocumentPosition(page) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('lists only slot contributions that carry a page descriptor and a registered component', () => {
    const entries: SlotEntryView[] = [
      SKILL_REVIEW,
      { plugin: 'unknown', id: 'panel', order: 1, payload: { page: { id: 'x', label: 'X' } } },
      { plugin: 'skill-review', id: 'other', order: 2, payload: { page: { id: 'y', label: 'Y' } } },
      { plugin: 'agent-comms', id: 'bridge', order: 3, payload: {} },
    ]
    expect(settingsPages(entries).map((page) => [page.id, page.label])).toEqual([['general', 'General'], ['skills', 'Skills']])
  })

  it('names the skills page by what the plugin payload says, or null when no plugin offers one', () => {
    const renamed: SlotEntryView = { ...SKILL_REVIEW, payload: { page: { id: 'learning', label: 'Learning' } } }
    expect(skillsPageId([renamed])).toBe('learning')
    expect(skillsPageId([])).toBeNull()
  })

  it('links a skill under the page id the payload gives', async () => {
    const renamed: SlotEntryView = { ...SKILL_REVIEW, payload: { page: { id: 'learning', label: 'Learning' } } }
    open(createMockApi(), { page: 'learning', skill: null }, [renamed])
    expect((await screen.findAllByRole('link', { name: 'rebuild-app-from-spec-document' })).map((link) => link.getAttribute('href'))).toContain('#/settings/learning/rebuild-app-from-spec-document')
  })

  it('shows the Skills page in the nav, and only General when no plugin adds a page', async () => {
    const { unmount } = open(createMockApi())
    const nav = screen.getByRole('navigation', { name: 'Settings pages' })
    expect(within(nav).getByRole('link', { name: 'Skills' }).getAttribute('aria-current')).toBe('page')
    await screen.findByLabelText('Review the skill library during sessions')
    unmount()
    open(createMockApi(), { page: null, skill: null }, [])
    expect(within(screen.getByRole('navigation', { name: 'Settings pages' })).getAllByRole('link').map((link) => link.textContent)).toEqual(['General'])
    expect(screen.getByTestId('general-settings')).toBeTruthy()
  })
})

let fixtureFrame: NonNullable<SkillReviewFrame>

beforeEach(async () => {
  fixtureFrame = await frameOf(createMockApi())
})

describe('Skills page', () => {
  it('saves a changed threshold through the update route and shows it again after a reload', async () => {
    const api = createMockApi()
    const first = open(api)
    const threshold = await screen.findByLabelText('Tool calls before a review')
    expect((threshold as HTMLInputElement).value).toBe('15')
    fireEvent.change(threshold, { target: { value: '9' } })
    fireEvent.blur(threshold)
    await waitFor(async () => { expect((await frameOf(api)).settings.threshold).toBe(9) })
    first.unmount()

    open(api)
    expect((await screen.findByLabelText<HTMLInputElement>('Tool calls before a review')).value).toBe('9')
  })

  it('does not save a threshold outside 1 to 10000 and goes back to the stored value', async () => {
    const api = createMockApi()
    open(api)
    const threshold = await screen.findByLabelText<HTMLInputElement>('Tool calls before a review')
    fireEvent.change(threshold, { target: { value: '0' } })
    expect(threshold.getAttribute('aria-invalid')).toBe('true')
    fireEvent.blur(threshold)
    expect(threshold.value).toBe('15')
    fireEvent.change(threshold, { target: { value: '10001' } })
    expect(threshold.getAttribute('aria-invalid')).toBe('true')
    fireEvent.blur(threshold)
    expect(threshold.value).toBe('15')
    expect((await frameOf(api)).settings.threshold).toBe(15)
  })

  it('saves the switches and the run style, and shows Wait until idle only for a fork', async () => {
    const api = createMockApi()
    open(api)
    expect(screen.queryByLabelText('Wait until idle')).toBeNull()
    fireEvent.click(await screen.findByRole('switch', { name: 'Also review subagent sessions' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Review the skill library during sessions' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Background fork' }))
    await waitFor(async () => {
      expect((await frameOf(api)).settings).toMatchObject({ includeSubagents: true, enabled: false, style: 'fork' })
    })
    expect(screen.getByRole('switch', { name: 'Wait until idle' })).toBeTruthy()
  })

  it('disables Background fork and says why when no installed agent supports session fork', async () => {
    open({ ...createMockApi(), listAgents: () => Promise.resolve([agent('claude'), agent('codex', { sessionCapabilities: {} })]) })
    const fork = await screen.findByRole('radio', { name: 'Background fork' })
    await waitFor(() => { expect((fork as HTMLButtonElement).disabled).toBe(true) })
    expect(screen.getByText(/None of the installed agents reports session fork support/)).toBeTruthy()
  })

  it('allows Background fork when an installed agent supports it', async () => {
    open({ ...createMockApi(), listAgents: () => Promise.resolve([agent('claude', { sessionCapabilities: { fork: {} } })]) })
    const fork = await screen.findByRole('radio', { name: 'Background fork' })
    await waitFor(() => { expect(screen.queryByText(/None of the installed agents/)).toBeNull() })
    expect((fork as HTMLButtonElement).disabled).toBe(false)
  })

  it('lists skills with their owner, switches auto-update only for yours, and saves the switch', async () => {
    const api = createMockApi()
    open(api)
    const rows = await screen.findAllByTestId('skill-row')
    expect(rows.map((row) => row.getAttribute('data-skill'))).toEqual(['rebuild-app-from-spec-document', 'vitest-fake-timers', 'dotfiles', 'release-checklist', 'paper-writing', 'paper-orchestra', 'peer-review-drafting', 'scholar-peer', 'lint-triage', 'commit-style'])
    expect(within(rows[0] as HTMLElement).getByText('Agent')).toBeTruthy()
    expect(within(rows[0] as HTMLElement).queryByRole('switch')).toBeNull()
    const mine = within(rows[3] as HTMLElement)
    expect(mine.getByText('You')).toBeTruthy()
    fireEvent.click(mine.getByRole('switch', { name: 'Auto-update release-checklist' }))
    await waitFor(async () => {
      expect((await frameOf(api)).skills.find((skill) => skill.name === 'release-checklist')?.autoUpdate).toBe(true)
    })
  })

  it('shows the folders agents load skills from, and which skill is blocked in one of them', async () => {
    open(createMockApi())
    const folders = await screen.findAllByTestId('publish-path')
    expect(folders.map((folder) => folder.textContent)).toEqual(['/Users/demo/.claude/skills', '/Users/demo/.agents/skills', '/Users/demo/.pi/agent/skills'])
    const blocked = await screen.findAllByTestId('skill-blocked')
    expect(blocked.map((note) => note.textContent)).toEqual(['Not loaded from /Users/demo/.claude/skills: a skill of yours has this name.'])
    expect(within(blocked[0]?.closest('[data-testid="skill-row"]') as HTMLElement).getByText('vitest-fake-timers')).toBeTruthy()
  })

  it('shows, for each agent including Pi, the folders it reads and whether the library is published there', async () => {
    const base = createMockApi()
    const watch: Api['skillReview']['watch'] = (handlers) =>
      base.skillReview.watch({
        ...handlers,
        onState: (frame) => {
          handlers.onState(frame && { ...frame, settings: { ...frame.settings, publishTo: ['/Users/demo/.claude/skills', '/Users/demo/.agents/skills'] } })
        },
      })
    open({ ...base, skillReview: { ...base.skillReview, watch } })
    const rows = await screen.findAllByTestId('agent-folder')
    expect(rows.map((row) => [row.getAttribute('data-agent'), row.getAttribute('data-published')])).toEqual([['claude', 'true'], ['codex', 'true'], ['opencode', 'true'], ['pi', 'true']])
    const pi = within(rows[3] as HTMLElement)
    expect(pi.getByText('/Users/demo/.pi/agent/skills')).toBeTruthy()
    expect(pi.getByText('/Users/demo/.agents/skills')).toBeTruthy()
  })

  it('marks an agent whose folders are not in the publish list as not published', async () => {
    const base = createMockApi()
    const watch: Api['skillReview']['watch'] = (handlers) =>
      base.skillReview.watch({ ...handlers, onState: (frame) => { handlers.onState(frame && { ...frame, settings: { ...frame.settings, publishTo: ['/Users/demo/.claude/skills'] } }) } })
    open({ ...base, skillReview: { ...base.skillReview, watch } })
    const rows = await screen.findAllByTestId('agent-folder')
    expect(rows.map((row) => row.getAttribute('data-published'))).toEqual(['true', 'false', 'false', 'false'])
    expect(within(rows[3] as HTMLElement).getByText('Not published')).toBeTruthy()
  })

  it('says which folder could not be read, apart from the folders blocked by a skill of yours', async () => {
    const base = createMockApi()
    const watch: Api['skillReview']['watch'] = (handlers) =>
      base.skillReview.watch({
        ...handlers,
        onState: (frame) => {
          handlers.onState(frame && { ...frame, skills: frame.skills.map((skill) => (skill.name === 'dotfiles' ? { ...skill, unreadableIn: ['/Users/demo/.agents/skills'] } : skill)) })
        },
      })
    open({ ...base, skillReview: { ...base.skillReview, watch } })
    const unreadable = await screen.findAllByTestId('skill-unreadable')
    expect(unreadable.map((note) => note.textContent)).toEqual(['Could not read /Users/demo/.agents/skills: it may or may not load this skill.'])
    expect(within(unreadable[0]?.closest('[data-testid="skill-row"]') as HTMLElement).getByText('dotfiles')).toBeTruthy()
    expect(screen.getAllByTestId('skill-blocked')).toHaveLength(1)
  })

  it('keeps the skill list and says so quietly when the stream drops, and clears the note when it is back', async () => {
    const base = createMockApi()
    let problem: ((message: string) => void) | undefined
    let state: ((frame: SkillReviewFrame) => void) | undefined
    const watch: Api['skillReview']['watch'] = (handlers) => {
      problem = (message) => { handlers.onProblem(message) }
      state = (frame) => { handlers.onState(frame) }
      return base.skillReview.watch(handlers)
    }
    open({ ...base, skillReview: { ...base.skillReview, watch } })
    expect(await screen.findAllByTestId('skill-row')).toHaveLength(10)
    expect(screen.queryByRole('status')).toBeNull()
    act(() => { problem?.('offline') })
    expect(screen.getByText('Could not refresh. Showing what was loaded last.')).toBeTruthy()
    expect(screen.getAllByTestId('skill-row')).toHaveLength(10)
    act(() => { state?.({ ...fixtureFrame, skills: fixtureFrame.skills.slice(0, 1) }) })
    expect(screen.queryByText('Could not refresh. Showing what was loaded last.')).toBeNull()
    expect(screen.getAllByTestId('skill-row')).toHaveLength(1)
  })

  it('shows a skill, a review and a changed setting the moment the server pushes them, without any request', async () => {
    const base = createMockApi()
    let push: ((frame: SkillReviewFrame) => void) | undefined
    const watch: Api['skillReview']['watch'] = (handlers) => {
      push = (frame) => { handlers.onState(frame) }
      return base.skillReview.watch(handlers)
    }
    open({ ...base, skillReview: { ...base.skillReview, watch } })
    expect(await screen.findAllByTestId('skill-row')).toHaveLength(10)
    const extra = { name: 'from-disk', owner: 'user' as const, autoUpdate: false, lastChange: null, blockedIn: [], unreadableIn: [], adoptedFrom: null, ownerFrom: 'mishu' as const, source: null }
    const review = { id: 'r-9', at: new Date().toISOString(), session: 's-new', agent: 'claude', title: 'New work', toolCalls: 20, style: 'inline' as const, outcome: { kind: 'saved' as const, skills: ['from-disk'] }, line: 'Skill review: saved from-disk', reply: '' }
    act(() => { push?.({ settings: { ...fixtureFrame.settings, threshold: 33 }, log: [...fixtureFrame.log, review], skills: [...fixtureFrame.skills, extra], sources: fixtureFrame.sources, snapshots: fixtureFrame.snapshots, agentFolders: fixtureFrame.agentFolders }) })
    expect(screen.getAllByTestId('skill-row').map((row) => row.getAttribute('data-skill'))).toContain('from-disk')
    expect(screen.getAllByTestId('review-line').map((line) => line.textContent)[0]).toBe('saved from-disk')
    expect(screen.getByLabelText<HTMLInputElement>('Tool calls before a review').value).toBe('33')
  })

  it('says the plugin is not running when the stream carries a null frame', async () => {
    const base = createMockApi()
    const watch: Api['skillReview']['watch'] = (handlers) => {
      queueMicrotask(() => { handlers.onState(null) })
      return () => undefined
    }
    open({ ...base, skillReview: { ...base.skillReview, watch } })
    expect(await screen.findByText('The skill-review plugin is not running. Turn it on in Plugins.')).toBeTruthy()
  })

  it('marks the skill named by the route', async () => {
    open(createMockApi(), { page: 'skills', skill: 'dotfiles' })
    const rows = await screen.findAllByTestId('skill-row')
    expect(rows.map((row) => row.getAttribute('data-focused'))).toEqual(['false', 'false', 'true', 'false', 'false', 'false', 'false', 'false', 'false', 'false'])
  })

  it('shows the newest reviews first, each skill linking to its row, and a link to the session', async () => {
    open(createMockApi())
    const entries = await screen.findAllByTestId('review-entry')
    expect(entries.map((entry) => within(entry).getByTestId('review-line').textContent)).toEqual([
      'patched rebuild-app-from-spec-document',
      'saved vitest-fake-timers',
      'nothing saved',
    ])
    const link = within(entries[0] as HTMLElement).getByRole('link', { name: 'rebuild-app-from-spec-document' })
    expect(link.getAttribute('href')).toBe('#/settings/skills/rebuild-app-from-spec-document')
    expect(within(entries[0] as HTMLElement).getByRole('link', { name: 'Open session' }).getAttribute('href')).toBe('#/sessions/s-fix-flaky')
  })

  it('edits the review prompt and saves it', async () => {
    const api = createMockApi()
    open(api)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit prompt' }))
    fireEvent.change(screen.getByLabelText('Review prompt'), { target: { value: 'Only keep corrections.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save prompt' }))
    await waitFor(async () => { expect((await frameOf(api)).settings.prompt).toBe('Only keep corrections.') })
  })

  it('shows the error when the update route refuses a change', async () => {
    const api = createMockApi()
    open({ ...api, skillReview: { ...api.skillReview, updateSettings: () => Promise.reject(new Error('threshold must be at most 10000')) } })
    fireEvent.click(await screen.findByRole('switch', { name: 'Skip non-interactive sessions' }))
    expect((await screen.findByRole('alert')).textContent).toBe('threshold must be at most 10000')
    await waitFor(() => { expect(screen.getByRole('switch', { name: 'Skip non-interactive sessions' }).getAttribute('aria-checked')).toBe('true') })
  })
})

describe('Skills page, adopted skills and copies', () => {
  it('shows an adopted skill with its real path and says its owner comes from your registry, with the switch locked', async () => {
    open(createMockApi())
    const rows = await screen.findAllByTestId('skill-row')
    const paper = within(rows.find((row) => row.getAttribute('data-skill') === 'paper-writing') as HTMLElement)
    expect(paper.getByTestId('skill-adopted').textContent).toContain('Adopted from /Users/demo/.zcode/skills/paper-writing')
    expect(paper.getByTestId('skill-registry').textContent).toBe('Set in your registry')
    expect(paper.getByRole<HTMLButtonElement>('switch', { name: 'Auto-update paper-writing' }).disabled).toBe(true)
    expect(paper.getByRole('switch', { name: 'Auto-update paper-writing' }).getAttribute('aria-checked')).toBe('true')
    const own = within(rows.find((row) => row.getAttribute('data-skill') === 'release-checklist') as HTMLElement)
    expect(own.queryByTestId('skill-adopted')).toBeNull()
    expect(own.getByRole<HTMLButtonElement>('switch', { name: 'Auto-update release-checklist' }).disabled).toBe(false)
  })

  it('adopts a folder by path and shows it in the table with the path it came from', async () => {
    const api = createMockApi()
    open(api)
    fireEvent.change(await screen.findByLabelText('Skill folder path'), { target: { value: '/Users/demo/.zcode/skills/research-paper-writing' } })
    fireEvent.click(screen.getByRole('button', { name: 'Adopt' }))
    expect((await screen.findByRole('status')).textContent).toBe('Adopted research-paper-writing.')
    const row = (await screen.findAllByTestId('skill-row')).find((r) => r.getAttribute('data-skill') === 'research-paper-writing')
    expect(within(row as HTMLElement).getByTestId('skill-adopted').textContent).toContain('/Users/demo/.zcode/skills/research-paper-writing')
    expect(screen.getByLabelText<HTMLInputElement>('Skill folder path').value).toBe('')
  })

  it('sends the chosen name, keeps Adopt off while the path is empty, and shows the refusal', async () => {
    const api = createMockApi()
    const adopt = vi.fn<Api['skillReview']['adopt']>(() => Promise.reject(new Error('/x has no SKILL.md, so it is not a skill folder')))
    open({ ...api, skillReview: { ...api.skillReview, adopt } })
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Adopt' })).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Skill folder path'), { target: { value: ' /x ' } })
    fireEvent.change(screen.getByLabelText('Skill name (optional)'), { target: { value: 'prose' } })
    fireEvent.click(screen.getByRole('button', { name: 'Adopt' }))
    expect((await screen.findByRole('alert')).textContent).toBe('/x has no SKILL.md, so it is not a skill folder')
    expect(adopt).toHaveBeenCalledWith('/x', 'prose')
  })

  it('stops using an adopted skill', async () => {
    const api = createMockApi()
    open(api)
    fireEvent.click(await screen.findByRole('button', { name: 'Stop using paper-writing' }))
    await waitFor(async () => { expect((await frameOf(api)).skills.map((skill) => skill.name)).not.toContain('paper-writing') })
  })

  it('lists the copies, asks before restoring, and says what happened', async () => {
    const api = createMockApi()
    open(api)
    const list = within(await screen.findByTestId('snapshots'))
    const row = within(list.getByTestId('snapshot-row'))
    expect(row.getByText('before a review, 34 files')).toBeTruthy()
    expect(row.getByRole('link', { name: 'Open session' }).getAttribute('href')).toBe('#/sessions/s-abstract')
    fireEvent.click(row.getByRole('button', { name: 'Restore paper-writing from 20261113T100000000Z' }))
    fireEvent.click(row.getByRole('button', { name: 'Cancel' }))
    expect(row.queryByRole('button', { name: 'Restore now' })).toBeNull()
    fireEvent.click(row.getByRole('button', { name: 'Restore paper-writing from 20261113T100000000Z' }))
    fireEvent.click(row.getByRole('button', { name: 'Restore now' }))
    expect((await within(list.getAllByTestId('snapshot-row').at(-1) as HTMLElement).findByRole('status')).textContent).toContain('Restored.')
    await waitFor(async () => { expect((await frameOf(api)).snapshots.map((snapshot) => snapshot.reason)).toEqual(['before-restore', 'review']) })
  })

  it('shows the refusal of a restore and keeps the copy', async () => {
    const api = createMockApi()
    open({ ...api, skillReview: { ...api.skillReview, restore: () => Promise.reject(new Error('A review is running. Restore after it ends.')) } })
    const row = within(await screen.findByTestId('snapshot-row'))
    fireEvent.click(row.getByRole('button', { name: /^Restore paper-writing/ }))
    fireEvent.click(row.getByRole('button', { name: 'Restore now' }))
    expect((await row.findByRole('alert')).textContent).toBe('A review is running. Restore after it ends.')
  })

  it('says there are no copies yet', async () => {
    const base = createMockApi()
    const watch: Api['skillReview']['watch'] = (handlers) => base.skillReview.watch({ ...handlers, onState: (frame) => { handlers.onState(frame && { ...frame, snapshots: [] }) } })
    open({ ...base, skillReview: { ...base.skillReview, watch } })
    expect(await screen.findByText('No copies yet.')).toBeTruthy()
  })

  it('saves the registry path and the writing skill, and an empty field turns each off', async () => {
    const api = createMockApi()
    open(api)
    const registry = await screen.findByLabelText('Ownership registry path')
    expect((registry as HTMLInputElement).value).toBe('/Users/demo/.claude/state/skill-provenance.json')
    fireEvent.change(registry, { target: { value: '/Users/demo/other.json' } })
    fireEvent.blur(registry)
    await waitFor(async () => { expect((await frameOf(api)).settings.userRegistry).toBe('/Users/demo/other.json') })
    const writing = screen.getByLabelText('Writing skill name')
    fireEvent.change(writing, { target: { value: '' } })
    fireEvent.blur(writing)
    await waitFor(async () => { expect((await frameOf(api)).settings.writingSkill).toBeNull() })
  })

  it('does not save a registry path that is not absolute', async () => {
    const api = createMockApi()
    const update = vi.spyOn(api.skillReview, 'updateSettings')
    open(api)
    const registry = await screen.findByLabelText('Ownership registry path')
    fireEvent.change(registry, { target: { value: 'relative.json' } })
    expect(registry.getAttribute('aria-invalid')).toBe('true')
    fireEvent.blur(registry)
    expect(update).not.toHaveBeenCalled()
    expect((registry as HTMLInputElement).value).toBe('/Users/demo/.claude/state/skill-provenance.json')
  })
})

describe('Rail settings button', () => {
  it('opens settings and shows as current while settings are open', () => {
    let opened = 0
    const { rerender } = render(<Rail {...railProps({ onOpenSettings: () => { opened++ } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    expect(opened).toBe(1)
    expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBeNull()
    rerender(<Rail {...railProps({ settingsOpen: true })} />)
    expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBe('page')
  })
})
