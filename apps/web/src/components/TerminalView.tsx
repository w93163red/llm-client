import { useEffect, useRef, useState } from 'react'
import type { TerminalExit, TerminalInfo } from '@mishu/protocol'
import type { TerminalConnection } from '../api/terminal.ts'
import { useApi } from '../state/api-context.tsx'
import { describeExit } from '../terminal/exit.ts'
import { mountTerminal } from '../terminal/xterm.ts'

const RECONNECT_MS = 500
const MAX_RECONNECTS = 20

type Link = 'connecting' | 'live' | 'lost' | 'closed'

export interface TerminalViewProps {
  terminal: TerminalInfo
  onExit: (id: string, exit: TerminalExit) => void
}

export function TerminalView({ terminal, onExit }: TerminalViewProps) {
  const api = useApi()
  const host = useRef<HTMLDivElement>(null)
  const [link, setLink] = useState<Link>('connecting')
  const [exit, setExit] = useState<TerminalExit | null>(terminal.exit ?? null)
  const { id } = terminal

  useEffect(() => {
    const container = host.current
    if (container === null) return
    const mounted = mountTerminal(container, { cursorBlink: true })
    const { term } = mounted
    const encoder = new TextEncoder()
    let connection: TerminalConnection | null = null
    let cursor: number | undefined
    let synced = false
    let attempts = 0
    let stopped = false
    let retry: ReturnType<typeof setTimeout> | undefined

    const lose = () => {
      setLink('lost')
      if (attempts++ < MAX_RECONNECTS) retry = setTimeout(connect, RECONNECT_MS)
    }

    const connect = () => {
      synced = false
      api.terminals
        .connect(id, cursor, {
          onOutput(bytes) {
            term.write(bytes)
            if (synced && cursor !== undefined) cursor += bytes.length
          },
          onSynced(at) {
            cursor = at
            synced = true
            attempts = 0
            setLink('live')
          },
          onExit(status) {
            setExit(status)
            onExit(id, status)
          },
          onClosed(reason) {
            if (stopped) return
            connection = null
            if (reason === 'terminal-closed') {
              setLink('closed')
              return
            }
            lose()
          },
        })
        .then((opened) => {
          if (stopped) {
            opened.close()
            return
          }
          connection = opened
          opened.resize(term.cols, term.rows)
        })
        .catch(() => {
          if (!stopped) lose()
        })
    }

    const data = term.onData((text) => { connection?.input(encoder.encode(text)) })
    const binary = term.onBinary((text) => { connection?.input(Uint8Array.from(text, (char) => char.charCodeAt(0))) })
    const resized = term.onResize(({ cols, rows }) => { connection?.resize(cols, rows) })
    connect()
    term.focus()
    return () => {
      stopped = true
      clearTimeout(retry)
      data.dispose()
      binary.dispose()
      resized.dispose()
      connection?.close()
      mounted.dispose()
    }
  }, [api, id, onExit])

  const status = exit !== null ? describeExit(exit, 'long') : link === 'lost' ? 'Connection lost, reconnecting' : link === 'closed' ? 'Terminal closed' : null
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="terminal-view" data-terminal-id={id} data-link={link}>
      <div className="min-h-0 flex-1 overflow-hidden bg-background pt-1.5 pl-3 text-foreground" ref={host} />
      {status !== null && <div className="flex-none border-t px-3 py-1 text-xs text-muted-foreground" data-testid="terminal-status">{status}</div>}
    </div>
  )
}
