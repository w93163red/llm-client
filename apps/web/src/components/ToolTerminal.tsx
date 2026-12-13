import { useEffect, useRef, useState } from 'react'
import { useNearViewport } from '../lib/useNearViewport.ts'
import { mountTerminal } from '../terminal/xterm.ts'
import type { MountedTerminal } from '../terminal/xterm.ts'
import { CodeBlock } from './ui/code-block.tsx'

const MIN_ROWS = 2
const MAX_ROWS = 18
const ROW_PX = 20
const HIDE_CURSOR = '\u001b[?25l'
const MOUNT_MARGIN = '800px 0px'

function rowsFor(data: string): number {
  return Math.min(MAX_ROWS, Math.max(MIN_ROWS, data.split('\n').length))
}

export function ToolTerminal({ data }: { data: string }) {
  const host = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<MountedTerminal | null>(null)
  const written = useRef('')
  const near = useNearViewport(host, MOUNT_MARGIN)

  useEffect(() => {
    const container = host.current
    if (container === null || !near) return
    const mounted = mountTerminal(container, {
      disableStdin: true,
      convertEol: true,
      cursorBlink: false,
      cursorInactiveStyle: 'none',
      scrollback: 2000,
      fontSize: 11,
    })
    mounted.term.write(HIDE_CURSOR)
    written.current = ''
    setView(mounted)
    return () => {
      setView(null)
      mounted.dispose()
    }
  }, [near])

  useEffect(() => {
    if (view === null) return
    if (data.startsWith(written.current)) view.term.write(data.slice(written.current.length))
    else {
      view.term.reset()
      view.term.write(`${HIDE_CURSOR}${data}`)
    }
    written.current = data
  }, [data, view])

  return (
    <CodeBlock size="sm" className="pt-1.5 pl-3">
      <div ref={host} style={{ height: `${String(rowsFor(data) * ROW_PX + 12)}px` }} data-testid="tool-terminal" />
    </CodeBlock>
  )
}
