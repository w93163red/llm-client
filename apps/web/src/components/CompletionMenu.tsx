import { FileText } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { COMPLETION_PREFIX } from '../composer/completion.ts'
import { basename } from '../lib/format.ts'
import type { ComposerInput } from '../composer/useComposerInput.ts'
import styles from './CompletionMenu.module.css'

type Menu = NonNullable<ComposerInput['menu']>

function folderOf(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut < 0 ? '' : path.slice(0, cut)
}

function keepVisible(list: HTMLElement, row: HTMLElement | undefined): void {
  if (row === undefined) return
  if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
  else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
}

export function CompletionMenu({ menu, opens }: { menu: Menu; opens: 'above' | 'below' }) {
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (list.current !== null) keepVisible(list.current, list.current.children[menu.active] as HTMLElement | undefined)
  }, [menu.active])
  const { content } = menu
  return (
    <div
      ref={list}
      id={menu.id}
      className={styles['menu']}
      role="listbox"
      aria-label={{ command: 'Commands', skill: 'Skills', mention: 'Files' }[content.kind]}
      data-testid="completion-menu"
      data-kind={content.kind}
      data-opens={opens}
    >
      {content.kind !== 'mention'
        ? content.rows.map((command, index) => (
            <div
              key={command.name}
              id={`${menu.id}-${String(index)}`}
              role="option"
              aria-selected={index === menu.active}
              className={styles['row']}
              data-testid="completion-option"
              onMouseDown={(event) => { event.preventDefault() }}
              onMouseMove={() => { if (index !== menu.active) menu.hover(index) }}
              onClick={() => { menu.pick(index) }}
            >
              <span className={styles['name']}>{`${COMPLETION_PREFIX[content.kind]}${command.name}`}</span>
              <span className={styles['description']}>{command.description}</span>
              {command.hint !== undefined && <span className={styles['hint']}>{command.hint}</span>}
            </div>
          ))
        : content.rows.map((path, index) => (
            <div
              key={path}
              id={`${menu.id}-${String(index)}`}
              role="option"
              aria-selected={index === menu.active}
              className={styles['row']}
              title={path}
              data-testid="completion-option"
              onMouseDown={(event) => { event.preventDefault() }}
              onMouseMove={() => { if (index !== menu.active) menu.hover(index) }}
              onClick={() => { menu.pick(index) }}
            >
              <FileText className={styles['icon']} />
              <span className={styles['name']}>{basename(path)}</span>
              <span className={styles['folder']}><bdi>{folderOf(path)}</bdi></span>
            </div>
          ))}
    </div>
  )
}

export function CompletionNote({ text, opens }: { text: string; opens: 'above' | 'below' }) {
  return <div className={styles['note']} role="status" data-testid="completion-note" data-opens={opens}>{text}</div>
}
