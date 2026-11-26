import { useEffect, useState } from 'react'
import type { MarkdownFile } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { messageOf } from '@mishu/protocol'

const LIST_MS = 4000
const WATCH_MS = 1000

export interface MarkdownFiles {
  readonly files: readonly MarkdownFile[]
  readonly truncated: boolean
  readonly loaded: boolean
}

export function useMarkdownList(api: Api, sessionId: string): MarkdownFiles {
  const [state, setState] = useState<MarkdownFiles>({ files: [], truncated: false, loaded: false })
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = (): void => {
      api.writing.markdowns(sessionId).then(
        (listing) => { if (live) setState({ files: listing.files, truncated: listing.truncated, loaded: true }) },
        () => { if (live) setState((previous) => ({ ...previous, loaded: true })) },
      ).finally(() => { if (live) timer = setTimeout(tick, LIST_MS) })
    }
    setState({ files: [], truncated: false, loaded: false })
    tick()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [api, sessionId])
  return state
}

export interface MarkdownText {
  readonly text: string | null
  readonly path: string | null
  readonly error: string | null
}

export function useMarkdownText(api: Api, sessionId: string, path: string | null): MarkdownText {
  const [state, setState] = useState<MarkdownText>({ text: null, path: null, error: null })
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let known: string | undefined
    setState({ text: null, path: null, error: null })
    if (path === null) return
    const tick = (): void => {
      api.writing.markdown(sessionId, path, known).then(
        (document) => {
          if (!live) return
          known = `${String(document.size)}:${String(document.mtimeMs)}`
          const { text } = document
          setState((current) => (text !== null ? { text, path: document.path, error: null } : current.error === null ? current : { ...current, error: null }))
        },
        (failure: unknown) => {
          known = undefined
          if (live) setState((current) => ({ ...current, error: messageOf(failure) }))
        },
      ).finally(() => { if (live) timer = setTimeout(tick, WATCH_MS) })
    }
    tick()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [api, sessionId, path])
  return state
}
