import { useCallback, useEffect, useRef, useState } from 'react'
import { IMAGE_LIMITS } from '@mishu/protocol'
import type { AgentId, ImageAttachment } from '@mishu/protocol'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { useMaybeApi } from '../state/api-context.tsx'
import { acceptedType, normalizeImage } from './normalize.ts'
import type { PromptOutcome } from './outcome.ts'

interface TrayBase {
  readonly key: string
  readonly name: string
  readonly previewUrl: string
}

type TrayItem =
  | (TrayBase & { readonly state: 'uploading' })
  | (TrayBase & { readonly state: 'ready'; readonly image: ImageAttachment })
  | (TrayBase & { readonly state: 'failed'; readonly error: string })

type Support = { readonly ok: true } | { readonly ok: false; readonly reason: string }

interface Sent {
  readonly items: readonly TrayItem[]
  readonly text: string
  readonly users: number
}

export interface Attachments {
  readonly items: readonly TrayItem[]
  readonly support: Support
  readonly notice: string | null
  readonly images: readonly string[]
  readonly settled: boolean
  add(files: readonly File[]): void
  remove(key: string): void
  take(text: string): Sent
  restore(sent: Sent): void
}

interface AttachmentsOptions {
  readonly agent: AgentId | null
  readonly outcome?: PromptOutcome | undefined
  readonly onRejected?: (text: string, reason: string) => void
}

const release = (items: readonly TrayItem[]) => {
  for (const item of items) if (item.previewUrl.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl)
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

  const name = agent === null ? '' : AGENT_NAMES[agent]
  const support: Support =
    api === null ? { ok: false, reason: 'Image attachments are not available here' }
    : agent === null ? { ok: false, reason: 'Choose an agent to attach images' }
    : reported === null ? { ok: false, reason: `Checking whether ${name} accepts images` }
    : reported === true ? { ok: true }
    : reported === false ? { ok: false, reason: `${name} does not accept image attachments` }
    : { ok: false, reason: `${name} has not said whether it accepts images` }

  const settle = useCallback((key: string, next: (item: TrayItem) => TrayItem) => {
    if (mounted.current) setItems((all) => all.map((item) => (item.key === key ? next(item) : item)))
  }, [])

  const add = useCallback((files: readonly File[]) => {
    if (!support.ok) {
      setNotice(support.reason)
      return
    }
    if (api === null || files.length === 0) return
    const room = IMAGE_LIMITS.perPrompt - itemsRef.current.length
    const refused: string[] = []
    const taken: File[] = []
    for (const file of files) {
      if (acceptedType(file.type) === null) refused.push(`${file.name === '' ? 'That file' : file.name} is not a png, jpeg, gif or webp image`)
      else if (taken.length < room) taken.push(file)
      else refused.push(`A message can carry ${String(IMAGE_LIMITS.perPrompt)} images at most`)
    }
    setNotice(refused[0] ?? null)
    const added: TrayItem[] = taken.map((file) => ({ key: `image-${String(++counter.current)}`, name: file.name === '' ? 'Pasted image' : file.name, previewUrl: URL.createObjectURL(file), state: 'uploading' }))
    setItems((all) => [...all, ...added])
    for (const [index, file] of taken.entries()) {
      const key = added[index]?.key ?? ''
      void normalizeImage(file)
        .then((blob) => api.uploadImage(blob))
        .then(
          (image) => { settle(key, (item) => ({ key: item.key, name: item.name, previewUrl: item.previewUrl, state: 'ready', image })) },
          (error: unknown) => {
            const reason = error instanceof Error ? error.message : String(error)
            settle(key, (item) => ({ key: item.key, name: item.name, previewUrl: item.previewUrl, state: 'failed', error: reason }))
            if (mounted.current) setNotice(`${added[index]?.name ?? 'The image'}: ${reason}`)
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

  const take = useCallback((text: string): Sent => {
    const sent: Sent = { items: itemsRef.current, text, users: latest.current?.users ?? 0 }
    pending.current = sent.items.length > 0 ? sent : null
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
      onRejected?.(watched.text, outcome.rejection)
    } else if (outcome.idle) {
      pending.current = null
      release(watched.items)
    }
  }, [outcome, onRejected])

  const images = items.flatMap((item) => (item.state === 'ready' ? [item.image.id] : []))
  return { items, support, notice, images, settled: items.every((item) => item.state === 'ready'), add, remove, take, restore }
}
