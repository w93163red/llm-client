import { useEffect, useState } from 'react'
import type { PdfFile } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { messageOf } from '@mishu/protocol'

const LIST_MS = 4000
const WATCH_MS = 1200

export interface PdfFiles {
  readonly files: readonly PdfFile[]
  readonly truncated: boolean
  readonly error: string | null
  readonly loaded: boolean
}

export function usePdfList(api: Api, sessionId: string): PdfFiles {
  const [state, setState] = useState<PdfFiles>({ files: [], truncated: false, error: null, loaded: false })
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = (): void => {
      api.writing.pdfs(sessionId).then(
        (listing) => { if (live) setState({ files: listing.files, truncated: listing.truncated, error: null, loaded: true }) },
        (failure: unknown) => { if (live) setState((previous) => ({ ...previous, error: messageOf(failure), loaded: true })) },
      ).finally(() => { if (live) timer = setTimeout(tick, LIST_MS) })
    }
    setState({ files: [], truncated: false, error: null, loaded: false })
    tick()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [api, sessionId])
  return state
}

export interface PdfStamp {
  readonly stamp: string | null
  readonly missing: boolean
}

export function usePdfStamp(api: Api, sessionId: string, path: string | null): PdfStamp {
  const [state, setState] = useState<PdfStamp>({ stamp: null, missing: false })
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let published: string | null = null
    let previous: string | null = null
    let missing = false
    setState({ stamp: null, missing: false })
    if (path === null) return
    const tick = (): void => {
      api.writing.pdfInfo(sessionId, path).then(
        (info) => {
          if (!live) return
          const seen = `${String(info.size)}:${String(info.mtimeMs)}`
          if (published === null || missing || (seen !== published && seen === previous)) {
            published = seen
            missing = false
            setState({ stamp: seen, missing: false })
          }
          previous = seen
        },
        () => {
          missing = true
          if (live) setState((current) => (current.missing ? current : { ...current, missing: true }))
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
