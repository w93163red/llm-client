import { existsSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Session } from '@mishu/protocol'
import type { FileAttachment, ImageAttachment, UnsentMessage } from '@mishu/protocol'
import { AgentRegistry, AttachmentStore, SessionService } from '../src/index.ts'
import { SessionStore } from '../src/store.ts'
import { distinctPdf, distinctPng, removeDir, tempDir } from './helpers.ts'

let dir = ''
let store: SessionStore
let attachments: AttachmentStore
let agents: AgentRegistry
const opened: SessionService[] = []
beforeEach(async () => {
  dir = await tempDir('mishu-references-')
  store = await SessionStore.open({ dir })
  attachments = new AttachmentStore(dir)
  agents = await AgentRegistry.open({ dataDir: dir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1' } })
})
afterEach(async () => {
  for (const sessions of opened.splice(0)) await sessions.close()
  await removeDir(dir)
})

function serve(): SessionService {
  const sessions = new SessionService({ store, attachments, agents })
  opened.push(sessions)
  return sessions
}

const at = '2026-11-01T10:00:00.000Z'

function seed(id: string, unsent: UnsentMessage[] = []): void {
  store.save(Session.parse({ id, agent: 'fake', owner: 'ling', cwd: '/work', extraDirs: [], appMode: 'default', config: {}, title: id, titleLocked: false, started: false, unseen: false, unsent, gone: false, archivedAt: null, createdAt: at, updatedAt: at }))
}

function putPdf(seedNumber: number): FileAttachment {
  const bytes = distinctPdf(seedNumber)
  return { ...attachments.put(bytes, 'application/pdf'), mimeType: 'application/pdf', name: 'paper.pdf' }
}

function putPng(seedNumber: number): ImageAttachment {
  return { ...attachments.put(distinctPng(seedNumber), 'image/png'), mimeType: 'image/png' }
}

function growOld(...ids: string[]): void {
  const old = new Date(Date.now() - 2 * 3_600_000)
  for (const id of ids) utimesSync(attachments.pathOf(id) ?? join(dir, 'missing'), old, old)
}

const onDisk = (file: FileAttachment | ImageAttachment) => existsSync(attachments.pathOf(file.id) ?? join(dir, 'missing'))

describe('the attachments a session still refers to', () => {
  it('keeps the PDF of a PDF that two sessions used until the last of them is deleted', async () => {
    const pdf = putPdf(1)
    seed('first')
    seed('second')
    store.append('first', [{ kind: 'user', id: 'u1', text: 'read', images: [], files: [pdf] }], at)
    store.append('second', [{ kind: 'user', id: 'u2', text: 'read again', images: [], files: [pdf] }], at)
    const sessions = serve()

    await sessions.delete('first')
    expect(onDisk(pdf)).toBe(true)
    await sessions.delete('second')
    expect(onDisk(pdf)).toBe(false)
  })

  it('keeps the image and the PDF of a message that was not sent yet through the sweep', () => {
    const pdf = putPdf(2)
    const png = putPng(2)
    const stray = putPdf(3)
    seed('draft', [{ id: 'm1', text: 'later', images: [png], files: [pdf], at }])
    growOld(pdf.id, png.id, stray.id)

    expect(serve().sweepAttachments()).toBe(1)
    expect(onDisk(pdf)).toBe(true)
    expect(onDisk(png)).toBe(true)
    expect(onDisk(stray)).toBe(false)
  })
})
