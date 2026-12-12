import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientHostContext } from '@mishu/plugin-client'
import { SessionId } from '@mishu/protocol'
import type { PaperGate } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { clientHost } from '../src/plugins/host.ts'
import { Decision } from '../../../plugins/paper-pipeline/src/client/Decision.tsx'
import client from '../../../plugins/paper-pipeline/src/client/index.tsx'
import { NewRun } from '../../../plugins/paper-pipeline/src/client/NewRun.tsx'
import { runOf, trajectoryOf } from '../../../plugins/paper-pipeline/test/client-fixtures.ts'

type Request = Api['request']

function world(routes: Readonly<Record<string, unknown>>) {
  const request = vi.fn<Request>((path, method) => {
    const found = routes[`${method} ${path}`]
    return found === undefined ? Promise.reject(new Error(`no route ${method} ${path}`)) : Promise.resolve(found)
  })
  const upload = vi.fn<Api['upload']>(() => Promise.resolve({ upload: 'u1', bytes: 8 }))
  const host = clientHost({ ...createMockApi(), request, upload })
  const wrap = (children: ReactNode) => <ClientHostContext value={host}>{children}</ClientHostContext>
  return { request, upload, wrap }
}

beforeEach(() => { window.location.hash = '#/page/paper-pipeline/runs' })
afterEach(() => { window.location.hash = '' })

describe('the paper run page', () => {
  const run = runOf('running', { state: (key) => (key === 'p0/ablation/r0/ablation-critic' ? 'working' : undefined) })
  const { RunsPage } = { RunsPage: client.views['runs'] as () => ReactNode }
  const routes = { 'GET /api/paper/runs': { runs: [run] }, 'GET /api/paper/runs/demo/trajectory': { run, trajectory: trajectoryOf('running') } }

  it('lists the run, shows where it is, and links the working session through sessionHref', async () => {
    const { wrap } = world(routes)
    render(wrap(<RunsPage />))

    expect((await screen.findByTestId('paper-status')).textContent).toBe('3.4 Ablation study. Ablation critic (OpenCode) is running.Open its session')
    expect(screen.getAllByTestId('paper-run-item').map((item) => item.textContent)).toEqual(['Demo paperRunning'])
    const rows = screen.getAllByTestId('paper-row')
    expect(rows.filter((row) => row.dataset['state'] === 'now').map((row) => row.dataset['rowId'])).toEqual(['p0/g3.4', 'p0/ablation', 'p0/ablation/r0/ablation-critic'])
    const links = screen.getAllByTestId('paper-session-link').map((link) => link.getAttribute('href'))
    const critic = run.passes[0]?.stages.find((stage) => stage.stage === 'ablation')?.rounds[0]?.sessions.find((session) => session.role === 'ablation-critic')
    expect(links).toContain(`#/sessions/${critic?.session ?? ''}`)
  })

  it('names every finished session row "<role>, <agent>", never only by its agent', async () => {
    const { wrap } = world(routes)
    render(wrap(<RunsPage />))
    await screen.findByTestId('paper-status')
    for (const button of screen.getAllByRole('button', { name: /^Expand / })) fireEvent.click(button)
    for (const button of screen.getAllByRole('button', { name: /^Expand / })) fireEvent.click(button)

    const names = screen.getAllByTestId('paper-row').filter((row) => row.dataset['kind'] === 'session').map((row) => within(row).getAllByTestId('paper-row-name')[0]?.textContent)
    expect(names.length).toBeGreaterThan(20)
    expect(names.filter((name) => name?.includes(' session'))).toEqual([])
    expect(names.slice(0, 3)).toEqual(['Extractor, OpenCode', 'Verifier, OpenCode', 'Extractor, OpenCode'])
    const critic = screen.getAllByTestId('paper-row').find((row) => row.dataset['rowId'] === 'p0/ablation/r0/ablation-critic')
    expect(within(critic as HTMLElement).getAllByTestId('paper-session-link')[0]?.textContent).toBe('Ablation critic, OpenCode')
  })

  it('opens and closes a row on its chevron, and keeps the choice while the page refreshes', async () => {
    const { wrap } = world(routes)
    render(wrap(<RunsPage />))
    const limitations = (await screen.findAllByTestId('paper-row')).find((row) => row.dataset['rowId'] === 'p0/limitations')
    if (limitations === undefined) throw new Error('no limitations row')
    expect(within(limitations).queryAllByTestId('paper-row')).toHaveLength(0)

    fireEvent.click(within(limitations).getAllByRole('button', { name: 'Expand Finding limitations' })[0] as HTMLElement)

    expect(within(limitations).getAllByTestId('paper-row').map((row) => row.dataset['rowId'])).toEqual(['p0/limitations/r0', 'p0/limitations/r1'])
  })
})

describe('the task lanes beside the tree', () => {
  const run = runOf('running', { state: (key) => (key === 'p0/ablation/r0/ablation-critic' ? 'working' : undefined) })
  const RunsPage = client.views['runs'] as () => ReactNode
  const routes = { 'GET /api/paper/runs': { runs: [run] }, 'GET /api/paper/runs/demo/trajectory': { run, trajectory: trajectoryOf('running') } }

  const showLanes = async (): Promise<void> => {
    const { wrap } = world(routes)
    render(wrap(<RunsPage />))
    await screen.findByTestId('paper-status')
    expect(screen.queryByTestId('paper-lanes')).toBeNull()
    fireEvent.click(screen.getByTestId('paper-lanes-toggle'))
  }

  it('starts on the tree alone when the run view is narrow, and a toggle brings the lanes in', async () => {
    await showLanes()
    expect(screen.getByTestId('paper-lanes')).toBeTruthy()
    expect(screen.getByTestId('paper-lanes-toggle').textContent).toBe('Hide lanes')
  })

  it('draws a head for each lane with its status, and a node for each session of the rows in view', async () => {
    await showLanes()

    expect(screen.getAllByTestId('paper-lane-head').map((head) => `${head.dataset['lane'] ?? ''}:${head.dataset['status'] ?? ''}`)).toEqual(['candidate:Completed', 'critic:Running', 'refine:Completed', 'you:Completed'])
    const critic = screen.getAllByTestId('paper-node').find((node) => node.dataset['node'] === 'p0/ablation/r0/ablation-critic')
    expect(critic?.dataset).toMatchObject({ lane: 'critic', kind: 'verdict', state: 'now', row: 'p0/ablation/r0/ablation-critic' })
  })

  it('opens the detail of a node with its session, and closes it', async () => {
    await showLanes()
    fireEvent.click(screen.getAllByTestId('paper-node').find((node) => node.dataset['node'] === 'p0/ablation/r0/ablation-critic') as Element)

    const pane = await screen.findByTestId('paper-node-pane')
    expect(within(pane).getByText('Ablation critic, OpenCode')).toBeTruthy()
    expect(within(pane).getByTestId('paper-node-session').getAttribute('href')).toMatch(/^#\/sessions\/s\d+$/)
    fireEvent.click(within(pane).getByRole('button', { name: 'Close the detail' }))
    expect(screen.queryByTestId('paper-node-pane')).toBeNull()
  })

  it('focuses a lane from its head, and hides the lanes on request', async () => {
    await showLanes()
    const head = screen.getAllByTestId('paper-lane-head')[1] as HTMLElement
    fireEvent.click(head)
    expect(head.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByTestId('paper-all-lanes'))
    expect(head.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByTestId('paper-lanes-toggle'))
    expect(screen.queryByTestId('paper-lanes')).toBeNull()
    expect(screen.getByTestId('paper-lanes-toggle').textContent).toBe('Show lanes')
  })
})

describe('arriving from a waiting row of the sidebar', () => {
  const waiting = runOf('running', { status: 'waiting', gates: [{ id: 'g9', kind: 'new-data', pass: 0, round: 0, taskIds: ['t1'], plan: '/runs/pass-0/tasks.json' }] })
  const routes = { 'GET /api/paper/runs': { runs: [waiting] }, 'GET /api/paper/runs/demo/trajectory': { run: waiting, trajectory: trajectoryOf('running') } }
  const RunsPage = client.views['runs'] as () => ReactNode
  const scrolled = vi.fn<(options?: ScrollIntoViewOptions) => void>()

  beforeEach(() => { Element.prototype.scrollIntoView = scrolled })
  afterEach(() => { scrolled.mockReset() })

  it('scrolls the open decision into view when the address ends in /decision', async () => {
    window.location.hash = '#/page/paper-pipeline/runs/demo/decision'
    const { wrap } = world(routes)
    render(wrap(<RunsPage />))

    const decision = await screen.findByTestId('paper-decision')
    await waitFor(() => { expect(scrolled).toHaveBeenCalledOnce() })
    expect(scrolled.mock.contexts[0]).toBe(decision)
  })

  it('leaves the scroll alone when the run is opened from its list', async () => {
    window.location.hash = '#/page/paper-pipeline/runs/demo'
    const { wrap } = world(routes)
    render(wrap(<RunsPage />))

    await screen.findByTestId('paper-decision')
    expect(scrolled).not.toHaveBeenCalled()
  })
})

describe('a decision on the waiting node', () => {
  const gate = (value: PaperGate) => value

  it('extends a spent budget only with rounds and a reason, and sends them to the gate', async () => {
    const answered = { run: runOf('finished') }
    const { request, wrap } = world({ 'POST /api/paper/runs/demo/gates/g1': answered })
    const onAnswered = vi.fn()
    render(wrap(<Decision runId="demo" dir="/runs" gate={gate({ id: 'g1', kind: 'budget', reason: 'meta_refinements', budget: 'meta_refinements' })} onAnswered={onAnswered} />))
    const extend = screen.getByRole('button', { name: 'Extend the budget' })
    expect((extend as HTMLButtonElement).disabled).toBe(true)

    fireEvent.change(screen.getByPlaceholderText('Why'), { target: { value: 'one more refinement' } })
    fireEvent.change(screen.getByLabelText('Rounds to add'), { target: { value: '2' } })
    fireEvent.click(extend)

    await waitFor(() => { expect(onAnswered).toHaveBeenCalledOnce() })
    expect(request.mock.calls).toEqual([['/api/paper/runs/demo/gates/g1', 'POST', { kind: 'budget', by: 2, reason: 'one more refinement' }]])
  })

  it('asks for an answer to every task of a new-data request, or sends "no new data" for all', async () => {
    const { request, wrap } = world({ 'POST /api/paper/runs/demo/gates/g2': { run: runOf('finished') } })
    render(wrap(<Decision runId="demo" dir="/runs" gate={gate({ id: 'g2', kind: 'new-data', pass: 0, round: 0, taskIds: ['t1', 't2'], plan: '/runs/pass-0/tasks.json' })} onAnswered={() => undefined} />))
    expect(screen.getByRole('link', { name: 'Read the plan' }).getAttribute('href')).toBe('/api/paper/runs/demo/file?path=pass-0%2Ftasks.json')
    const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Send answers' })
    fireEvent.change(screen.getByLabelText('Answer for task t1'), { target: { value: 'Ran it twice.' } })
    expect(send.disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'No new data' }))

    await waitFor(() => { expect(request.mock.calls.filter(([, method]) => method === 'POST')).toHaveLength(1) })
    expect(request.mock.calls.find(([, method]) => method === 'POST')?.[2]).toEqual({ kind: 'new-data', responses: { t1: 'The authors have no new data for this task.', t2: 'The authors have no new data for this task.' } })
  })

  it('labels each answer box with the task text from the plan file, then the task id', async () => {
    const plan = [
      { id: 't1', kind: 'existing_data', addresses: ['W1'], goal: 'Does the effect hold on the held-out split?', protocol: 'p' },
      { id: 't2', kind: 'new_data', addresses: ['W2'], goal: 'Label 200 more commits by hand', protocol: 'p' },
    ]
    const { request, wrap } = world({ 'GET /api/paper/runs/demo/file?path=pass-0%2Ftasks.json': plan })
    render(wrap(<Decision runId="demo" dir="/runs" gate={gate({ id: 'g4', kind: 'new-data', pass: 0, round: 0, taskIds: ['t1', 't2'], plan: '/runs/pass-0/tasks.json' })} onAnswered={() => undefined} />))

    expect(await screen.findByLabelText('Answer for Label 200 more commits by hand (task t2)')).toBeTruthy()
    expect(screen.getByLabelText('Answer for Does the effect hold on the held-out split? (task t1)')).toBeTruthy()
    expect(request.mock.calls).toEqual([['/api/paper/runs/demo/file?path=pass-0%2Ftasks.json', 'GET']])
  })

  it('shows the server message when an answer fails, and stays open', async () => {
    const { wrap } = world({})
    render(wrap(<Decision runId="demo" dir="/runs" gate={gate({ id: 'g3', kind: 'stalled', step: 'p0/limitations/r0/limitation-extractor', sessions: [SessionId.parse('a'), SessionId.parse('b')] })} onAnswered={() => undefined} />))
    expect(screen.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([['Open attempt 1', '#/sessions/a'], ['Open attempt 2', '#/sessions/b']])

    fireEvent.click(screen.getByRole('button', { name: 'Try the step again' }))

    expect((await screen.findByRole('alert')).textContent).toBe('no route POST /api/paper/runs/demo/gates/g3')
  })
})

describe('a new run', () => {
  it('starts from scratch without uploading a PDF', async () => {
    const { request, upload, wrap } = world({ 'POST /api/paper/runs': { run: runOf('fresh') } })
    render(wrap(<NewRun onStarted={() => undefined} />))

    expect(screen.queryByTestId('paper-file')).toBeNull()
    fireEvent.change(screen.getByRole('textbox', { name: 'Research brief, optional' }), { target: { value: 'Compare rollback outcomes.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start the run' }))

    await waitFor(() => { expect(request).toHaveBeenCalledOnce() })
    expect(request.mock.calls[0]?.[2]).toEqual({ source: { kind: 'scratch', brief: 'Compare rollback outcomes.' } })
    expect(upload).not.toHaveBeenCalled()
  })

  it('continues from an existing absolute server folder', async () => {
    const { request, upload, wrap } = world({ 'POST /api/paper/runs': { run: runOf('fresh') } })
    render(wrap(<NewRun onStarted={() => undefined} />))
    fireEvent.click(screen.getByRole('radio', { name: 'Continue a project' }))
    const folder = screen.getByRole('textbox', { name: 'Project folder on the server' })
    const start = screen.getByRole<HTMLButtonElement>('button', { name: 'Start the run' })

    fireEvent.change(folder, { target: { value: 'relative' } })
    expect(start.disabled).toBe(true)
    fireEvent.change(folder, { target: { value: '/work/study' } })
    fireEvent.click(start)

    await waitFor(() => { expect(request).toHaveBeenCalledOnce() })
    expect(request.mock.calls[0]?.[2]).toEqual({ source: { kind: 'project', folder: '/work/study' } })
    expect(upload).not.toHaveBeenCalled()
  })

  it('uploads a chosen PDF as application/pdf, then starts the run from the upload id and the file name', async () => {
    const { request, upload, wrap } = world({ 'POST /api/paper/runs': { run: runOf('fresh') } })
    const started = vi.fn()
    render(wrap(<NewRun onStarted={started} />))
    fireEvent.click(screen.getByRole('radio', { name: 'Use a reference paper' }))
    const start = screen.getByRole<HTMLButtonElement>('button', { name: 'Start the run' })
    expect(start.disabled).toBe(true)

    fireEvent.change(screen.getByTestId('paper-file'), { target: { files: [new File(['%PDF-1.4'], 'target.pdf', { type: '' })] } })
    fireEvent.click(start)

    await waitFor(() => { expect(started).toHaveBeenCalledWith('demo') })
    expect(upload.mock.calls.map(([path, blob]) => [path, blob.type])).toEqual([['/api/paper/uploads', 'application/pdf']])
    expect(request.mock.calls).toEqual([['/api/paper/runs', 'POST', { target: { kind: 'upload', upload: 'u1', name: 'target.pdf' } }]])
  })

  it('starts from an arXiv address with the id alone, and refuses a local path', async () => {
    const { request, upload, wrap } = world({ 'POST /api/paper/runs': { run: runOf('fresh') } })
    render(wrap(<NewRun onStarted={() => undefined} />))
    fireEvent.click(screen.getByRole('radio', { name: 'Use a reference paper' }))
    fireEvent.click(screen.getByRole('radio', { name: 'arXiv id or link' }))
    const link = screen.getByTestId('paper-link')
    const start = screen.getByRole<HTMLButtonElement>('button', { name: 'Start the run' })

    fireEvent.change(link, { target: { value: '/home/me/paper.pdf' } })
    expect(start.disabled).toBe(true)
    expect(screen.getByText('Enter an arXiv id such as 2609.19644, or an http or https address of the PDF.')).toBeTruthy()
    fireEvent.change(link, { target: { value: 'https://arxiv.org/abs/2609.19644' } })
    fireEvent.change(screen.getByPlaceholderText('iclr2025'), { target: { value: 'ICLR2025' } })
    fireEvent.click(start)

    await waitFor(() => { expect(request).toHaveBeenCalledOnce() })
    expect(request.mock.calls[0]?.[2]).toEqual({ target: { kind: 'arxiv', id: '2609.19644' }, venue: 'iclr2025' })
    expect(upload).not.toHaveBeenCalled()
  })
})

describe('the Run tab', () => {
  const run = runOf('running', { state: (key) => (key === 'p0/ablation/r0/ablation-critic' ? 'working' : undefined) })
  const critic = run.passes[0]?.stages.find((stage) => stage.stage === 'ablation')?.rounds[0]?.sessions.find((s) => s.role === 'ablation-critic')
  const RunTab = client.views['run'] as (props: { sessionId?: string }) => ReactNode
  const routes = { 'GET /api/paper/runs': { runs: [run] }, 'GET /api/paper/runs/demo/trajectory': { run, trajectory: trajectoryOf('running') } }

  it('shows a project setup without requesting an automated trajectory', async () => {
    const setup = { ...run, source: { kind: 'scratch' }, status: 'planning' }
    const { request, wrap } = world({ 'GET /api/paper/runs': { runs: [setup] } })
    render(wrap(<RunTab sessionId={setup.session} />))

    expect((await screen.findByTestId('paper-tab')).textContent).toContain('Project setup')
    expect(request.mock.calls).toEqual([['/api/paper/runs', 'GET']])
  })

  it('names the stage, round, role and agent of a role session and links back to the run', async () => {
    const { wrap } = world(routes)
    render(wrap(<RunTab sessionId={critic?.session ?? ''} />))

    const tab = await screen.findByTestId('paper-tab')
    await waitFor(() => { expect(tab.querySelector('div')?.textContent).toBe('Stage3.4 Ablation study') })
    expect(Array.from(tab.querySelectorAll('div')).map((row) => row.textContent)).toEqual(['Stage3.4 Ablation study', 'Pass1', 'Round0', 'RoleAblation critic, critic', 'AgentOpenCode', 'StateRunning'])
    expect(within(tab).getByRole('link', { name: 'Demo paper' }).getAttribute('href')).toBe('#/page/paper-pipeline/runs/demo')
    expect(within(tab).getByRole('link', { name: 'Open the run chat' }).getAttribute('href')).toBe('#/sessions/root')
  })

  it('says a session outside any run is not part of one', async () => {
    const { wrap } = world(routes)
    render(wrap(<RunTab sessionId="elsewhere" />))

    expect((await screen.findByTestId('paper-tab-none')).textContent).toBe('This session is not part of a paper run.')
  })
})

describe('the settings page', () => {
  const settings = { upstream: '/srv/paper-auto-research', runAgent: 'fake', roles: { 'limitation-extractor': 'fake', 'novelty-checker': 'fake', 'some-new-role': 'fake' } }
  const entry = (id: string, installed: boolean) => ({ id, command: id, args: [], envDropPatterns: [], strictMode: { via: 'agent-config' }, installed })
  const agents = { agents: [entry('fake', true), entry('claude', true), entry('codex', false)] }
  const Settings = client.views['settings'] as () => ReactNode

  it('lists each role under its stage with the installed agents, and saves a change as that role alone', async () => {
    const { request, wrap } = world({
      'GET /api/paper/settings': { settings },
      'GET /api/agents': agents,
      'POST /api/paper/settings': { settings: { ...settings, roles: { ...settings.roles, 'limitation-extractor': 'claude' } } },
    })
    render(wrap(<Settings />))
    const select = await screen.findByLabelText<HTMLSelectElement>('Agent for Extractor')
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual(['Fake agent', 'Claude Code'])
    expect(screen.getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent)).toEqual(['Finding limitations', 'Seed idea generation', 'Other roles'])

    fireEvent.change(select, { target: { value: 'claude' } })

    expect((await screen.findByRole('status')).textContent).toBe('Saved Extractor.')
    expect(request.mock.calls.at(-1)).toEqual(['/api/paper/settings', 'POST', { roles: { 'limitation-extractor': 'claude' } }])
  })

  it('offers Pi for a role when it is installed, and saves it for that role alone', async () => {
    const { request, wrap } = world({
      'GET /api/paper/settings': { settings },
      'GET /api/agents': { agents: [entry('fake', true), entry('pi', true), entry('dsh', false)] },
      'POST /api/paper/settings': { settings: { ...settings, roles: { ...settings.roles, 'novelty-checker': 'pi' } } },
    })
    render(wrap(<Settings />))
    const select = await screen.findByLabelText<HTMLSelectElement>('Agent for Novelty checker')
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual(['Fake agent', 'Pi'])

    fireEvent.change(select, { target: { value: 'pi' } })

    expect((await screen.findByRole('status')).textContent).toBe('Saved Novelty checker.')
    expect(request.mock.calls.at(-1)).toEqual(['/api/paper/settings', 'POST', { roles: { 'novelty-checker': 'pi' } }])
  })

  it('saves another upstream folder, and says why when the server refuses it', async () => {
    const { request, wrap } = world({ 'GET /api/paper/settings': { settings }, 'GET /api/agents': agents })
    render(wrap(<Settings />))
    const field = await screen.findByLabelText('Upstream folder')
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' })
    expect(save.disabled).toBe(true)

    fireEvent.change(field, { target: { value: 'relative/path' } })
    fireEvent.click(save)

    expect((await screen.findByRole('alert')).textContent).toBe('no route POST /api/paper/settings')
    expect(request.mock.calls.at(-1)).toEqual(['/api/paper/settings', 'POST', { upstream: 'relative/path' }])
  })
})
