import { useMemo, useState } from 'react'
import { splitSnippet } from '@mishu/protocol'
import type { SearchGroup, SearchHit } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { useSearch } from '../state/useSearch.ts'
import { Command, CommandDialog, CommandGroup, CommandInput, CommandItem, CommandList } from './ui/command.tsx'

const MARK = 'rounded-[3px] bg-(--selector) font-semibold text-inherit ring-1 ring-(--border-l4)'
const NOTE = 'px-2.5 py-3.5 text-[13px] text-muted-foreground'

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
      {splitSnippet(snippet).map((part, index) => (part.match ? <mark key={index} className={MARK}>{part.text}</mark> : <span key={index}>{part.text}</span>))}
    </>
  )
}

interface SearchPaletteProps {
  api: Api
  onClose: () => void
  onPick: (sessionId: string, anchor: string | null) => void
}

const valueOf = ({ group, hit }: SearchOption): string => `${group.sessionId}:${hit?.anchor ?? 'title'}`

export function SearchPalette({ api, onClose, onPick }: SearchPaletteProps) {
  const [query, setQuery] = useState('')
  const search = useSearch(api, query)
  const { options, groups } = useMemo(() => (search.status === 'done' ? layoutOf(search.groups) : NO_LAYOUT), [search])

  const pick = (option: SearchOption) => { onPick(option.group.sessionId, option.hit?.anchor ?? null) }

  return (
    <CommandDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title="Search sessions"
      description="Find a message in any session and jump to it."
      className="max-h-[min(560px,76vh)] sm:max-w-[640px]"
    >
      <Command
        shouldFilter={false}
        loop
        label="Search all sessions"
        data-testid="search-palette"
      >
        <CommandInput
          aria-label="Search all sessions"
          placeholder="Search all sessions"
          data-testid="search-input"
          value={query}
          onValueChange={setQuery}
        />
        <CommandList label="Results" data-testid="search-results" className="max-h-[min(480px,60vh)] pt-1 pb-2">
          {search.status === 'loading' && <div className={NOTE}>Searching</div>}
          {search.status === 'failed' && <div className={NOTE} role="alert">Search failed: {search.message}</div>}
          {search.status === 'done' && options.length === 0 && <div className={NOTE}>No matches</div>}
          {search.status === 'done' && search.indexing && <div className={NOTE}>Still indexing, results may be incomplete</div>}
          {groups.map(({ group, rows }) => (
            <CommandGroup
              key={group.sessionId}
              heading={(
                <span className="block truncate" data-testid="search-group" data-session-id={group.sessionId}>
                  {group.titleSnippet === null ? group.title : <Marked snippet={group.titleSnippet} />}
                </span>
              )}
            >
              {rows.map(({ option }) => {
                const hit = option.hit
                return (
                  <CommandItem
                    key={hit?.anchor ?? 'title'}
                    value={valueOf(option)}
                    className="items-baseline gap-2.5 py-1.5 text-[13px]/5"
                    data-testid="search-result"
                    data-session-id={group.sessionId}
                    data-anchor={hit?.anchor}
                    onSelect={() => { pick(option) }}
                  >
                    {hit === null ? (
                      <span className="w-[52px] flex-none text-[11px] text-muted-foreground">Session</span>
                    ) : (
                      <>
                        <span className="w-[52px] flex-none text-[11px] text-muted-foreground">{KIND_LABELS[hit.kind]}</span>
                        <span className="min-w-0 truncate"><Marked snippet={hit.snippet} /></span>
                      </>
                    )}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          ))}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
