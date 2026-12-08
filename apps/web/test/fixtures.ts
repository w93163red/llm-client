import { fireEvent, screen } from '@testing-library/react'
import { vi } from 'vitest'
import { ImageAttachment, Session, SessionView, StoredAttachment, TranscriptEvent } from '@mishu/protocol'
import type { LiveStatus } from '@mishu/protocol'
import type { ComponentProps } from 'react'
import type { Rail } from '../src/components/Rail.tsx'

export function eventStream(start = 0) {
  let seq = start
  return (body: Record<string, unknown>): TranscriptEvent =>
    TranscriptEvent.parse({ seq: seq++, ts: '2026-11-10T11:58:48.000Z', ...body })
}

export const NOW = Date.parse('2026-11-10T12:00:00.000Z')

export function summary(id: string, title: string, status: LiveStatus, over: { agent?: string; parent?: string; unseen?: boolean; runningAgo?: number; updatedAgo?: number; waitingFor?: string; waitingAt?: string; steerable?: boolean } = {}) {
  const iso = (agoSeconds: number) => new Date(NOW - agoSeconds * 1000).toISOString()
  return SessionView.parse({
    ...Session.parse({
      id,
      agent: over.agent ?? 'claude',
      owner: 'local',
      cwd: '/Users/demo/code/relay-sdk',
      extraDirs: [],
      appMode: 'code',
      config: {},
      title,
      titleLocked: true,
      started: true,
      unseen: over.unseen ?? false,
      unsent: [],
      gone: false,
      archivedAt: null,
      ...(over.parent === undefined ? {} : { parent: over.parent }),
      createdAt: iso(1000),
      updatedAt: iso(over.updatedAgo ?? 10),
    }),
    status,
    ...(over.runningAgo === undefined ? {} : { runningSince: iso(over.runningAgo) }),
    ...(over.waitingFor === undefined ? {} : { waitingFor: over.waitingFor }),
    ...(over.waitingAt === undefined ? {} : { waitingAt: over.waitingAt }),
    ...(over.steerable === true ? { steerable: true } : {}),
  })
}

export function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() { return data.size },
    clear: () => { data.clear() },
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => { data.delete(key) },
    setItem: (key, value) => { data.set(key, value) },
  }
}

export const ref = (seed: string): ImageAttachment => ImageAttachment.parse({ id: seed.repeat(64).slice(0, 64), mimeType: 'image/png', bytes: 7 })

export const storedPdf = (seed: string, bytes = 1200): StoredAttachment => StoredAttachment.parse({ id: seed.repeat(64).slice(0, 64), mimeType: 'application/pdf', bytes })

export const pdf = (name = 'paper.pdf', type = 'application/pdf') => new File([new TextEncoder().encode('%PDF-1.7')], name, { type })

export const png = (name = 'shot.png') => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' })

export const paste = (files: File[]) =>
  fireEvent.paste(screen.getByLabelText('Message'), { clipboardData: { items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })) } })

export const withPassThroughNormalize = <Original extends object>(original: Original) => ({
  ...original,
  normalizeImage: (file: Blob) => Promise.resolve(file),
})

export function stubObjectUrls(): void {
  let n = 0
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => `blob:fake/${String(++n)}`, revokeObjectURL: () => undefined }))
}

export function railProps(overrides: Partial<ComponentProps<typeof Rail>> = {}): ComponentProps<typeof Rail> {
  return {
    theme: 'light',
    onCycleTheme: () => undefined,
    settingsOpen: false,
    onOpenSettings: () => undefined,
    searchOpen: false,
    onOpenChat: () => undefined,
    onOpenSearch: () => undefined,
    pluginsOpen: false,
    onOpenPlugins: () => undefined,
    terminalOpen: false,
    onToggleTerminal: () => undefined,
    pluginEntries: [],
    activePage: null,
    onOpenPage: () => undefined,
    ...overrides,
  }
}

export function setTabVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

export function resetTabVisibility(): void {
  Reflect.deleteProperty(document, 'visibilityState')
}

export function typeFolder(path: string) {
  fireEvent.click(screen.getByTestId('folder-trigger'))
  const input = screen.getByLabelText('Folder path')
  fireEvent.change(input, { target: { value: path } })
  fireEvent.keyDown(input, { key: 'Enter' })
}
