import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SlotEntryView } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import type { Api } from '../src/api/client.ts'
import type { SkillReviewFrame, SourceRow, SourceStatus } from '../src/api/skill-review.ts'
import { SettingsDialog } from '../src/components/settings/SettingsDialog.tsx'
import { skillsPageId } from '../src/components/settings/sections.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { SkillsPageProvider } from '../src/state/skills-page.tsx'

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

const SKILL_REVIEW: SlotEntryView = {
  plugin: 'skill-review',
  id: 'self-improvement',
  order: 20,
  payload: { title: 'Self-improvement', page: { id: 'skills', label: 'Skills', icon: 'book-open' } },
}

function open(api: Api) {
  return render(
    <ApiProvider api={api}>
      <SkillsPageProvider page={skillsPageId([SKILL_REVIEW])}>
        <SettingsDialog entries={[SKILL_REVIEW]} route={{ page: 'skills', skill: null }} onClose={() => undefined} />
      </SkillsPageProvider>
    </ApiProvider>,
  )
}

type Frame = NonNullable<SkillReviewFrame>

const frameOf = (api: Api): Promise<Frame> =>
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

const withFrame = (api: Api, change: (frame: Frame) => Frame): Api => ({
  ...api,
  skillReview: { ...api.skillReview, watch: (handlers) => api.skillReview.watch({ ...handlers, onState: (frame) => { handlers.onState(frame && change(frame)) } }) },
})

const card = async (name: string) => within((await screen.findAllByTestId('source-card')).find((element) => element.getAttribute('data-source') === name) as HTMLElement)

const sourceRow = (overrides: Partial<SourceRow>): SourceRow => ({
  name: 'solo',
  url: 'git@git.example.com:me/solo.git',
  branch: 'main',
  subfolder: 'skills',
  checkedOut: 'main',
  commit: '0123456789abcdef0123456789abcdef01234567',
  status: 'current',
  ahead: 0,
  behind: 0,
  lastFetchAt: null,
  error: null,
  syncing: false,
  skills: [],
  skipped: [],
  requirements: [],
  ...overrides,
})

describe('Skill sources, the add form', () => {
  it('sends the typed values, trimmed, and shows the new card with the commit cut to 7 characters', async () => {
    const api = createMockApi()
    const addSource = vi.fn<Api['skillReview']['addSource']>((request) => api.skillReview.addSource(request))
    open({ ...api, skillReview: { ...api.skillReview, addSource } })
    fireEvent.change(await screen.findByLabelText('Source git URL'), { target: { value: ' https://git.example.com/me/field-notes.git ' } })
    fireEvent.change(screen.getByLabelText('Source branch (optional)'), { target: { value: 'release' } })
    fireEvent.change(screen.getByLabelText('Source subfolder (optional)'), { target: { value: 'agent-skills' } })
    fireEvent.change(screen.getByLabelText('Source name (optional)'), { target: { value: 'notes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    const added = await card('notes')
    expect(addSource).toHaveBeenCalledExactlyOnceWith({ url: 'https://git.example.com/me/field-notes.git', branch: 'release', subfolder: 'agent-skills', name: 'notes' })
    expect(added.getByTestId('source-url').textContent).toBe('https://git.example.com/me/field-notes.git')
    expect(added.getByTestId('source-branch').textContent).toBe('release')
    expect(added.getByTestId('source-commit').textContent).toBe('d17e1a4')
    expect(added.getByText('agent-skills/')).toBeTruthy()
    expect(added.getByTestId('source-status').textContent).toBe('current')
    expect(screen.getByLabelText<HTMLInputElement>('Source git URL').value).toBe('')
    expect(screen.getByLabelText<HTMLInputElement>('Source branch (optional)').value).toBe('')
  })

  it('sends only the URL when nothing else is typed, and shows the subfolder default as a placeholder', async () => {
    const api = createMockApi()
    const addSource = vi.fn<Api['skillReview']['addSource']>((request) => api.skillReview.addSource(request))
    open({ ...api, skillReview: { ...api.skillReview, addSource } })
    expect((await screen.findByLabelText<HTMLInputElement>('Source subfolder (optional)')).placeholder).toBe('skills')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add' }).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Source git URL'), { target: { value: 'https://git.example.com/me/field-notes.git' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    await card('field-notes')
    expect(addSource).toHaveBeenCalledExactlyOnceWith({ url: 'https://git.example.com/me/field-notes.git' })
  })

  it('shows the text the server refuses with, keeps what was typed, and drops the text when typing resumes', async () => {
    open(createMockApi())
    fireEvent.change(await screen.findByLabelText('Source git URL'), { target: { value: 'https://git.example.com/me/unreachable.git' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect((await screen.findByRole('alert')).textContent).toBe('could not clone https://git.example.com/me/unreachable.git: repository not found')
    expect(screen.getByLabelText<HTMLInputElement>('Source git URL').value).toBe('https://git.example.com/me/unreachable.git')
    expect((await screen.findAllByTestId('source-card')).map((element) => element.getAttribute('data-source'))).toEqual(['paper-auto-research', 'team-skills', 'shared-prompts', 'notes-skills'])
    fireEvent.change(screen.getByLabelText('Source git URL'), { target: { value: 'https://git.example.com/me/notes.git' } })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says a name is taken when the server does', async () => {
    open(createMockApi())
    fireEvent.change(await screen.findByLabelText('Source git URL'), { target: { value: 'git@github.com:ying-selab/team-skills.git' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect((await screen.findByRole('alert')).textContent).toBe('a source named team-skills already exists')
  })
})

describe('Skill sources, a card', () => {
  it('shows the name, URL, branch, last fetch, commit and status of each source', async () => {
    open(createMockApi())
    const paper = await card('paper-auto-research')
    expect(paper.getByTestId('source-url').textContent).toBe('git@github.com:ying-selab/paper-auto-research.git')
    expect(paper.getByTestId('source-branch').textContent).toBe('main')
    expect(paper.getByTestId('source-commit').textContent).toBe('c7577f8')
    expect(paper.getByTestId('source-fetched').textContent).toBe('Fetched 3 h ago')
    expect(paper.getByTestId('source-status').textContent).toBe('behind 2')
    expect((await card('notes-skills')).getByTestId('source-fetched').textContent).toBe('Fetched 2 d ago')
  })

  it('names every status, with the counts of behind, ahead and diverged', async () => {
    const statuses: [SourceStatus, number, number, string][] = [
      ['current', 0, 0, 'current'],
      ['behind', 0, 3, 'behind 3'],
      ['ahead', 1, 0, 'ahead 1'],
      ['diverged', 1, 2, 'diverged, 1 ahead and 2 behind'],
      ['dirty', 0, 0, 'dirty'],
      ['detached', 0, 0, 'detached'],
      ['missing', 0, 0, 'missing'],
      ['unreadable', 0, 0, 'unreadable'],
    ]
    open(withFrame(createMockApi(), (frame) => ({ ...frame, sources: statuses.map(([status, ahead, behind]) => sourceRow({ name: status, status, ahead, behind })) })))
    await screen.findAllByTestId('source-card')
    expect((await Promise.all(statuses.map(([status]) => card(status)))).map((one) => one.getByTestId('source-status').textContent)).toEqual(statuses.map(([, , , text]) => text))
  })

  it('offers Reset to remote only for dirty, diverged and ahead sources', async () => {
    const statuses: SourceStatus[] = ['current', 'behind', 'ahead', 'diverged', 'dirty', 'detached', 'missing', 'unreadable']
    open(withFrame(createMockApi(), (frame) => ({ ...frame, sources: statuses.map((status) => sourceRow({ name: status, status })) })))
    await screen.findAllByTestId('source-card')
    const offered = await Promise.all(statuses.map(async (status) => [status, (await card(status)).queryByRole('button', { name: `Reset ${status} to remote` }) !== null] as const))
    expect(offered).toEqual([['current', false], ['behind', false], ['ahead', true], ['diverged', true], ['dirty', true], ['detached', false], ['missing', false], ['unreadable', false]])
  })

  it('marks a missing tool as missing, shows what needs it, and offers no install', async () => {
    open(createMockApi())
    const paper = await card('paper-auto-research')
    const rows = paper.getAllByTestId('source-requirement')
    expect(rows.map((row) => [row.getAttribute('data-tool'), row.getAttribute('data-found')])).toEqual([['uv', 'true'], ['latexmk', 'false']])
    expect(rows[0]?.textContent).toBe('uvfound/opt/homebrew/bin/uv, needed by paper-orchestra')
    expect(rows[1]?.textContent).toBe('latexmkmissingneeded by paper-orchestra, peer-review-drafting')
    expect(paper.getByText('Mishu never installs tools. Install the missing ones yourself.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /install/i })).toBeNull()
    expect((await card('shared-prompts')).queryByText(/never installs/)).toBeNull()
  })

  it('shows the conflict text of a skill that clashes with one of yours, and links the others', async () => {
    open(createMockApi())
    const team = await card('team-skills')
    const skills = team.getAllByTestId('source-skill')
    expect(skills.map((skill) => [skill.getAttribute('data-skill'), skill.getAttribute('data-state')])).toEqual([['lint-triage', 'linked'], ['dotfiles', 'conflict']])
    expect(skills[0]?.textContent).toBe('lint-triagelinked')
    expect(skills[1]?.textContent).toBe('dotfilesdotfiles is already a skill in your library')
  })

  it('lists the folders it skipped with the reason, and says when it found no skills', async () => {
    open(createMockApi())
    expect((await card('paper-auto-research')).getByTestId('source-skipped').textContent).toBe('_draftsskipped, the folder name is not a skill name (lowercase letters, digits and hyphens)')
    expect((await card('notes-skills')).getByText('No skills found.')).toBeTruthy()
  })

  it('shows the error of the last fetch, and says Never fetched when there was none', async () => {
    open(withFrame(createMockApi(), (frame) => ({ ...frame, sources: [...frame.sources, sourceRow({ name: 'fresh' })] })))
    expect((await (await card('notes-skills')).findByTestId('source-error')).textContent).toBe('Could not fetch: git@notes.example.net: Permission denied (publickey).')
    const fresh = await card('fresh')
    expect(fresh.getByTestId('source-fetched').textContent).toBe('Never fetched')
    expect(fresh.queryByTestId('source-error')).toBeNull()
  })

  it('explains a source whose clone cannot be updated', async () => {
    open(createMockApi())
    expect((await card('team-skills')).getByTestId('source-note').textContent).toBe('The clone has local changes, so Sync leaves it alone.')
    expect((await card('paper-auto-research')).queryByTestId('source-note')).toBeNull()
  })
})

describe('Skill sources, Sync', () => {
  it('pulls the new commit, turns the status to current and reads Fetched just now', async () => {
    const api = createMockApi()
    const syncSource = vi.fn<Api['skillReview']['syncSource']>((name) => api.skillReview.syncSource(name))
    open({ ...api, skillReview: { ...api.skillReview, syncSource } })
    const paper = await card('paper-auto-research')
    expect([paper.getByTestId('source-commit').textContent, paper.getByTestId('source-fetched').textContent]).toEqual(['c7577f8', 'Fetched 3 h ago'])
    fireEvent.click(paper.getByRole('button', { name: 'Sync paper-auto-research' }))
    await waitFor(async () => { expect((await card('paper-auto-research')).getByTestId('source-commit').textContent).toBe('e07b3a9') })
    const after = await card('paper-auto-research')
    expect([after.getByTestId('source-status').textContent, after.getByTestId('source-fetched').textContent]).toEqual(['current', 'Fetched just now'])
    expect(syncSource).toHaveBeenCalledExactlyOnceWith('paper-auto-research')
  })

  it('leaves a dirty clone alone and only moves the fetch time', async () => {
    open(createMockApi())
    const team = await card('team-skills')
    fireEvent.click(team.getByRole('button', { name: 'Sync team-skills' }))
    await waitFor(async () => { expect((await card('team-skills')).getByTestId('source-fetched').textContent).toBe('Fetched just now') })
    const after = await card('team-skills')
    expect([after.getByTestId('source-status').textContent, after.getByTestId('source-commit').textContent]).toEqual(['dirty', '5b2f9d1'])
  })

  it('shows the text of a failed sync on the card', async () => {
    const api = createMockApi()
    open({ ...api, skillReview: { ...api.skillReview, syncSource: () => Promise.reject(new Error('git fetch failed: could not resolve host')) } })
    fireEvent.click((await card('notes-skills')).getByRole('button', { name: 'Sync notes-skills' }))
    expect((await screen.findByRole('alert')).textContent).toBe('git fetch failed: could not resolve host')
  })

  it('syncs every source with Sync all', async () => {
    const api = createMockApi()
    const syncSources = vi.fn<Api['skillReview']['syncSources']>(() => api.skillReview.syncSources())
    open({ ...api, skillReview: { ...api.skillReview, syncSources } })
    fireEvent.click(await screen.findByRole('button', { name: 'Sync all' }))
    await waitFor(async () => { expect((await card('paper-auto-research')).getByTestId('source-commit').textContent).toBe('e07b3a9') })
    expect(syncSources).toHaveBeenCalledOnce()
  })
})

describe('Skill sources, Reset and Remove ask first', () => {
  it('Reset says that local changes are discarded, does nothing on Cancel, and resets on Reset now', async () => {
    const api = createMockApi()
    const resetSource = vi.fn<Api['skillReview']['resetSource']>((name) => api.skillReview.resetSource(name))
    open({ ...api, skillReview: { ...api.skillReview, resetSource } })
    const team = await card('team-skills')
    fireEvent.click(team.getByRole('button', { name: 'Reset team-skills to remote' }))
    expect(screen.getByTestId('source-confirm').textContent).toContain("Reset team-skills to the remote? Local changes in Mishu's own clone are discarded. Your remote is not touched.")
    fireEvent.click(within(screen.getByTestId('source-confirm')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => { expect(screen.queryByTestId('source-confirm')).toBeNull() })
    expect(resetSource).not.toHaveBeenCalled()
    expect(team.getByTestId('source-status').textContent).toBe('dirty')
    fireEvent.click(team.getByRole('button', { name: 'Reset team-skills to remote' }))
    expect(resetSource).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByTestId('source-confirm')).getByRole('button', { name: 'Reset now' }))
    await waitFor(async () => { expect((await card('team-skills')).getByTestId('source-status').textContent).toBe('current') })
    expect(resetSource).toHaveBeenCalledExactlyOnceWith('team-skills')
    expect((await card('team-skills')).queryByRole('button', { name: 'Reset team-skills to remote' })).toBeNull()
  })

  it('Remove says that the clone is deleted and the remote is not, does nothing on Cancel, and removes the card and its skills on Remove now', async () => {
    const api = createMockApi()
    const removeSource = vi.fn<Api['skillReview']['removeSource']>((name) => api.skillReview.removeSource(name))
    open({ ...api, skillReview: { ...api.skillReview, removeSource } })
    const team = await card('team-skills')
    expect(screen.getByText('lint-triage', { selector: '[data-testid="skill-row"] span' })).toBeTruthy()
    fireEvent.click(team.getByRole('button', { name: 'Remove team-skills' }))
    expect(screen.getByTestId('source-confirm').textContent).toContain("Remove team-skills? Its skills are unlinked and Mishu's own clone is deleted. The remote repository is never touched.")
    fireEvent.click(within(screen.getByTestId('source-confirm')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => { expect(screen.queryByTestId('source-confirm')).toBeNull() })
    expect(removeSource).not.toHaveBeenCalled()
    expect(screen.getAllByTestId('source-card')).toHaveLength(4)
    fireEvent.click(team.getByRole('button', { name: 'Remove team-skills' }))
    fireEvent.click(within(screen.getByTestId('source-confirm')).getByRole('button', { name: 'Remove now' }))
    await waitFor(() => { expect(screen.getAllByTestId('source-card').map((element) => element.getAttribute('data-source'))).toEqual(['paper-auto-research', 'shared-prompts', 'notes-skills']) })
    expect(removeSource).toHaveBeenCalledExactlyOnceWith('team-skills')
    expect(screen.queryByText('lint-triage', { selector: '[data-testid="skill-row"] span' })).toBeNull()
  })

  it('keeps the confirm open and shows the text when the server refuses', async () => {
    const api = createMockApi()
    open({ ...api, skillReview: { ...api.skillReview, removeSource: () => Promise.reject(new Error('no skill source team-skills')) } })
    const team = await card('team-skills')
    fireEvent.click(team.getByRole('button', { name: 'Remove team-skills' }))
    fireEvent.click(within(screen.getByTestId('source-confirm')).getByRole('button', { name: 'Remove now' }))
    expect((await within(screen.getByTestId('source-confirm')).findByRole('alert')).textContent).toBe('no skill source team-skills')
    expect(screen.getByTestId('source-confirm')).toBeTruthy()
  })
})

describe('Skill sources, the sync interval', () => {
  it('shows the stored number of hours and posts sourceSyncHours when it changes, 0 included', async () => {
    const api = createMockApi()
    const updateSettings = vi.fn<Api['skillReview']['updateSettings']>((patch) => api.skillReview.updateSettings(patch))
    open({ ...api, skillReview: { ...api.skillReview, updateSettings } })
    const hours = await screen.findByLabelText<HTMLInputElement>('Sync every N hours')
    expect(hours.value).toBe('6')
    fireEvent.change(hours, { target: { value: '12' } })
    fireEvent.blur(hours)
    await waitFor(async () => { expect((await frameOf(api)).settings.sourceSyncHours).toBe(12) })
    expect(updateSettings).toHaveBeenLastCalledWith({ sourceSyncHours: 12 })
    fireEvent.change(hours, { target: { value: '0' } })
    fireEvent.blur(hours)
    await waitFor(() => { expect(updateSettings).toHaveBeenLastCalledWith({ sourceSyncHours: 0 }) })
  })

  it('does not post a number outside 0 to 168', async () => {
    const api = createMockApi()
    const updateSettings = vi.fn<Api['skillReview']['updateSettings']>((patch) => api.skillReview.updateSettings(patch))
    open({ ...api, skillReview: { ...api.skillReview, updateSettings } })
    const hours = await screen.findByLabelText<HTMLInputElement>('Sync every N hours')
    fireEvent.change(hours, { target: { value: '169' } })
    expect(hours.getAttribute('aria-invalid')).toBe('true')
    fireEvent.blur(hours)
    expect(hours.value).toBe('6')
    expect(updateSettings).not.toHaveBeenCalled()
  })
})

describe('Skill sources, in the skill table', () => {
  it('names the source of a pulled skill, locks its auto-update switch with a reason, and offers no Stop using', async () => {
    open(createMockApi())
    const rows = await screen.findAllByTestId('skill-row')
    const pulled = within(rows.find((row) => row.getAttribute('data-skill') === 'paper-orchestra') as HTMLElement)
    expect(pulled.getByTestId('skill-source').textContent).toBe('source: paper-auto-research. Pulled from git, so a review never edits it.')
    const lock = pulled.getByRole<HTMLButtonElement>('switch', { name: 'Auto-update paper-orchestra' })
    expect([lock.disabled, lock.getAttribute('aria-checked'), lock.title]).toEqual([true, 'false', 'Pulled from the source paper-auto-research, so a review never edits it.'])
    expect(pulled.queryByRole('button', { name: /Stop using/ })).toBeNull()
    expect(pulled.getByText('Updated by Sync')).toBeTruthy()
    const own = within(rows.find((row) => row.getAttribute('data-skill') === 'release-checklist') as HTMLElement)
    expect(own.getByRole<HTMLButtonElement>('switch', { name: 'Auto-update release-checklist' }).disabled).toBe(false)
    expect(own.queryByTestId('skill-source')).toBeNull()
  })

  it('says there are no sources yet, and offers no Sync all', async () => {
    open(withFrame(createMockApi(), (frame) => ({ ...frame, sources: [] })))
    expect(await screen.findByText('No sources yet.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Sync all' })).toBeNull()
  })
})
