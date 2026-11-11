import { useCallback, useLayoutEffect, useState } from 'react'

export type ThemePreference = 'light' | 'dark' | 'system'

const KEY = 'mishu.theme'
const ORDER: readonly ThemePreference[] = ['system', 'light', 'dark']

function isPreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system'
}

export function readStoredTheme(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(KEY)
    return isPreference(stored) ? stored : 'system'
  } catch {
    return 'system'
  }
}

function storeTheme(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(KEY, preference)
  } catch {
    return
  }
}

export function nextTheme(current: ThemePreference): ThemePreference {
  return ORDER[(ORDER.indexOf(current) + 1) % ORDER.length] ?? 'system'
}

export function applyTheme(preference: ThemePreference, root: HTMLElement = document.documentElement): void {
  if (preference === 'system') delete root.dataset['theme']
  else root.dataset['theme'] = preference
}

// A ?theme= query forces a theme for this page load only, so screenshots need no clicks and nothing is saved.
export function initialTheme(search: string): ThemePreference {
  const forced = new URLSearchParams(search).get('theme')
  return forced === 'light' || forced === 'dark' ? forced : readStoredTheme()
}

export function useTheme(): readonly [ThemePreference, () => void] {
  const [preference, setPreference] = useState(() => initialTheme(window.location.search))
  useLayoutEffect(() => { applyTheme(preference) }, [preference])
  const cycle = useCallback(() => {
    const next = nextTheme(preference)
    storeTheme(next)
    setPreference(next)
  }, [preference])
  return [preference, cycle]
}
