import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { ImageAttachment } from '@mishu/protocol'
import { attachmentUrl } from '../api/attachment-url.ts'
import { useMaybeApi } from '../state/api-context.tsx'
import styles from './ImageStrip.module.css'

export function ImageViewer({ url, label, onClose }: { url: string; label: string; onClose: () => void }) {
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', close)
    return () => { window.removeEventListener('keydown', close) }
  }, [onClose])
  return (
    <div className={styles['viewer']} role="dialog" aria-modal="true" aria-label={label} data-testid="image-viewer" onClick={onClose}>
      <img src={url} alt={label} className={styles['full']} data-testid="image-viewer-image" />
    </div>
  )
}

export function Thumb({ url, label, children, onOpen }: { url: string; label: string; children?: ReactNode; onOpen: () => void }) {
  return (
    <span className={styles['thumb']}>
      <button type="button" className={styles['open']} aria-label={`Open ${label}`} title={label} onClick={onOpen} data-testid="image-thumb">
        <img src={url} alt={label} />
      </button>
      {children}
    </span>
  )
}

export function ImageStrip({ images }: { images: readonly ImageAttachment[] }) {
  const api = useMaybeApi()
  const [open, setOpen] = useState<ImageAttachment | null>(null)
  const urlOf = (image: ImageAttachment) => api?.attachmentUrl(image.id) ?? attachmentUrl(image.id)
  return (
    <div className={styles['strip']} data-testid="user-images">
      {images.map((image, index) => (
        <Thumb key={`${image.id}-${String(index)}`} url={urlOf(image)} label={`Image ${String(index + 1)}`} onOpen={() => { setOpen(image) }} />
      ))}
      {open !== null && <ImageViewer url={urlOf(open)} label="Attached image" onClose={() => { setOpen(null) }} />}
    </div>
  )
}
