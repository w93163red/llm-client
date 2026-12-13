import { ChevronRight, FileIcon } from 'lucide-react'
import type { FileChanges as Changes } from '@mishu/protocol'
import { Button } from './ui/button.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible.tsx'

const GROUPS = [
  { key: 'added', label: 'Will be deleted' },
  { key: 'modified', label: 'Will be reverted' },
  { key: 'deleted', label: 'Will come back' },
] as const

export function FileChangeList({ changes }: { changes: Changes }) {
  return (
    <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-xl bg-muted/50 p-1.5" data-testid="file-changes">
      {GROUPS.map(({ key, label }) =>
        changes[key].length === 0 ? null : (
          <Collapsible key={key} defaultOpen data-testid={`file-changes-${key}`}>
            <CollapsibleTrigger render={<Button variant="ghost" size="xs" className="w-full justify-start font-medium text-muted-foreground" />}>
              <ChevronRight className="transition-transform group-data-panel-open/button:rotate-90" aria-hidden />
              {`${label} (${String(changes[key].length)})`}
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className="m-0 ml-3 flex list-none flex-col p-0">
                {changes[key].map((path) => (
                  <li key={path} title={path} className="flex h-6 min-w-0 items-center gap-1.5 px-2 font-mono text-xs text-foreground">
                    <FileIcon className="size-3 flex-none text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-left [direction:rtl]"><bdi>{path}</bdi></span>
                  </li>
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        ),
      )}
      {changes.more > 0 && <div className="px-2 text-xs text-muted-foreground" data-testid="file-changes-more">{`and ${String(changes.more)} more`}</div>}
    </div>
  )
}
