import { useEffect, useImperativeHandle, useRef } from 'react'
import type { Ref } from 'react'
import { mountPdf } from '../pdf/viewer.ts'
import type { PdfController, PdfHandlers, PdfPosition } from '../pdf/viewer.ts'
import styles from './PdfPanel.module.css'

export type PdfHandle = Pick<PdfController, 'zoomIn' | 'zoomOut' | 'fitWidth' | 'goTo' | 'find' | 'clearFind'>

export interface PdfViewerHostProps {
  readonly source: string
  readonly url: string
  readonly saved: PdfPosition | null
  readonly handlers: PdfHandlers
  readonly onLeave: (source: string, position: PdfPosition | null) => void
  readonly handle: Ref<PdfHandle>
}

export function PdfViewerHost({ source, url, saved, handlers, onLeave, handle }: PdfViewerHostProps) {
  const container = useRef<HTMLDivElement>(null)
  const viewer = useRef<HTMLDivElement>(null)
  const controller = useRef<PdfController | null>(null)
  const latest = useRef({ handlers, saved, onLeave })
  latest.current = { handlers, saved, onLeave }

  const lastSource = useRef<string | null>(null)
  useEffect(() => () => {
    if (lastSource.current !== null) latest.current.onLeave(lastSource.current, controller.current?.position() ?? null)
  }, [])

  useEffect(() => {
    if (container.current === null || viewer.current === null) return
    const mounted = mountPdf(container.current, viewer.current, {
      onPage: (page, total) => { latest.current.handlers.onPage(page, total) },
      onScale: (percent) => { latest.current.handlers.onScale(percent) },
      onFind: (state) => { latest.current.handlers.onFind(state) },
      onPoint: (point) => { latest.current.handlers.onPoint(point) },
      onError: (message) => { latest.current.handlers.onError(message) },
    })
    controller.current = mounted
    return () => {
      mounted.destroy()
      controller.current = null
    }
  }, [])

  useEffect(() => {
    const mounted = controller.current
    if (mounted === null) return
    const sameDocument = lastSource.current === source
    if (!sameDocument && lastSource.current !== null) latest.current.onLeave(lastSource.current, mounted.position())
    lastSource.current = source
    void mounted.load(url, sameDocument ? null : latest.current.saved)
  }, [source, url])

  useImperativeHandle(handle, () => ({
    zoomIn: () => { controller.current?.zoomIn() },
    zoomOut: () => { controller.current?.zoomOut() },
    fitWidth: () => { controller.current?.fitWidth() },
    goTo: (page) => { controller.current?.goTo(page) },
    find: (query, backwards) => { controller.current?.find(query, backwards) },
    clearFind: () => { controller.current?.clearFind() },
  }), [])

  return (
    <div ref={container} className={styles['viewport']} data-testid="pdf-viewport">
      <div ref={viewer} className="pdfViewer" />
    </div>
  )
}
