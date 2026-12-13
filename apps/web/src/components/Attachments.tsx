import { FileText, ImagePlus, Plus, X } from 'lucide-react'
import { useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent, HTMLAttributes, ReactNode } from 'react'
import { acceptedType, ACCEPT } from '../attachments/types.ts'
import type { Attachments } from '../attachments/useAttachments.ts'
import { formatBytes } from '../lib/format.ts'
import { cn } from '../lib/utils.ts'
import { ImageViewer } from './ImageStrip.tsx'
import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentDescription, AttachmentMedia, AttachmentTitle } from './ui/attachment.tsx'
import { InputGroupButton } from './ui/input-group.tsx'
import { Spinner } from './ui/spinner.tsx'

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')

interface DropZoneProps extends HTMLAttributes<HTMLDivElement> {
  attachments: Attachments
  children: ReactNode
}

export function AttachDropZone({ attachments, children, className, ...rest }: DropZoneProps) {
  const [over, setOver] = useState(false)
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    setOver(false)
    attachments.add([...event.dataTransfer.files])
  }
  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const files = [...event.clipboardData.items].flatMap((item) => (item.kind === 'file' && acceptedType({ type: item.type, name: '' }) !== null ? (item.getAsFile() ?? []) : []))
    if (files.length === 0) return
    event.preventDefault()
    attachments.add(files)
  }
  return (
    <div
      {...rest}
      className={cn(className, over && 'outline-2 -outline-offset-4 outline-dashed outline-ring')}
      onPaste={onPaste}
      onDragEnter={(event) => { if (hasFiles(event)) setOver(true) }}
      onDragOver={(event) => { if (hasFiles(event)) event.preventDefault() }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
      onDrop={onDrop}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-2 rounded-3xl bg-background/80 px-4 text-center text-sm text-foreground" data-testid="drop-overlay">
          <ImagePlus className="size-[18px] flex-none" />
          {attachments.support.ok ? 'Drop images or a PDF to attach them' : `Drop a PDF to attach it. ${attachments.support.reason}`}
        </div>
      )}
    </div>
  )
}

export function AttachButton({ attachments, className }: { attachments: Attachments; className: string | undefined }) {
  const input = useRef<HTMLInputElement>(null)
  const { support, available } = attachments
  const title = support.ok ? 'Attach images or a PDF' : available ? `Attach a PDF. ${support.reason}` : support.reason
  return (
    <span className="inline-flex" title={title}>
      <InputGroupButton
        variant="outline"
        size="icon-sm"
        className={cn('rounded-full', className)}
        aria-label="Attach"
        data-testid="attach-button"
        {...(support.ok ? {} : { 'data-reason': support.reason })}
        disabled={!available}
        onClick={() => { input.current?.click() }}
      >
        <Plus />
      </InputGroupButton>
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept={ACCEPT}
        data-testid="attach-input"
        onChange={(event) => {
          attachments.add([...(event.target.files ?? [])])
          event.target.value = ''
        }}
      />
    </span>
  )
}

const UI_STATE = { ready: 'done', uploading: 'uploading', failed: 'error' } as const

export function AttachmentTray({ attachments }: { attachments: Attachments }) {
  const [open, setOpen] = useState<string | null>(null)
  const viewing = attachments.items.find((item) => item.key === open)
  return (
    <>
      {attachments.items.length > 0 && (
        <div className="flex flex-wrap gap-2 px-3 pt-3" data-testid="attachment-tray">
          {attachments.items.map((item) => (
            <div key={item.key} className="contents" data-testid="attachment" data-kind={item.kind} data-state={item.state}>
              <Attachment size="sm" state={UI_STATE[item.state]} className="max-w-60 min-w-0">
                <AttachmentMedia variant={item.kind === 'image' ? 'image' : 'icon'} className={cn(item.state === 'failed' && 'opacity-60')}>
                  {item.kind === 'image' ? (
                    <button type="button" className="size-full cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Open ${item.name}`} title={item.name} data-testid="image-thumb" onClick={() => { setOpen(item.key) }}>
                      <img src={item.previewUrl} alt={item.name} className="size-full object-cover" />
                    </button>
                  ) : (
                    <FileText />
                  )}
                </AttachmentMedia>
                <AttachmentContent>
                  <AttachmentTitle title={item.name} data-testid="attachment-name">{item.name}</AttachmentTitle>
                  {item.kind === 'pdf' && <AttachmentDescription>{formatBytes(item.size)}</AttachmentDescription>}
                </AttachmentContent>
                <AttachmentActions>
                  {item.state === 'uploading' && <Spinner className="size-3.5 text-muted-foreground" aria-label="Uploading" />}
                  <AttachmentAction aria-label={`Remove ${item.name}`} data-testid="attachment-remove" onClick={() => { attachments.remove(item.key) }}>
                    <X />
                  </AttachmentAction>
                </AttachmentActions>
              </Attachment>
            </div>
          ))}
        </div>
      )}
      {attachments.notice !== null && <div className="px-4 pt-2 text-xs text-destructive" role="alert" data-testid="attachment-notice">{attachments.notice}</div>}
      {viewing?.kind === 'image' && <ImageViewer url={viewing.previewUrl} label={viewing.name} onClose={() => { setOpen(null) }} />}
    </>
  )
}
