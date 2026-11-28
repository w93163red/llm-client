import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SessionView } from '@mishu/protocol'
import type { BranchPreviewResponse } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { BranchMarker } from '../src/components/BranchMarker.tsx'
import { RewindDialog } from '../src/components/RewindDialog.tsx'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { BranchBlock } from '../src/conversation/reducer.ts'
import { CONTEXT_SENTENCE, FILES_LIMITS } from '../src/sessions/branches.ts'
import { MessageActionsProvider } from '../src/state/message-actions.tsx'
import type { MessageActions } from '../src/state/message-actions.tsx'
import { eventStream, NOW, summary } from './fixtures.ts'

const session = summary('s1', 'Fix the flaky test', 'idle')
const branched = (undoSnapshot?: string) =>
  SessionView.parse({ ...summary('b1', 'Branch', 'idle'), branch: { from: 's1', beforeUserId: 'u2', context: 'forked', replayPending: false, filesRestored: true, ...(undoSnapshot === undefined ? {} : { undoSnapshot }) } })
const changes = { added: ['new.md'], modified: ['a.ts', 'b.ts'], deleted: ['gone.ts'], more: 4 }

function dialog(preview: BranchPreviewResponse | Promise<BranchPreviewResponse>, over: { snapshot?: boolean; onSubmit?: (files: 'keep' | 'restore') => Promise<void> } = {}) {
  const load = vi.fn(() => Promise.resolve(preview))
  const onSubmit = over.onSubmit ?? vi.fn(() => Promise.resolve())
  render(<RewindDialog mode="rewind" session={session} userId="u1" snapshot={over.snapshot ?? true} load={load} onSubmit={onSubmit} onCancel={() => undefined} />)
  return { load, onSubmit }
}

describe('the rewind dialog', () => {
  it.each([
    ['forked', "The agent's memory is cut at this point."],
    ['replayed', 'This agent cannot cut its memory at a point. Mishu starts a new agent session and sends it the earlier messages as text; tool calls and file contents are not included.'],
    ['fresh', ''],
  ] as const)('says how the memory is rebuilt for a %s context', async (context, sentence) => {
    expect(CONTEXT_SENTENCE[context] ?? '').toBe(sentence)
    dialog({ context, files: { state: 'unchanged' } })
    await waitFor(() => { expect(screen.getByTestId('rewind-context').textContent).toBe(sentence) })
  })

  it('explains each group of files and gives the limits note verbatim', async () => {
    dialog({ context: 'forked', files: { state: 'restorable', changes } })
    await waitFor(() => { expect(screen.getByTestId<HTMLInputElement>('rewind-restore').disabled).toBe(false) })
    fireEvent.click(screen.getByTestId('rewind-restore'))
    expect(screen.getByTestId('rewind-count').textContent).toBe('8 files will change')
    expect(screen.getByTestId('file-changes-added').textContent).toBe('Will be deleted (1)new.md')
    expect(screen.getByTestId('file-changes-modified').textContent).toBe('Will be reverted (2)a.tsb.ts')
    expect(screen.getByTestId('file-changes-deleted').textContent).toBe('Will come back (1)gone.ts')
    expect(screen.getByTestId('file-changes-more').textContent).toBe('and 4 more')
    expect(screen.getByTestId('rewind-limits').textContent).toBe(
      'Restores files inside this folder that .gitignore does not ignore, whoever changed them. It does not undo files outside the folder, ignored files such as node_modules or .env, anything a command did besides writing files (installs, databases, network calls), or changes you made yourself after this point: those are overwritten, so check the list.',
    )
    expect(FILES_LIMITS).toBe(screen.getByTestId('rewind-limits').textContent)
  })

  it('disables the files choice and shows why when the preview is unavailable', async () => {
    const { onSubmit } = dialog({ context: 'forked', files: { state: 'unavailable', why: 'The folder is not a git repository and is too large to snapshot.' } })
    await waitFor(() => { expect(screen.getByTestId('rewind-restore-reason').textContent).toBe('The folder is not a git repository and is too large to snapshot.') })
    expect(screen.getByTestId<HTMLInputElement>('rewind-restore').disabled).toBe(true)
    expect(screen.getByTestId<HTMLInputElement>('rewind-keep').checked).toBe(true)
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    await waitFor(() => { expect(onSubmit).toHaveBeenCalledExactlyOnceWith('keep') })
  })

  it('says nothing changes when the files are unchanged', async () => {
    dialog({ context: 'forked', files: { state: 'unchanged' } })
    await waitFor(() => { expect(screen.getByTestId<HTMLInputElement>('rewind-restore').disabled).toBe(false) })
    fireEvent.click(screen.getByTestId('rewind-restore'))
    expect(screen.getByTestId('rewind-no-files').textContent).toBe('No files change.')
  })

  it('keeps the dialog open and shows the failure when the branch is refused', async () => {
    dialog({ context: 'forked', files: { state: 'unchanged' } }, { onSubmit: () => Promise.reject(new Error('the agent could not fork')) })
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    expect((await screen.findByTestId('dialog-error')).textContent).toBe('the agent could not fork')
    expect(screen.getByTestId<HTMLButtonElement>('dialog-confirm').disabled).toBe(false)
  })

  it('shows the load failure instead of the memory sentence', async () => {
    const load = () => Promise.reject(new Error('preview failed'))
    render(<RewindDialog mode="rewind" session={session} userId="u1" snapshot load={load} onSubmit={() => Promise.resolve()} onCancel={() => undefined} />)
    await waitFor(() => { expect(screen.getByTestId('rewind-context').textContent).toBe('preview failed') })
    expect(screen.getByTestId<HTMLInputElement>('rewind-restore').disabled).toBe(true)
  })
})

function actions(over: Partial<MessageActions> = {}): MessageActions {
  return {
    session,
    sessions: [session],
    blocked: undefined,
    editing: null,
    copy: () => undefined,
    startEdit: () => undefined,
    cancelEdit: () => undefined,
    submitEdit: () => Promise.resolve(),
    rewind: () => undefined,
    retry: () => undefined,
    open: () => undefined,
    preview: () => Promise.resolve({ context: 'forked', files: { state: 'unchanged' } }),
    undoFiles: () => Promise.resolve(),
    ...over,
  }
}

const block = (over: Partial<BranchBlock> = {}): BranchBlock => ({ type: 'branch', from: 's1', fromTitle: 'Fix the flaky test', beforeUserId: 'u2', context: 'forked', filesRestored: false, ...over })

describe('the branch marker', () => {
  it('shows a link to the source with its current title and the context line', () => {
    const open = vi.fn()
    render(<MessageActionsProvider value={actions({ open, session: summary('b1', 'Branch', 'idle'), sessions: [session] })}><BranchMarker block={block({ context: 'replayed' })} /></MessageActionsProvider>)
    expect(screen.getByTestId('branch-marker').textContent).toContain('Branched from Fix the flaky test')
    expect(screen.getByTestId('branch-context').textContent).toBe('Earlier messages were sent to the agent as text')
    fireEvent.click(screen.getByTestId('branch-source-link'))
    expect(open).toHaveBeenCalledExactlyOnceWith('s1')
  })

  it('shows plain text and (deleted) when the source is gone, and no context line for a fresh start', () => {
    render(<MessageActionsProvider value={actions({ sessions: [] })}><BranchMarker block={block({ context: 'fresh' })} /></MessageActionsProvider>)
    expect(screen.queryByTestId('branch-source-link')).toBeNull()
    expect(screen.getByTestId('branch-marker').textContent).toBe('Branched from Fix the flaky test (deleted)')
    expect(screen.queryByTestId('branch-context')).toBeNull()
  })

  it('shows the notice text the server wrote', () => {
    render(<MessageActionsProvider value={actions()}><BranchMarker block={block({ notice: 'The agent could not fork at that point.' })} /></MessageActionsProvider>)
    expect(screen.getByTestId('branch-notice').textContent).toBe('The agent could not fork at that point.')
  })

  it('offers Undo file restore only while the session has an undo snapshot', async () => {
    const withUndo = branched('snap')
    const undoFiles = vi.fn(() => Promise.resolve())
    const { unmount } = render(<MessageActionsProvider value={actions({ session: withUndo, undoFiles })}><BranchMarker block={block({ filesRestored: true })} /></MessageActionsProvider>)
    expect(screen.getByTestId('branch-files').textContent).toContain('Files were restored to before this message')
    fireEvent.click(screen.getByTestId('branch-undo-files'))
    await waitFor(() => { expect(screen.getByTestId('branch-files').textContent).toBe('Files are back as they were') })
    expect(undoFiles).toHaveBeenCalledOnce()
    unmount()

    const spent = branched()
    render(<MessageActionsProvider value={actions({ session: spent })}><BranchMarker block={block({ filesRestored: true })} /></MessageActionsProvider>)
    expect(screen.getByTestId('branch-files').textContent).toBe('Files were restored to before this message')
    expect(screen.queryByTestId('branch-undo-files')).toBeNull()
  })

  it('shows why an undo failed', async () => {
    const withUndo = branched('snap')
    render(<MessageActionsProvider value={actions({ session: withUndo, undoFiles: () => Promise.reject(new Error('the snapshot was pruned')) })}><BranchMarker block={block({ filesRestored: true })} /></MessageActionsProvider>)
    fireEvent.click(screen.getByTestId('branch-undo-files'))
    expect((await screen.findByTestId('branch-undo-error')).textContent).toBe('the snapshot was pruned')
  })
})

describe('the transcript without message actions', () => {
  it('still draws the marker row and no bar', () => {
    const next = eventStream()
    const state = [
      { kind: 'user', id: 'u1', text: 'hello', images: [] },
      { kind: 'branch', from: 's1', fromTitle: 'Source', beforeUserId: 'u2', context: 'fresh', filesRestored: false },
    ].reduce((current, body) => conversationReducer(current, { type: 'event', event: next(body) }), initialConversation)
    render(<Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={NOW} onOpenShells={() => undefined} />)
    expect(screen.getByTestId('branch-marker').textContent).toBe('Branched from Source')
    expect(screen.queryByTestId('user-bar')).toBeNull()
  })
})

describe('the editor', () => {
  it('keeps showing the original attachments while the text is edited', () => {
    const next = eventStream()
    const id = 'c'.repeat(64)
    const state = [{ kind: 'user', id: 'u1', text: 'read this', images: [], files: [{ id, mimeType: 'application/pdf', bytes: 8, name: 'paper.pdf' }] }].reduce(
      (current, body) => conversationReducer(current, { type: 'event', event: next(body) }),
      initialConversation,
    )
    render(
      <MessageActionsProvider value={actions({ editing: 'u1' })}>
        <Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={NOW} onOpenShells={() => undefined} />
      </MessageActionsProvider>,
    )
    expect(screen.getByTestId<HTMLTextAreaElement>('edit-input').value).toBe('read this')
    expect(screen.getByTestId('pdf-chip').textContent).toContain('paper.pdf')
    expect(screen.getByTestId('edit-attachments-note').textContent).toBe('The attachments stay with the message.')
    expect(screen.queryByTestId('user-bubble')).toBeNull()
  })
})

describe('the mock backend', () => {
  it('refuses to branch a running session or a sub-session, and an unknown message', async () => {
    const api = createMockApi()
    await expect(api.branch('s-fix-flaky', { userId: 'u2', action: 'rewind', files: 'keep' })).rejects.toThrow('stop the turn first')
    await expect(api.branch('s-timers', { userId: 'u1', action: 'rewind', files: 'keep' })).rejects.toThrow('branch its parent session instead')
    await expect(api.branch('s-rewind', { userId: 'nope', action: 'rewind', files: 'keep' })).rejects.toThrow('no message nope')
  })

  it('rewinds into a session that holds the earlier events, a branch row and the draft, and sends nothing', async () => {
    const api = createMockApi()
    const { session: branched, draft, sent } = await api.branch('s-rewind', { userId: 'u2', action: 'rewind', files: 'restore' })
    expect(draft).toContain('Add a `random` option')
    expect(sent).toBe(false)
    expect(branched.branch).toEqual({ from: 's-rewind', beforeUserId: 'u2', context: 'forked', replayPending: false, filesRestored: true, undoSnapshot: expect.any(String) as string })
    const seen: string[] = []
    const close = api.openEvents(branched.id, { onEvent: (event) => { seen.push(`${event.kind}${event.carried === true ? '*' : ''}`) }, onReset: () => undefined, onSynced: () => undefined, onCursor: () => undefined, onProblem: () => undefined })
    await waitFor(() => { expect(seen.at(-1)).toBe('branch') })
    close()
    expect(seen).toEqual(['commands*', 'user*', 'status*', 'assistant*', 'status*', 'branch'])
    await api.undoBranchFiles(branched.id)
    expect((await api.listSessions()).find((s) => s.id === branched.id)?.branch?.undoSnapshot).toBeUndefined()
    await expect(api.undoBranchFiles(branched.id)).rejects.toThrow('no file restore to undo')
  })

  it('answers the preview with a snapshot only for the message that has one', async () => {
    const api = createMockApi()
    expect((await api.branchPreview('s-rewind', 'u2')).files.state).toBe('restorable')
    expect(await api.branchPreview('s-rewind', 'u1')).toEqual({ context: 'fresh', files: { state: 'unavailable', why: expect.any(String) as string } })
  })
})
