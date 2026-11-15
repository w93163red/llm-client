import { ChevronRight } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { isDisabled } from '../menu/entries.ts'
import type { MenuEntry, MenuItem } from '../menu/entries.ts'
import { placeMenu, placeSubmenu } from '../menu/place.ts'
import type { Box, Placement, Point } from '../menu/place.ts'
import { cx } from '../lib/cx.ts'
import styles from './ContextMenu.module.css'

const TYPEAHEAD_RESET_MS = 600
export const PANEL_ATTRIBUTE = 'data-menu-panel'

export interface MenuClose {
  readonly restoreFocus: boolean
}

export interface ContextMenuProps {
  entries: readonly MenuEntry[]
  anchor: Point
  source: 'pointer' | 'keyboard'
  label: string
  onClose: (how: MenuClose) => void
  onChoose: (item: MenuItem) => void
}

interface Controls {
  readonly closeAll: (how: MenuClose) => void
  readonly choose: (item: MenuItem) => void
}

interface PanelProps {
  entries: readonly MenuEntry[]
  label: string
  depth: number
  place: (size: { width: number; height: number }) => Placement
  focusFirst: boolean
  controls: Controls
  onLeave: () => void
}

const viewportSize = () => ({ width: window.innerWidth, height: window.innerHeight })

function itemIndexes(entries: readonly MenuEntry[]): number[] {
  return entries.flatMap((entry, index) => (entry.kind === 'item' ? [index] : []))
}

function MenuPanel({ entries, label, depth, place, focusFirst, controls, onLeave }: PanelProps) {
  const root = useRef<HTMLDivElement>(null)
  const buttons = useRef(new Map<number, HTMLButtonElement>())
  const typed = useRef({ text: '', at: 0 })
  const [placement, setPlacement] = useState<Placement | null>(null)
  const [opened, setOpened] = useState<{ index: number; byKey: boolean } | null>(null)
  const [active, setActive] = useState<number | null>(null)
  const indexes = itemIndexes(entries)

  const placeNow = useRef(place)
  placeNow.current = place
  useLayoutEffect(() => {
    const element = root.current
    if (element === null) return
    const box = element.getBoundingClientRect()
    setPlacement(placeNow.current({ width: box.width, height: box.height }))
  }, [])

  const placed = placement !== null
  useEffect(() => {
    if (!placed || (depth > 0 && !focusFirst)) return
    const first = itemIndexes(entries)[0]
    const target = focusFirst && first !== undefined ? buttons.current.get(first) : root.current
    target?.focus({ preventScroll: true })
  }, [placed, entries, focusFirst, depth])

  const focusIndex = (index: number | undefined) => {
    if (index !== undefined) buttons.current.get(index)?.focus({ preventScroll: true })
  }
  const focusedIndex = () => indexes.find((index) => buttons.current.get(index) === document.activeElement)
  const step = (direction: 1 | -1) => {
    const at = focusedIndex()
    const position = at === undefined ? (direction === 1 ? -1 : indexes.length) : indexes.indexOf(at)
    focusIndex(indexes[(position + direction + indexes.length) % indexes.length])
  }

  const activate = (index: number, byKey: boolean) => {
    const entry = entries[index]
    if (entry?.kind !== 'item' || isDisabled(entry)) return
    if (entry.submenu !== undefined) setOpened({ index, byKey })
    else controls.choose(entry)
  }

  const typeahead = (key: string) => {
    const now = Date.now()
    const text = now - typed.current.at > TYPEAHEAD_RESET_MS ? key : typed.current.text + key
    typed.current = { text, at: now }
    const from = focusedIndex()
    const order = indexes.slice(from === undefined ? 0 : indexes.indexOf(from) + 1).concat(indexes.slice(0, from === undefined ? 0 : indexes.indexOf(from) + 1))
    const hit = order.find((index) => {
      const entry = entries[index]
      return entry?.kind === 'item' && entry.label.toLowerCase().startsWith(text.toLowerCase())
    })
    focusIndex(hit)
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return
    const at = focusedIndex()
    const handled = (): void => {
      event.preventDefault()
      event.stopPropagation()
    }
    switch (event.key) {
      case 'ArrowDown': handled(); step(1); return
      case 'ArrowUp': handled(); step(-1); return
      case 'Home': handled(); focusIndex(indexes[0]); return
      case 'End': handled(); focusIndex(indexes.at(-1)); return
      case 'Enter':
      case ' ': handled(); if (at !== undefined) activate(at, true); return
      case 'ArrowRight': {
        handled()
        const entry = at === undefined ? undefined : entries[at]
        if (at !== undefined && entry?.kind === 'item' && entry.submenu !== undefined) activate(at, true)
        return
      }
      case 'ArrowLeft':
        handled()
        if (depth > 0) onLeave()
        return
      case 'Escape':
        handled()
        if (depth > 0) onLeave()
        else controls.closeAll({ restoreFocus: true })
        return
      case 'Tab':
        handled()
        controls.closeAll({ restoreFocus: true })
        return
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          handled()
          typeahead(event.key)
        }
    }
  }

  const style = placement === null ? undefined : { left: placement.left, top: placement.top }
  const openedEntry = opened === null ? undefined : entries[opened.index]
  const openedBox = (): Box | null => buttons.current.get(opened?.index ?? -1)?.getBoundingClientRect() ?? null

  return createPortal(
    <>
      <div
        ref={root}
        className={cx(styles['panel'], placement === null && styles['measuring'])}
        style={style}
        role="menu"
        aria-label={label}
        tabIndex={-1}
        {...{ [PANEL_ATTRIBUTE]: depth }}
        data-testid="context-menu"
        data-flipped-x={placement?.flippedX === true ? 'true' : undefined}
        data-flipped-y={placement?.flippedY === true ? 'true' : undefined}
        onKeyDown={onKeyDown}
        onContextMenu={(event) => { event.preventDefault() }}
      >
        {entries.map((entry, index) => {
          if (entry.kind === 'separator') return <div key={`sep-${String(index)}`} className={styles['separator']} role="separator" />
          const Icon = entry.icon
          const disabled = isDisabled(entry)
          return (
            <button
              key={entry.id}
              ref={(button) => {
                if (button === null) buttons.current.delete(index)
                else buttons.current.set(index, button)
              }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={cx(styles['item'], entry.danger === true && styles['danger'])}
              title={entry.disabledReason}
              aria-disabled={disabled ? 'true' : undefined}
              aria-haspopup={entry.submenu === undefined ? undefined : 'menu'}
              aria-expanded={entry.submenu === undefined ? undefined : opened?.index === index}
              data-testid={`menu-item-${entry.id}`}
              data-open={opened?.index === index ? 'true' : undefined}
              data-active={active === index ? 'true' : undefined}
              onFocus={() => { setActive(index) }}
              onBlur={() => { setActive((current) => (current === index ? null : current)) }}
              onPointerEnter={() => {
                focusIndex(index)
                if (entry.submenu !== undefined && !disabled) setOpened({ index, byKey: false })
                else setOpened(null)
              }}
              onClick={() => { activate(index, false) }}
            >
              {Icon !== undefined && <Icon aria-hidden="true" />}
              <span className={styles['label']}>{entry.label}</span>
              {entry.submenu !== undefined && <ChevronRight className={styles['chevron']} aria-hidden="true" />}
            </button>
          )
        })}
      </div>
      {openedEntry?.kind === 'item' && openedEntry.submenu !== undefined && opened !== null && openedBox() !== null && (
        <MenuPanel
          key={openedEntry.id}
          entries={openedEntry.submenu}
          label={openedEntry.label}
          depth={depth + 1}
          place={(size) => placeSubmenu(openedBox() ?? { left: 0, top: 0, right: 0, bottom: 0 }, size, viewportSize())}
          focusFirst={opened.byKey}
          controls={controls}
          onLeave={() => {
            const index = opened.index
            setOpened(null)
            focusIndex(index)
          }}
        />
      )}
    </>,
    document.body,
  )
}

export function ContextMenu({ entries, anchor, source, label, onClose, onChoose }: ContextMenuProps) {
  const latest = useRef({ onClose, onChoose })
  latest.current = { onClose, onChoose }
  const controls = useMemo<Controls>(
    () => ({
      closeAll: (how) => { latest.current.onClose(how) },
      choose: (chosen) => { latest.current.onChoose(chosen) },
    }),
    [],
  )

  useEffect(() => {
    const inside = (target: EventTarget | null) => target instanceof Element && target.closest(`[${PANEL_ATTRIBUTE}]`) !== null
    const away = (event: Event) => {
      if (!inside(event.target)) controls.closeAll({ restoreFocus: false })
    }
    const lost = () => { controls.closeAll({ restoreFocus: false }) }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('scroll', away, true)
    window.addEventListener('resize', lost)
    window.addEventListener('blur', lost)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('scroll', away, true)
      window.removeEventListener('resize', lost)
      window.removeEventListener('blur', lost)
    }
  }, [controls])

  const place = useMemo(() => (size: { width: number; height: number }) => placeMenu(anchor, size, viewportSize()), [anchor])

  return <MenuPanel entries={entries} label={label} depth={0} place={place} focusFirst={source === 'keyboard'} controls={controls} onLeave={() => { controls.closeAll({ restoreFocus: true }) }} />
}
