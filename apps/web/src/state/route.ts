import { useCallback, useEffect, useState } from 'react'

const PREFIX = '#/sessions/'
const NEW_HASH = '#/new'
const SETTINGS_HASH = '#/settings'
const PLUGINS_HASH = '#/plugins'
const PAGE_PREFIX = '#/page/'

export type Route =
  | { readonly kind: 'none' }
  | { readonly kind: 'new' }
  | { readonly kind: 'plugins' }
  | { readonly kind: 'page'; readonly plugin: string; readonly id: string }
  | { readonly kind: 'session'; readonly id: string }

export interface SettingsRoute {
  readonly page: string | null
  readonly skill: string | null
}

export function parseHash(hash: string): Route {
  if (hash === NEW_HASH) return { kind: 'new' }
  if (hash === PLUGINS_HASH) return { kind: 'plugins' }
  if (hash.startsWith(PAGE_PREFIX)) {
    const [plugin, id] = hash.slice(PAGE_PREFIX.length).split('/').map(decodeURIComponent)
    return plugin === undefined || plugin === '' || id === undefined || id === '' ? { kind: 'none' } : { kind: 'page', plugin, id }
  }
  if (!hash.startsWith(PREFIX)) return { kind: 'none' }
  const id = decodeURIComponent(hash.slice(PREFIX.length))
  return id === '' ? { kind: 'none' } : { kind: 'session', id }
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
  readonly startNew: () => void
  readonly openPlugins: () => void
  readonly openPage: (plugin: string, id: string) => void
  readonly openSettings: () => void
  readonly closeSettings: () => void
}

interface Location {
  readonly hash: string
  readonly base: string
}

function locationOf(hash: string, previous: Location | null): Location {
  return { hash, base: parseSettingsHash(hash) === null ? hash : (previous?.base ?? '') }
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
  const startNew = useCallback(() => {
    window.location.hash = NEW_HASH
  }, [])
  const openPlugins = useCallback(() => {
    window.location.hash = PLUGINS_HASH
  }, [])
  const openPage = useCallback((plugin: string, id: string) => {
    window.location.hash = pageHash(plugin, id)
  }, [])
  const openSettings = useCallback(() => {
    window.location.hash = SETTINGS_HASH
  }, [])
  const { base } = where
  const closeSettings = useCallback(() => {
    window.location.hash = base
  }, [base])
  return { route: parseHash(where.base), settings: parseSettingsHash(where.hash), select, startNew, openPlugins, openPage, openSettings, closeSettings }
}
