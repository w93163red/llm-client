import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentInfo, ImageAttachment } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { NewSession } from '../src/components/NewSession.tsx'
import { ApiProvider } from '../src/state/api-context.tsx'
import { summary } from './fixtures.ts'

vi.mock('../src/attachments/normalize.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/attachments/normalize.ts')>()),
  normalizeImage: (file: Blob) => Promise.resolve(file),
}))

const ref = (seed: string) => ImageAttachment.parse({ id: seed.repeat(64).slice(0, 64), mimeType: 'image/png', bytes: 7 })
const agent = (id: 'claude' | 'codex', image: boolean | undefined) =>
  AgentInfo.parse({
    id, command: id, args: [], envDropPatterns: [], strictMode: { via: 'agent-config' }, installed: true,
    ...(image === undefined ? {} : { capabilities: { promptCapabilities: { image } } }),
  })

const png = (name = 'shot.png') => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' })
const paste = (files: File[]) =>
  fireEvent.paste(screen.getByLabelText('Message'), { clipboardData: { items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })) } })

function mount(over: Partial<Api> = {}, agents = [agent('claude', true), agent('codex', false)]) {
  const created = summary('s9', 'New session', 'idle')
  const createSession = vi.fn<Api['createSession']>(() => Promise.resolve(created))
  const prompt = vi.fn<Api['prompt']>(() => Promise.resolve())
  const onCreated = vi.fn()
  const api: Api = { ...createMockApi(), listAgents: () => Promise.resolve(agents), createSession, prompt, ...over }
  render(
    <ApiProvider api={api}>
      <NewSession api={api} sessions={[]} onCreated={onCreated} />
    </ApiProvider>,
  )
  return { createSession, prompt, onCreated }
}

const ready = async () => {
  await screen.findByText('Claude Code')
  fireEvent.change(screen.getByLabelText('Folder'), { target: { value: '/work/app' } })
  await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
}

beforeEach(() => {
  let n = 0
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => `blob:fake/${String(++n)}`, revokeObjectURL: () => undefined }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('attaching an image on the welcome screen', () => {
  it('uploads, shows a thumbnail, lets it be removed, and sends the image ids with the first prompt', async () => {
    const uploaded = ref('a')
    const uploadImage = vi.fn<Api['uploadImage']>(() => Promise.resolve(uploaded))
    const { createSession, prompt, onCreated } = mount({ uploadImage })
    await ready()

    paste([png()])
    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('ready') })
    expect(screen.getByTestId('image-thumb').querySelector('img')?.getAttribute('src')).toBe('blob:fake/1')
    fireEvent.click(screen.getByTestId('attachment-remove'))
    expect(screen.queryByTestId('attachment')).toBeNull()

    paste([png()])
    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('ready') })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'what is this' } })
    fireEvent.click(screen.getByTestId('start-button'))

    await waitFor(() => { expect(onCreated).toHaveBeenCalledOnce() })
    expect(createSession).toHaveBeenCalledExactlyOnceWith({ agent: 'claude', cwd: '/work/app' })
    expect(prompt).toHaveBeenCalledExactlyOnceWith('s9', 'what is this', [uploaded.id])
  })

  it('starts from an image alone, but not while the upload is still running', async () => {
    let finish: (value: ImageAttachment) => void = () => undefined
    const uploadImage = vi.fn<Api['uploadImage']>(() => new Promise((resolve) => { finish = resolve }))
    const { prompt, onCreated } = mount({ uploadImage })
    await ready()

    fireEvent.drop(screen.getByTestId('new-composer'), { dataTransfer: { types: ['Files'], files: [png()] } })
    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('uploading') })
    expect(screen.getByTestId<HTMLButtonElement>('start-button').disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'with text' } })
    expect(screen.getByTestId<HTMLButtonElement>('start-button').disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: '' } })
    finish(ref('b'))
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('start-button').disabled).toBe(false) })
    fireEvent.click(screen.getByTestId('start-button'))

    await waitFor(() => { expect(onCreated).toHaveBeenCalledOnce() })
    expect(prompt).toHaveBeenCalledExactlyOnceWith('s9', '', [ref('b').id])
  })

  it('follows the selected agent: a disabled control with the reason, and no upload from a paste', async () => {
    const uploadImage = vi.fn<Api['uploadImage']>()
    mount({ uploadImage }, [agent('codex', false)])
    await screen.findByText('Codex')

    const button = screen.getByTestId<HTMLButtonElement>('attach-button')
    await waitFor(() => { expect(button.getAttribute('data-reason')).toBe('Codex does not accept image attachments') })
    expect(button.disabled).toBe(true)
    paste([png()])
    expect((await screen.findByTestId('attachment-notice')).textContent).toBe('Codex does not accept image attachments')
    expect(uploadImage).not.toHaveBeenCalled()
  })

  it('says to choose an agent when none is installed, and attaches nothing', async () => {
    mount({}, [])
    const button = await screen.findByTestId<HTMLButtonElement>('attach-button')
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('data-reason')).toBe('Choose an agent to attach images')
  })

  it('refuses to start with images that the newly picked agent cannot take, and says why', async () => {
    const { createSession } = mount({ uploadImage: () => Promise.resolve(ref('c')) })
    await ready()
    paste([png()])
    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('ready') })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'look' } })

    fireEvent.click(screen.getByTestId('agent-picker'))
    fireEvent.click(screen.getByTestId('agent-option-codex'))
    await waitFor(() => { expect(screen.getByText('Codex does not accept image attachments. Remove the images to send.')).toBeTruthy() })
    expect(screen.getByTestId<HTMLButtonElement>('start-button').disabled).toBe(true)

    fireEvent.click(screen.getByTestId('attachment-remove'))
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('start-button').disabled).toBe(false) })
    expect(createSession).not.toHaveBeenCalled()
  })

  it('keeps the images when the first prompt fails, and sends them again on retry without a second session', async () => {
    const prompt = vi.fn<Api['prompt']>().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(undefined)
    const { createSession, onCreated } = mount({ uploadImage: () => Promise.resolve(ref('d')), prompt })
    await ready()
    paste([png()])
    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('ready') })
    fireEvent.click(screen.getByTestId('start-button'))
    await screen.findByText('The session was created but the message was not sent: busy')
    expect(screen.getAllByTestId('attachment')).toHaveLength(1)

    fireEvent.click(screen.getByTestId('start-button'))
    await waitFor(() => { expect(onCreated).toHaveBeenCalledOnce() })
    expect(createSession).toHaveBeenCalledOnce()
    expect(prompt).toHaveBeenLastCalledWith('s9', '', [ref('d').id])
  })
})
