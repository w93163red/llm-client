import { X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ImageAttachment } from '@mishu/protocol'
import { attachmentUrl } from '../api/attachment-url.ts'
import { useMaybeApi } from '../state/api-context.tsx'
import { Attachment, AttachmentTrigger } from './ui/attachment.tsx'
import { Button } from './ui/button.tsx'
import { Dialog, DialogContent } from './ui/dialog.tsx'

export function ImageViewer({ url, label, restoreFocus, onClose }: { url: string; label: string; restoreFocus?: () => void; onClose: () => void }) {
  const closeButton = useRef<HTMLButtonElement | null>(null)
  const focusOnMount = useCallback((node: HTMLButtonElement | null) => {
    closeButton.current = node
    node?.focus({ preventScroll: true })
  }, [])

  useLayoutEffect(() => {
    const before = document.activeElement
    return () => {
      if (restoreFocus !== undefined) restoreFocus()
      else if (before instanceof HTMLElement) before.focus({ preventScroll: true })
    }
  }, [restoreFocus])

  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', close)
    return () => { window.removeEventListener('keydown', close) }
  }, [onClose])

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        showCloseButton={false}
        aria-label={label}
        data-testid="image-viewer"
        initialFocus={closeButton}
        finalFocus={false}
        className="inset-0 top-0 left-0 h-full max-w-none translate-x-0 translate-y-0 cursor-zoom-out place-items-center gap-2 overflow-hidden rounded-none bg-black/70 p-[clamp(12px,2vw,24px)] shadow-none ring-0 [grid-template:auto_minmax(0,1fr)/minmax(0,1fr)] sm:max-w-none"
        onClick={(event) => { event.stopPropagation(); onClose() }}
      >
        <Button ref={focusOnMount} variant="secondary" size="icon" className="justify-self-end" aria-label="Close image" title="Close image">
          <X aria-hidden="true" />
        </Button>
        <img src={url} alt={label} className="h-auto max-h-full w-auto max-w-full rounded-2xl bg-card shadow-lg" data-testid="image-viewer-image" />
      </DialogContent>
    </Dialog>
  )
}

export function Thumb({ url, label, children, onOpen }: { url: string; label: string; children?: ReactNode; onOpen: () => void }) {
  return (
    <span className="relative inline-flex">
      <Attachment className="isolate size-18 flex-none overflow-hidden rounded-2xl p-0">
        <AttachmentTrigger className="cursor-zoom-in" aria-label={`Open ${label}`} title={label} onClick={onOpen} data-testid="image-thumb">
          <img src={url} alt={label} className="block size-full object-cover" />
        </AttachmentTrigger>
      </Attachment>
      {children}
    </span>
  )
}

export function ImageStrip({ images }: { images: readonly ImageAttachment[] }) {
  const api = useMaybeApi()
  const [open, setOpen] = useState<ImageAttachment | null>(null)
  const urlOf = (image: ImageAttachment) => api?.attachmentUrl(image.id) ?? attachmentUrl(image.id)
  return (
    <div className="mb-1.5 flex flex-wrap justify-end gap-1.5" data-testid="user-images">
      {images.map((image, index) => (
        <Thumb key={`${image.id}-${String(index)}`} url={urlOf(image)} label={`Image ${String(index + 1)}`} onOpen={() => { setOpen(image) }} />
      ))}
      {open !== null && <ImageViewer url={urlOf(open)} label="Attached image" onClose={() => { setOpen(null) }} />}
    </div>
  )
}
