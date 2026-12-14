import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FILE_LIMITS, IMAGE_LIMITS } from '@mishu/protocol'
import type { AgentId, AttachmentMime, PromptFile, StoredAttachment } from '@mishu/protocol'
import { formatBytes } from '../lib/format.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { useMaybeApi } from '../state/api-context.tsx'
import { normalizeImage } from './normalize.ts'
import type { PromptOutcome } from './outcome.ts'
import { acceptedType, notAcceptedMessage, typeOf } from './types.ts'

type Content =
  | { readonly kind: 'image'; readonly previewUrl: string }
  | { readonly kind: 'pdf'; readonly size: number }

type Upload =
  | { readonly state: 'uploading' }
  | { readonly state: 'ready'; readonly attachment: StoredAttachment }
  | { readonly state: 'failed'; readonly error: string }

export type TrayItem = { readonly key: string; readonly name: string } & Content & Upload

type Support = { readonly ok: true } | { readonly ok: false; readonly reason: string }

interface Sent {
  readonly items: readonly TrayItem[]
  readonly text: string
  readonly mentions: readonly string[]
  readonly users: number
  readonly turns: number
}

export interface Picker {
  readonly available: boolean
  readonly support: Support
  add(files: readonly File[]): void
}

export interface Attachments {
  readonly picker: Picker
  readonly items: readonly TrayItem[]
  readonly available: boolean
  readonly support: Support
  readonly notice: string | null
  readonly images: readonly string[]
  readonly files: readonly PromptFile[]
  readonly settled: boolean
  add(files: readonly File[]): void
  remove(key: string): void
  take(text: string, mentions?: readonly string[]): Sent
  restore(sent: Sent): void
}

interface AttachmentsOptions {
  readonly agent: AgentId | null
  readonly outcome?: PromptOutcome | undefined
  readonly onRejected?: (text: string, reason: string, mentions: readonly string[]) => void
}

const release = (items: readonly TrayItem[]) => {
  for (const item of items) if (item.kind === 'image' && item.previewUrl.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl)
}

const PASTED_IMAGE = 'Pasted image'
const UNNAMED_PDF = 'document.pdf'

function tooLarge(name: string, size: number, mime: AttachmentMime): string | null {
  const { uploadCap } = typeOf(mime)
  return size > uploadCap ? `${name} is larger than ${formatBytes(uploadCap)}` : null
}

export function useAttachments({ agent, outcome, onRejected }: AttachmentsOptions): Attachments {
  const api = useMaybeApi()
  const [items, setItems] = useState<readonly TrayItem[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [reported, setReported] = useState<boolean | null | undefined>(null)
  const counter = useRef(0)
  const mounted = useRef(true)
  const itemsRef = useRef(items)
  const pending = useRef<Sent | null>(null)
  const latest = useRef(outcome)
  itemsRef.current = items
  latest.current = outcome

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      release(itemsRef.current)
      if (pending.current !== null) release(pending.current.items)
    }
  }, [])

  useEffect(() => {
    setReported(null)
    if (api === null || agent === null) return undefined
    let current = true
    api.listAgents().then(
      (agents) => { if (current) setReported(agents.find((entry) => entry.id === agent)?.capabilities?.promptCapabilities?.image) },
      () => { if (current) setReported(undefined) },
    )
    return () => { current = false }
  }, [api, agent])

  const support = useMemo<Support>(() => {
    const name = agent === null ? '' : AGENT_NAMES[agent]
    return api === null ? { ok: false, reason: 'Image attachments are not available here' }
      : agent === null ? { ok: false, reason: 'Choose an agent to attach images' }
      : reported === null ? { ok: false, reason: `Checking whether ${name} accepts images` }
      : reported === true ? { ok: true }
      : reported === false ? { ok: false, reason: `${name} does not accept image attachments` }
      : { ok: false, reason: `${name} has not said whether it accepts images` }
  }, [api, agent, reported])

  const settle = useCallback((key: string, next: (item: TrayItem) => TrayItem) => {
    if (mounted.current) setItems((all) => all.map((item) => (item.key === key ? next(item) : item)))
  }, [])

  const add = useCallback((files: readonly File[]) => {
    if (api === null || files.length === 0) return
    const have = (kind: TrayItem['kind']) => itemsRef.current.filter((item) => item.kind === kind).length
    const room = { image: IMAGE_LIMITS.perPrompt - have('image'), pdf: FILE_LIMITS.perPrompt - have('pdf') }
    const refused: string[] = []
    const taken: { file: File; mime: AttachmentMime }[] = []
    for (const file of files) {
      const mime = acceptedType(file)
      if (mime === null) {
        refused.push(notAcceptedMessage(file.name))
        continue
      }
      const kind = typeOf(mime).kind === 'image' ? 'image' : 'pdf'
      const tooBig = kind === 'pdf' ? tooLarge(file.name === '' ? UNNAMED_PDF : file.name, file.size, mime) : null
      if (kind === 'image' && !support.ok) refused.push(support.reason)
      else if (tooBig !== null) refused.push(tooBig)
      else if (room[kind] <= 0) refused.push(kind === 'image' ? `A message can carry ${String(IMAGE_LIMITS.perPrompt)} images at most` : `A message can carry ${String(FILE_LIMITS.perPrompt)} PDFs at most`)
      else {
        room[kind] -= 1
        taken.push({ file, mime })
      }
    }
    setNotice(refused[0] ?? null)
    const added: TrayItem[] = taken.map(({ file, mime }) => {
      const key = `attachment-${String(++counter.current)}`
      return typeOf(mime).kind === 'image'
        ? { key, name: file.name === '' ? PASTED_IMAGE : file.name, kind: 'image', previewUrl: URL.createObjectURL(file), state: 'uploading' }
        : { key, name: file.name === '' ? UNNAMED_PDF : file.name, kind: 'pdf', size: file.size, state: 'uploading' }
    })
    setItems((all) => [...all, ...added])
    for (const [index, { file, mime }] of taken.entries()) {
      const key = added[index]?.key ?? ''
      const label = added[index]?.name ?? 'The file'
      const prepared = typeOf(mime).kind === 'image' ? normalizeImage(file) : Promise.resolve(file.type === mime ? file : new Blob([file], { type: mime }))
      void prepared
        .then((blob) => {
          const refusal = tooLarge(label, blob.size, mime)
          if (refusal !== null) throw new Error(refusal)
          return api.uploadAttachment(blob)
        })
        .then(
          (attachment) => { settle(key, (item) => ({ ...item, state: 'ready', attachment })) },
          (error: unknown) => {
            const reason = error instanceof Error ? error.message : String(error)
            settle(key, (item) => ({ ...item, state: 'failed', error: reason }))
            if (mounted.current) setNotice(`${label}: ${reason}`)
          },
        )
    }
  }, [api, settle, support])

  const remove = useCallback((key: string) => {
    setItems((all) => {
      release(all.filter((item) => item.key === key))
      return all.filter((item) => item.key !== key)
    })
    setNotice(null)
  }, [])

  const restore = useCallback((sent: Sent) => {
    if (pending.current === sent) pending.current = null
    setItems(sent.items)
  }, [])

  const take = useCallback((text: string, mentions: readonly string[] = []): Sent => {
    const sent: Sent = { items: itemsRef.current, text, mentions, users: latest.current?.users ?? 0, turns: latest.current?.turns ?? 0 }
    pending.current = sent.items.length > 0 || mentions.length > 0 ? sent : null
    setItems([])
    setNotice(null)
    return sent
  }, [])

  useEffect(() => {
    const watched = pending.current
    if (watched === null || outcome === undefined || outcome.users <= watched.users) return
    if (outcome.rejection !== null) {
      pending.current = null
      setItems(watched.items)
      onRejected?.(watched.text, outcome.rejection, watched.mentions)
    } else if (outcome.turns > watched.turns) {
      pending.current = null
      release(watched.items)
    }
  }, [outcome, onRejected])

  const images = items.flatMap((item) => (item.kind === 'image' && item.state === 'ready' ? [item.attachment.id] : []))
  const files = items.flatMap((item) => (item.kind === 'pdf' && item.state === 'ready' ? [{ id: item.attachment.id, name: item.name.slice(0, FILE_LIMITS.nameLength) }] : []))
  const available = api !== null && agent !== null
  const picker = useMemo<Picker>(() => ({ available, support, add }), [available, support, add])
  return { picker, items, available, support, notice, images, files, settled: items.every((item) => item.state === 'ready'), add, remove, take, restore }
}
