import { useCallback, useEffect, useState } from 'react'

const PREFIX = '#/sessions/'
const NEW_HASH = '#/new'
const SETTINGS_HASH = '#/settings'
const PLUGINS_HASH = '#/plugins'
const PAGE_PREFIX = '#/page/'
const SUBAGENT_SEGMENT = 'subagent'

export type Route =
  | { readonly kind: 'none' }
  | { readonly kind: 'new'; readonly cwd?: string }
  | { readonly kind: 'plugins' }
  | { readonly kind: 'page'; readonly plugin: string; readonly id: string }
  | { readonly kind: 'session'; readonly id: string; readonly subagent?: string }

export interface SettingsRoute {
  readonly page: string | null
  readonly skill: string | null
}

export function parseHash(hash: string): Route {
  if (hash === NEW_HASH) return { kind: 'new' }
  if (hash.startsWith(`${NEW_HASH}?`)) {
    const cwd = new URLSearchParams(hash.slice(NEW_HASH.length + 1)).get('cwd')
    return cwd ? { kind: 'new', cwd } : { kind: 'new' }
  }
  if (hash === PLUGINS_HASH) return { kind: 'plugins' }
  if (hash.startsWith(PAGE_PREFIX)) {
    const [plugin, id] = hash.slice(PAGE_PREFIX.length).split('/').map(decodeURIComponent)
    return plugin === undefined || plugin === '' || id === undefined || id === '' ? { kind: 'none' } : { kind: 'page', plugin, id }
  }
  if (!hash.startsWith(PREFIX)) return { kind: 'none' }
  const [id, marker, subagent] = hash.slice(PREFIX.length).split('/').map(decodeURIComponent)
  if (id === undefined || id === '') return { kind: 'none' }
  return marker === SUBAGENT_SEGMENT && subagent !== undefined && subagent !== '' ? { kind: 'session', id, subagent } : { kind: 'session', id }
}

export function subagentHash(sessionId: string, toolCallId: string): string {
  return `${PREFIX}${encodeURIComponent(sessionId)}/${SUBAGENT_SEGMENT}/${encodeURIComponent(toolCallId)}`
}

export function pageHash(plugin: string, id: string): string {
  return `${PAGE_PREFIX}${encodeURIComponent(plugin)}/${encodeURIComponent(id)}`
}

export function settingsHash(page: string, skill?: string): string {
  const tail = skill === undefined ? '' : `/${encodeURIComponent(skill)}`
  return `${SETTINGS_HASH}/${encodeURIComponent(page)}${tail}`
}

export function parseSettingsHash(hash: string): SettingsRoute | null {
  if (hash !== SETTINGS_HASH && !hash.startsWith(`${SETTINGS_HASH}/`)) return null
  const [page, skill] = hash.slice(SETTINGS_HASH.length + 1).split('/').filter((part) => part !== '').map(decodeURIComponent)
  return { page: page ?? null, skill: skill ?? null }
}

export interface Navigation {
  readonly route: Route
  readonly settings: SettingsRoute | null
  readonly select: (id: string) => void
  readonly openSubagent: (sessionId: string, toolCallId: string) => void
  readonly startNew: (cwd?: string) => void
  readonly openPlugins: () => void
  readonly openPage: (plugin: string, id: string) => void
  readonly openChat: () => void
  readonly openSettings: () => void
  readonly closeSettings: () => void
}

interface Location {
  readonly hash: string
  readonly base: string
  readonly chat: string
}

function isChat(hash: string): boolean {
  const { kind } = parseHash(hash)
  return kind === 'none' || kind === 'new' || kind === 'session'
}

function locationOf(hash: string, previous: Location | null): Location {
  const base = parseSettingsHash(hash) === null ? hash : (previous?.base ?? '')
  return { hash, base, chat: isChat(base) ? base : (previous?.chat ?? '') }
}

export function useRoute(): Navigation {
  const [where, setWhere] = useState(() => locationOf(window.location.hash, null))
  useEffect(() => {
    const onChange = () => { setWhere((previous) => locationOf(window.location.hash, previous)) }
    window.addEventListener('hashchange', onChange)
    return () => { window.removeEventListener('hashchange', onChange) }
  }, [])
  const select = useCallback((id: string) => {
    window.location.hash = `${PREFIX}${encodeURIComponent(id)}`
  }, [])
  const openSubagent = useCallback((sessionId: string, toolCallId: string) => {
    window.location.hash = subagentHash(sessionId, toolCallId)
  }, [])
  const startNew = useCallback((cwd?: string) => {
    window.location.hash = cwd === undefined ? NEW_HASH : `${NEW_HASH}?${new URLSearchParams({ cwd }).toString()}`
  }, [])
  const openPlugins = useCallback(() => {
    window.location.hash = PLUGINS_HASH
  }, [])
  const openPage = useCallback((plugin: string, id: string) => {
    window.location.hash = pageHash(plugin, id)
  }, [])
  const { chat } = where
  const openChat = useCallback(() => {
    window.location.hash = chat
  }, [chat])
  const openSettings = useCallback(() => {
    window.location.hash = SETTINGS_HASH
  }, [])
  const { base } = where
  const closeSettings = useCallback(() => {
    window.location.hash = base
  }, [base])
  return { route: parseHash(where.base), settings: parseSettingsHash(where.hash), select, openSubagent, startNew, openPlugins, openPage, openChat, openSettings, closeSettings }
}
