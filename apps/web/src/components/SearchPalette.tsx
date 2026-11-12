import { Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { splitSnippet } from '@mishu/protocol'
import type { SearchGroup, SearchHit } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { cx } from '../lib/cx.ts'
import { useSearch } from '../state/useSearch.ts'
import styles from './SearchPalette.module.css'

const KIND_LABELS: Record<SearchHit['kind'], string> = { user: 'You', assistant: 'Agent', tool: 'Tool' }

interface SearchOption {
  readonly group: SearchGroup
  readonly hit: SearchHit | null
}

interface SearchRow {
  readonly option: SearchOption
  readonly position: number
}

interface SearchLayout {
  readonly options: readonly SearchOption[]
  readonly groups: readonly { readonly group: SearchGroup; readonly rows: readonly SearchRow[] }[]
}

const NO_LAYOUT: SearchLayout = { options: [], groups: [] }

function layoutOf(groups: readonly SearchGroup[]): SearchLayout {
  const options: SearchOption[] = []
  const laidOut = groups.map((group) => {
    const own = group.hits.length === 0 ? [{ group, hit: null }] : group.hits.map((hit) => ({ group, hit }))
    const rows = own.map((option) => ({ option, position: options.push(option) - 1 }))
    return { group, rows }
  })
  return { options, groups: laidOut }
}

function Marked({ snippet }: { snippet: string }) {
  return (
    <>
      {splitSnippet(snippet).map((part, index) => (part.match ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>))}
    </>
  )
}

interface SearchPaletteProps {
  api: Api
  onClose: () => void
  onPick: (sessionId: string, anchor: string | null) => void
}

export function SearchPalette({ api, onClose, onPick }: SearchPaletteProps) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const search = useSearch(api, query)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const { options, groups } = useMemo(() => (search.status === 'done' ? layoutOf(search.groups) : NO_LAYOUT), [search])
  const current = Math.min(active, Math.max(0, options.length - 1))

  useEffect(() => {
    const before = document.activeElement
    input.current?.focus()
    return () => {
      if (before instanceof HTMLElement) before.focus()
    }
  }, [])

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [current, options])

  const pick = (option: SearchOption | undefined) => {
    if (option !== undefined) onPick(option.group.sessionId, option.hit?.anchor ?? null)
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (options.length > 0) setActive((current + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length)
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      pick(options[current])
    }
  }

  return (
    <div className={styles['mask']} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className={styles['palette']} role="dialog" aria-modal="true" aria-label="Search sessions" data-testid="search-palette" onKeyDown={onKeyDown}>
        <div className={styles['field']}>
          <Search aria-hidden />
          <input
            ref={input}
            className={styles['input']}
            type="text"
            role="combobox"
            aria-expanded={options.length > 0}
            aria-controls="search-results"
            aria-activedescendant={options.length > 0 ? `search-option-${String(current)}` : undefined}
            aria-label="Search all sessions"
            placeholder="Search all sessions"
            autoComplete="off"
            spellCheck={false}
            data-testid="search-input"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(0) }}
          />
        </div>
        <div ref={list} id="search-results" role="listbox" aria-label="Results" className={cx(styles['results'], 'scroll')} data-testid="search-results">
          {search.status === 'loading' && <div className={styles['note']}>Searching</div>}
          {search.status === 'failed' && <div className={styles['note']} role="alert">Search failed: {search.message}</div>}
          {search.status === 'done' && options.length === 0 && <div className={styles['note']}>No matches</div>}
          {search.status === 'done' && search.indexing && <div className={styles['note']}>Still indexing, results may be incomplete</div>}
          {groups.map(({ group, rows }) => (
            <div key={group.sessionId} role="group" aria-label={group.title} className={styles['group']}>
              <div className={styles['title']} data-testid="search-group" data-session-id={group.sessionId}>
                {group.titleSnippet === null ? group.title : <Marked snippet={group.titleSnippet} />}
              </div>
              {rows.map(({ option, position }) => {
                const hit = option.hit
                return (
                  <div
                    key={hit?.anchor ?? 'title'}
                    id={`search-option-${String(position)}`}
                    role="option"
                    aria-selected={position === current}
                    className={cx(styles['option'], position === current && styles['selected'])}
                    data-testid="search-result"
                    data-session-id={group.sessionId}
                    data-anchor={hit?.anchor}
                    onMouseMove={() => { setActive(position) }}
                    onClick={() => { pick(option) }}
                  >
                    {hit === null ? (
                      <span className={styles['kind']}>Session</span>
                    ) : (
                      <>
                        <span className={styles['kind']}>{KIND_LABELS[hit.kind]}</span>
                        <span className={styles['snippet']}><Marked snippet={hit.snippet} /></span>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
