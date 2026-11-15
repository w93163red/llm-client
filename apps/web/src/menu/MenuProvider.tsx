import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { ContextMenu } from '../components/ContextMenu.tsx'
import type { MenuClose } from '../components/ContextMenu.tsx'
import { anchorOfElement } from './place.ts'
import type { Point } from './place.ts'
import { KEYBOARD_EVENTS, isMenuKey, isTextField, keepsNativeMenu, selectionCovers } from './native.ts'
import { withoutDanglingSeparators } from './entries.ts'
import type { MenuEntry, MenuItem } from './entries.ts'

interface Shown {
  readonly serial: number
  readonly entries: readonly MenuEntry[]
  readonly anchor: Point
  readonly source: 'pointer' | 'keyboard'
  readonly label: string
  readonly opener: HTMLElement | null
}

export interface MenuOpener {
  open: (event: ReactMouseEvent, label: string, entries: readonly MenuEntry[]) => void
}

const MenuContext = createContext<MenuOpener | null>(null)

const NOOP_OPENER: MenuOpener = { open: () => undefined }

export function useMenuOpener(): MenuOpener {
  return useContext(MenuContext) ?? NOOP_OPENER
}

function activeHtmlElement(): HTMLElement | null {
  const active = document.activeElement
  return active instanceof HTMLElement && active !== document.body ? active : null
}

export function MenuProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<Shown | null>(null)
  const shownRef = useRef<Shown | null>(null)
  const serial = useRef(0)
  const pressedOnSelection = useRef(false)
  shownRef.current = shown

  const close = useCallback(({ restoreFocus }: MenuClose) => {
    const current = shownRef.current
    setShown(null)
    if (restoreFocus && current?.opener?.isConnected === true) current.opener.focus({ preventScroll: true })
  }, [])

  const choose = useCallback((chosen: MenuItem) => {
    close({ restoreFocus: true })
    chosen.run?.()
  }, [close])

  const opener = useMemo<MenuOpener>(
    () => ({
      open(event, label, entries) {
        if (keepsNativeMenu(event.target, pressedOnSelection.current && !KEYBOARD_EVENTS.has(event.nativeEvent))) return
        event.preventDefault()
        event.stopPropagation()
        const usable = withoutDanglingSeparators(entries)
        if (usable.length === 0) return
        const keyboard = KEYBOARD_EVENTS.has(event.nativeEvent)
        serial.current += 1
        setShown({
          serial: serial.current,
          entries: usable,
          anchor: { x: event.clientX, y: event.clientY },
          source: keyboard ? 'keyboard' : 'pointer',
          label,
          opener: shownRef.current?.opener ?? activeHtmlElement(),
        })
      },
    }),
    [],
  )

  useEffect(() => {
    const onPress = (event: MouseEvent) => {
      const secondary = event.button === 2 || (event.ctrlKey && event.button === 0)
      pressedOnSelection.current = secondary && selectionCovers(event.target, window.getSelection())
    }
    const suppressRest = (event: MouseEvent) => {
      if (event.defaultPrevented) return
      if (keepsNativeMenu(event.target, pressedOnSelection.current && !KEYBOARD_EVENTS.has(event))) return
      event.preventDefault()
    }
    const onKey = (event: KeyboardEvent) => {
      if (!isMenuKey(event) || event.isComposing) return
      const target = activeHtmlElement()
      if (target === null || isTextField(target)) return
      event.preventDefault()
      const box = target.getBoundingClientRect()
      const point = anchorOfElement(box, { width: window.innerWidth, height: window.innerHeight })
      const synthetic = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, button: 2 })
      KEYBOARD_EVENTS.add(synthetic)
      target.dispatchEvent(synthetic)
    }
    document.addEventListener('mousedown', onPress, true)
    document.addEventListener('contextmenu', suppressRest)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPress, true)
      document.removeEventListener('contextmenu', suppressRest)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  return (
    <MenuContext value={opener}>
      {children}
      {shown !== null && <ContextMenu key={shown.serial} entries={shown.entries} anchor={shown.anchor} source={shown.source} label={shown.label} onClose={close} onChoose={choose} />}
    </MenuContext>
  )
}
