import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { WritingSettings, WritingSettingsPatch } from '@mishu/protocol'
import { useApi } from './api-context.tsx'

export interface WritingSettingsState {
  readonly settings: WritingSettings | null
  readonly math: boolean
  readonly error: string | null
  readonly update: (patch: WritingSettingsPatch) => void
}

const WritingSettingsContext = createContext<WritingSettingsState>({ settings: null, math: true, error: null, update: () => undefined })

export function WritingSettingsProvider({ children }: { children: ReactNode }) {
  const api = useApi()
  const [settings, setSettings] = useState<WritingSettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    let live = true
    api.writing.settings().then(
      (loaded) => { if (live) setSettings(loaded) },
      () => { if (live) setUnavailable(true) },
    )
    return () => { live = false }
  }, [api])

  const update = useCallback((patch: WritingSettingsPatch) => {
    setError(null)
    setSettings((current) => (current === null ? current : { ...current, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) }))
    api.writing.updateSettings(patch).then(setSettings, (failure: unknown) => {
      setError(failure instanceof Error ? failure.message : 'The change could not be saved.')
      api.writing.settings().then(setSettings, () => undefined)
    })
  }, [api])

  const value = useMemo<WritingSettingsState>(() => ({ settings, math: unavailable ? false : (settings?.math ?? true), error, update }), [settings, unavailable, error, update])
  return <WritingSettingsContext value={value}>{children}</WritingSettingsContext>
}

export function useWritingSettings(): WritingSettingsState {
  return useContext(WritingSettingsContext)
}

export interface Quoted {
  readonly text: string
  readonly nonce: number
}

export type PdfTarget =
  | { readonly kind: 'folder'; readonly path: string }
  | { readonly kind: 'upload'; readonly id: string; readonly name: string }

export interface WritingUi {
  readonly pdf: PdfTarget | null
  readonly openPdf: (path: string) => void
  readonly markdown: string | null
  readonly openMarkdown: (path: string) => void
  readonly openUpload: (id: string, name: string) => void
  readonly quote: (text: string) => void
  readonly quoted: Quoted | null
}

const NOTHING: WritingUi = { pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null }

const WritingUiContext = createContext<WritingUi>(NOTHING)

export function WritingUiProvider({ value, children }: { value: WritingUi; children: ReactNode }) {
  return <WritingUiContext value={value}>{children}</WritingUiContext>
}

export function useWritingUi(): WritingUi {
  return useContext(WritingUiContext)
}
