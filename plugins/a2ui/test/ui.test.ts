import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionError } from '@mishu/acp-runtime'
import { parseActionMessage } from '@mishu/protocol'
import type { A2uiAction } from '@mishu/protocol'
import { liveSurfaces } from '../src/check.ts'
import { boot, components, create, directive, FORM, lastAssistantText, newRoot, removeDir, say, tempDir, uiEvents, userEvents, waitFor } from './helpers.ts'
import type { Runtime } from './helpers.ts'

let dir = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await tempDir()
})
afterEach(async () => {
  for (const runtime of running.splice(0)) {
    await runtime.sessions.close()
    await runtime.host.dispose()
  }
  await removeDir(dir)
})

async function start(): Promise<Runtime> {
  const runtime = await boot(dir)
  running.push(runtime)
  return runtime
}

const showForm = directive('show_ui', { messages: [create('form', { components: FORM, dataModel: { choice: [], status: '' } })] })
const action: A2uiAction = { name: 'pick', surfaceId: 'form', sourceComponentId: 'send', context: { choice: ['b'] } }

describe('show_ui through the agent', () => {
  it('appends one ui event for the surface and answers at once', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)

    await say(runtime.sessions, root.id, showForm)

    const [event, ...others] = uiEvents(runtime.sessions, root.id)
    expect(others).toEqual([])
    expect(event).toMatchObject({ surfaceId: 'form' })
    expect(event?.messages).toHaveLength(1)
    expect(lastAssistantText(runtime.sessions, root.id)).toContain('Shown to the user: form')
  })

  it('stores the placement of a created surface on its ui event', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)

    await say(runtime.sessions, root.id, directive('show_ui', { placement: 'panel', messages: [create('guide', { components: FORM, dataModel: { choice: [], status: '' } })] }))
    await say(runtime.sessions, root.id, directive('show_ui', { placement: 'panel', messages: [{ version: '1.0', updateDataModel: { surfaceId: 'guide', path: '/status', value: 'more' } }] }))
    await say(runtime.sessions, root.id, showForm)

    const events = uiEvents(runtime.sessions, root.id)
    expect(events.map(({ surfaceId, placement }) => [surfaceId, placement])).toEqual([['guide', 'panel'], ['guide', undefined], ['form', undefined]])
  })

  it('rejects a placement that is neither inline nor panel and shows nothing', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)

    await say(runtime.sessions, root.id, directive('show_ui', { placement: 'sidebar', messages: [create('guide', { components: FORM })] }))

    expect(uiEvents(runtime.sessions, root.id)).toEqual([])
    expect(lastAssistantText(runtime.sessions, root.id)).toContain('tool show_ui failed')
  })

  it('returns a tool error that names the JSON pointer and appends nothing for an invalid call', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)

    await say(runtime.sessions, root.id, directive('show_ui', { messages: [create('form'), components('form', [{ id: 'root', component: 'Text', text: 5 }])] }))

    expect(uiEvents(runtime.sessions, root.id)).toEqual([])
    const reply = lastAssistantText(runtime.sessions, root.id)
    expect(reply).toContain('tool show_ui failed')
    expect(reply).toContain('/messages/1/updateComponents/components/0/text')
  })

  it('refuses a second createSurface for a surface that is shown and an update for one that is not', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    await say(runtime.sessions, root.id, showForm)

    await say(runtime.sessions, root.id, showForm)
    expect(lastAssistantText(runtime.sessions, root.id)).toContain('already exists')

    await say(runtime.sessions, root.id, directive('show_ui', { messages: [{ version: '1.0', updateDataModel: { surfaceId: 'other', path: '/x', value: 1 } }] }))
    expect(lastAssistantText(runtime.sessions, root.id)).toContain('UNKNOWN_SURFACE')
    expect(uiEvents(runtime.sessions, root.id)).toHaveLength(1)
  })

  it('records an update on the same surface, then a delete, and refuses an update after it', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    await say(runtime.sessions, root.id, showForm)

    await say(runtime.sessions, root.id, directive('show_ui', { messages: [{ version: '1.0', updateDataModel: { surfaceId: 'form', path: '/status', value: 'thanks' } }] }))
    await say(runtime.sessions, root.id, directive('show_ui', { messages: [{ version: '1.0', deleteSurface: { surfaceId: 'form' } }] }))
    await say(runtime.sessions, root.id, directive('show_ui', { messages: [{ version: '1.0', updateDataModel: { surfaceId: 'form', path: '/status', value: 'late' } }] }))

    const events = uiEvents(runtime.sessions, root.id)
    expect(events.map((e) => [e.surfaceId, Object.keys(e.messages[0] ?? {}).filter((key) => key !== 'version')[0]])).toEqual([
      ['form', 'createSurface'],
      ['form', 'updateDataModel'],
      ['form', 'deleteSurface'],
    ])
    expect(liveSurfaces(runtime.sessions.events(root.id)).size).toBe(0)
    expect(lastAssistantText(runtime.sessions, root.id)).toContain('UNKNOWN_SURFACE')
  })

  it('keeps the events after a restart and still accepts an update and an action for the surface', async () => {
    const first = await start()
    const root = await newRoot(first)
    await say(first.sessions, root.id, directive('show_ui', { placement: 'panel', messages: [create('form', { components: FORM, dataModel: { choice: [], status: '' } })] }))
    await first.sessions.close()
    await first.host.dispose()
    running.splice(0)

    const second = await start()

    expect(uiEvents(second.sessions, root.id)).toHaveLength(1)
    expect(uiEvents(second.sessions, root.id)[0]?.placement).toBe('panel')
    expect(second.ui.show(root.id, [{ version: '1.0', updateDataModel: { surfaceId: 'form', path: '/status', value: 'back' } }]).ok).toBe(false)
    await say(second.sessions, root.id, directive('show_ui', { messages: [{ version: '1.0', updateDataModel: { surfaceId: 'form', path: '/status', value: 'back' } }] }))
    expect(uiEvents(second.sessions, root.id)).toHaveLength(2)
    expect((await second.ui.act(root.id, action)).kind).toBe('started')
  })
})

describe('show_ui outside a turn', () => {
  it('is refused when the session is not running a turn', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)

    const shown = runtime.ui.show(root.id, [create('form')])

    expect(shown).toMatchObject({ ok: false })
    expect(uiEvents(runtime.sessions, root.id)).toEqual([])
  })
})

describe('an action on a surface', () => {
  it('starts a turn at once when the agent is idle, as a user message with the a2ui origin, and the agent can answer by updating the surface', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    await say(runtime.sessions, root.id, showForm)

    const submission = await runtime.ui.act(root.id, action)

    expect(submission.kind).toBe('started')
    if (submission.kind === 'started') await submission.turn.done
    const [, acted] = userEvents(runtime.sessions, root.id)
    expect(acted?.origin).toBe('a2ui')
    expect(parseActionMessage(acted?.text ?? '')).toEqual(action)
    const update = uiEvents(runtime.sessions, root.id).at(-1)
    expect(update?.messages[0]).toMatchObject({ updateDataModel: { surfaceId: 'form', path: '/status' } })
  })

  it('carries the summary on the user message it starts and keeps the text the agent receives free of it', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    await say(runtime.sessions, root.id, showForm)
    const summary = { label: 'Send', fields: [{ label: 'Name', value: 'Ling' }] }

    const submission = await runtime.ui.act(root.id, action, summary)

    if (submission.kind === 'started') await submission.turn.done
    const acted = userEvents(runtime.sessions, root.id).at(-1)
    expect(acted?.actionSummary).toEqual(summary)
    expect(acted?.text).not.toContain('Ling')
    expect(parseActionMessage(acted?.text ?? '')).toEqual(action)
  })

  it('keeps the summary on a queued action and on the user message it becomes', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    await say(runtime.sessions, root.id, showForm)
    await runtime.sessions.submit(root.id, 'slow')
    await waitFor(() => runtime.sessions.get(root.id)?.status === 'running', 'the turn to run')
    const summary = { label: 'Send', fields: [{ label: 'Name', value: 'Ling' }] }

    const submission = await runtime.ui.act(root.id, action, summary)

    expect(submission.kind === 'queued' && submission.message.actionSummary).toEqual(summary)
    expect(runtime.sessions.get(root.id)?.unsent[0]?.actionSummary).toEqual(summary)
    await waitFor(() => userEvents(runtime.sessions, root.id).some((e) => e.origin === 'a2ui'), 'the queued action to be sent')
    expect(userEvents(runtime.sessions, root.id).find((e) => e.origin === 'a2ui')?.actionSummary).toEqual(summary)
  })

  it('queues behind a running turn and is sent, with its origin, when the turn ends', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    await say(runtime.sessions, root.id, showForm)
    await runtime.sessions.submit(root.id, 'slow')
    await waitFor(() => runtime.sessions.get(root.id)?.status === 'running', 'the turn to run')

    const submission = await runtime.ui.act(root.id, action)

    expect(submission.kind).toBe('queued')
    expect(submission.kind === 'queued' && submission.message.origin).toBe('a2ui')
    expect(runtime.sessions.get(root.id)?.unsent).toHaveLength(1)
    await waitFor(() => userEvents(runtime.sessions, root.id).some((e) => e.origin === 'a2ui'), 'the queued action to be sent')
    expect(runtime.sessions.get(root.id)?.unsent).toEqual([])
  })

  it('is refused for a surface that is not shown and for an unknown session', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)

    await expect(runtime.ui.act(root.id, action)).rejects.toMatchObject({ code: 'conflict' })
    await expect(runtime.ui.act('missing', action)).rejects.toBeInstanceOf(SessionError)
  })
})
