import { useSyncExternalStore } from 'react'

export type SendKeyMode = 'enter' | 'modifier'

export const DEFAULT_SEND_KEY: SendKeyMode = 'enter'

const KEY = 'mishu.sendKey'

export function isSendKeyMode(value: unknown): value is SendKeyMode {
  return value === 'enter' || value === 'modifier'
}

export function readSendKey(): SendKeyMode {
  try {
    const stored = window.localStorage.getItem(KEY)
    return isSendKeyMode(stored) ? stored : DEFAULT_SEND_KEY
  } catch {
    return DEFAULT_SEND_KEY
  }
}

const listeners = new Set<() => void>()
let current: SendKeyMode | null = null

function snapshot(): SendKeyMode {
  current ??= readSendKey()
  return current
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== KEY) return
    current = readSendKey()
    listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function setSendKey(mode: SendKeyMode): void {
  current = mode
  try {
    window.localStorage.setItem(KEY, mode)
  } catch {
    return
  } finally {
    for (const listener of listeners) listener()
  }
}

export function forgetSendKey(): void {
  current = null
  for (const listener of listeners) listener()
}

export function useSendKey(): SendKeyMode {
  return useSyncExternalStore(subscribe, snapshot, () => DEFAULT_SEND_KEY)
}

export function isMac(userAgent: string = navigator.userAgent): boolean {
  return /Macintosh|Mac OS X/.test(userAgent)
}

export function modifierEnterLabel(mac: boolean = isMac()): string {
  return mac ? '⌘Enter' : 'Ctrl+Enter'
}

export function queueEnterLabel(mac: boolean = isMac()): string {
  return mac ? 'Option+Enter' : 'Alt+Enter'
}

export function sendKeyLabel(mode: SendKeyMode, mac: boolean = isMac()): string {
  return mode === 'enter' ? 'Enter' : modifierEnterLabel(mac)
}

export function placeholderFor(base: string, mode: SendKeyMode, mac: boolean = isMac()): string {
  return mode === 'enter' ? base : `${base} (${modifierEnterLabel(mac)} to send)`
}
