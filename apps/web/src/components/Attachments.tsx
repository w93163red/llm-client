import { ImagePlus, Plus, X } from 'lucide-react'
import { useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent, HTMLAttributes, ReactNode } from 'react'
import { ACCEPT } from '../attachments/normalize.ts'
import type { Attachments } from '../attachments/useAttachments.ts'
import { cx } from '../lib/cx.ts'
import { ImageViewer, Thumb } from './ImageStrip.tsx'
import styles from './Attachments.module.css'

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
    const files = [...event.clipboardData.items].flatMap((item) => (item.kind === 'file' && item.type.startsWith('image/') ? (item.getAsFile() ?? []) : []))
    if (files.length === 0) return
    event.preventDefault()
    attachments.add(files)
  }
  return (
    <div
      {...rest}
      className={cx(className, over && styles['over'])}
      onPaste={onPaste}
      onDragEnter={(event) => { if (hasFiles(event)) setOver(true) }}
      onDragOver={(event) => { if (hasFiles(event)) event.preventDefault() }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
      onDrop={onDrop}
    >
      {children}
      {over && (
        <div className={styles['overlay']} data-testid="drop-overlay">
          <ImagePlus />
          {attachments.support.ok ? 'Drop images to attach them' : attachments.support.reason}
        </div>
      )}
    </div>
  )
}

export function AttachButton({ attachments, className }: { attachments: Attachments; className: string | undefined }) {
  const input = useRef<HTMLInputElement>(null)
  const { support } = attachments
  return (
    <span className={styles['wrap']} title={support.ok ? 'Attach images' : support.reason}>
      <button
        type="button"
        className={className}
        aria-label="Attach"
        data-testid="attach-button"
        {...(support.ok ? {} : { 'data-reason': support.reason })}
        disabled={!support.ok}
        onClick={() => { input.current?.click() }}
      >
        <Plus />
      </button>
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

export function AttachmentTray({ attachments }: { attachments: Attachments }) {
  const [open, setOpen] = useState<string | null>(null)
  const viewing = attachments.items.find((item) => item.key === open)
  return (
    <>
      {attachments.items.length > 0 && (
        <div className={styles['tray']} data-testid="attachment-tray">
          {attachments.items.map((item) => (
            <div key={item.key} className={cx(styles['item'], item.state === 'failed' && styles['failed'])} data-testid="attachment" data-state={item.state}>
              <Thumb url={item.previewUrl} label={item.name} onOpen={() => { setOpen(item.key) }}>
                {item.state === 'uploading' && <span className={styles['busy']} role="status" aria-label="Uploading" />}
                <button type="button" className={styles['remove']} aria-label={`Remove ${item.name}`} data-testid="attachment-remove" onClick={() => { attachments.remove(item.key) }}>
                  <X />
                </button>
              </Thumb>
            </div>
          ))}
        </div>
      )}
      {attachments.notice !== null && <div className={styles['notice']} role="alert" data-testid="attachment-notice">{attachments.notice}</div>}
      {viewing !== undefined && <ImageViewer url={viewing.previewUrl} label={viewing.name} onClose={() => { setOpen(null) }} />}
    </>
  )
}
