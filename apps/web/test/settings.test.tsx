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
  it('lists only slot contributions that carry a page descriptor and a registered component', () => {
    const entries: SlotEntryView[] = [
      SKILL_REVIEW,
      { plugin: 'unknown', id: 'panel', order: 1, payload: { page: { id: 'x', label: 'X' } } },
      { plugin: 'skill-review', id: 'other', order: 2, payload: { page: { id: 'y', label: 'Y' } } },
      { plugin: 'agent-comms', id: 'bridge', order: 3, payload: {} },
    ]
    expect(settingsPages(entries).map((page) => [page.id, page.label])).toEqual([['skills', 'Skills']])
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

  it('shows the Skills page in the nav and says so when no plugin adds a page', async () => {
    const { unmount } = open(createMockApi())
    const nav = screen.getByRole('navigation', { name: 'Settings pages' })
    expect(within(nav).getByRole('link', { name: 'Skills' }).getAttribute('aria-current')).toBe('page')
    await screen.findByLabelText('Review the skill library during sessions')
    unmount()
    open(createMockApi(), { page: null, skill: null }, [])
    expect(screen.getByText('No plugin has added settings.')).toBeTruthy()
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
    expect(rows.map((row) => row.getAttribute('data-skill'))).toEqual(['rebuild-app-from-spec-document', 'vitest-fake-timers', 'dotfiles', 'release-checklist'])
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
    expect(folders.map((folder) => folder.textContent)).toEqual(['/Users/demo/.claude/skills', '/Users/demo/.agents/skills'])
    const blocked = await screen.findAllByTestId('skill-blocked')
    expect(blocked.map((note) => note.textContent)).toEqual(['Not loaded from /Users/demo/.claude/skills: a skill of yours has this name.'])
    expect(within(blocked[0]?.closest('[data-testid="skill-row"]') as HTMLElement).getByText('vitest-fake-timers')).toBeTruthy()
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
    expect(await screen.findAllByTestId('skill-row')).toHaveLength(4)
    expect(screen.queryByRole('status')).toBeNull()
    act(() => { problem?.('offline') })
    expect(screen.getByText('Could not refresh. Showing what was loaded last.')).toBeTruthy()
    expect(screen.getAllByTestId('skill-row')).toHaveLength(4)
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
    expect(await screen.findAllByTestId('skill-row')).toHaveLength(4)
    const extra = { name: 'from-disk', owner: 'user' as const, autoUpdate: false, lastChange: null, blockedIn: [], unreadableIn: [] }
    const review = { id: 'r-9', at: new Date().toISOString(), session: 's-new', agent: 'claude', title: 'New work', toolCalls: 20, style: 'inline' as const, outcome: { kind: 'saved' as const, skills: ['from-disk'] }, line: 'Skill review: saved from-disk', reply: '' }
    act(() => { push?.({ settings: { ...fixtureFrame.settings, threshold: 33 }, log: [...fixtureFrame.log, review], skills: [...fixtureFrame.skills, extra] }) })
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
    expect(rows.map((row) => row.getAttribute('data-focused'))).toEqual(['false', 'false', 'true', 'false'])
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
    await waitFor(() => { expect(screen.getByRole<HTMLInputElement>('switch', { name: 'Skip non-interactive sessions' }).checked).toBe(true) })
  })
})

describe('Rail settings button', () => {
  it('opens settings and shows as current while settings are open', () => {
    let opened = 0
    const { rerender } = render(<Rail theme="light" onCycleTheme={() => undefined} settingsOpen={false} onOpenSettings={() => { opened++ }} terminalOpen={false} onToggleTerminal={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    expect(opened).toBe(1)
    expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBeNull()
    rerender(<Rail theme="light" onCycleTheme={() => undefined} settingsOpen onOpenSettings={() => undefined} terminalOpen={false} onToggleTerminal={() => undefined} />)
    expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBe('page')
  })
})
