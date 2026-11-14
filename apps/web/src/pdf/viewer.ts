import * as pdfjs from 'pdfjs-dist'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { EventBus, PDFFindController, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs'
import viewerCss from 'pdfjs-dist/web/pdf_viewer.css?inline'
import { injectStyle } from '../lib/injectStyle.ts'

export interface PdfPosition {
  readonly page: number
  readonly scale: string
  readonly top: number
  readonly left: number
}

export interface PdfPoint {
  readonly page: number
  readonly x: number
  readonly y: number
}

export interface FindState {
  readonly current: number
  readonly total: number
  readonly notFound: boolean
}

export interface PdfHandlers {
  onPage(page: number, total: number): void
  onScale(percent: number): void
  onFind(state: FindState): void
  onPoint(point: PdfPoint): void
  onError(message: string): void
}

export interface PdfController {
  load(url: string, restore: PdfPosition | null): Promise<void>
  position(): PdfPosition | null
  zoomIn(): void
  zoomOut(): void
  fitWidth(): void
  goTo(page: number): void
  find(query: string, backwards: boolean): void
  clearFind(): void
  destroy(): void
}

const DEFAULT_SCALE = 'page-width'

function ensureWorker(): void {
  if (pdfjs.GlobalWorkerOptions.workerPort !== null) return
  pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url), { type: 'module' })
}

interface FindMatches {
  readonly current: number
  readonly total: number
}

interface PageView {
  readonly div: HTMLElement
  readonly viewport: { readonly scale: number }
}

const FOUND = 0
const NOT_FOUND = 1

export function mountPdf(container: HTMLDivElement, viewerElement: HTMLDivElement, handlers: PdfHandlers): PdfController {
  injectStyle('pdf-viewer', viewerCss)
  ensureWorker()
  const eventBus = new EventBus()
  const linkService = new PDFLinkService({ eventBus })
  const findController = new PDFFindController({ linkService, eventBus })
  const viewer = new PDFViewer({ container, viewer: viewerElement, eventBus, linkService, findController, textLayerMode: 1, removePageBorders: true })
  linkService.setViewer(viewer)

  let doc: PDFDocumentProxy | null = null
  let task: PDFDocumentLoadingTask | null = null
  let generation = 0
  let notFound = false
  let lastMatches: FindMatches = { current: 0, total: 0 }

  const report = (): void => { handlers.onFind({ ...lastMatches, notFound }) }
  eventBus.on('pagechanging', (event: { pageNumber: number }) => { handlers.onPage(event.pageNumber, viewer.pagesCount) })
  eventBus.on('scalechanging', (event: { scale: number }) => { handlers.onScale(Math.round(event.scale * 100)) })
  eventBus.on('updatefindmatchescount', (event: { matchesCount: FindMatches }) => {
    lastMatches = event.matchesCount
    report()
  })
  eventBus.on('updatefindcontrolstate', (event: { state: number; matchesCount: FindMatches }) => {
    notFound = event.state === NOT_FOUND
    if (event.state === FOUND || event.state === NOT_FOUND) lastMatches = event.matchesCount
    report()
  })

  const onDoubleClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Element)) return
    const pageElement = event.target.closest<HTMLElement>('.page')
    const number = Number(pageElement?.dataset['pageNumber'])
    if (pageElement === null || !Number.isInteger(number)) return
    const view = viewer.getPageView(number - 1) as PageView | undefined
    if (view === undefined) return
    const box = view.div.getBoundingClientRect()
    const points = view.viewport.scale
    handlers.onPoint({ page: number, x: (event.clientX - box.left - view.div.clientLeft) / points, y: (event.clientY - box.top - view.div.clientTop) / points })
  }
  container.addEventListener('dblclick', onDoubleClick)

  const position = (): PdfPosition | null =>
    doc === null ? null : { page: viewer.currentPageNumber, scale: viewer.currentScaleValue, top: container.scrollTop, left: container.scrollLeft }

  return {
    async load(url, restore) {
      const mine = ++generation
      const previous = restore ?? position()
      const opening = pdfjs.getDocument({ url })
      let next: PDFDocumentProxy
      try {
        next = await opening.promise
      } catch (error) {
        if (mine === generation) handlers.onError(error instanceof Error ? error.message : 'The PDF could not be read.')
        return
      }
      if (mine !== generation) {
        void opening.destroy()
        return
      }
      const retired = task
      task = opening
      doc = next
      await new Promise<void>((resolve) => {
        eventBus.on('pagesinit', () => {
          viewer.currentScaleValue = previous?.scale ?? DEFAULT_SCALE
          if (previous !== null) {
            viewer.currentPageNumber = Math.min(previous.page, viewer.pagesCount)
            container.scrollTop = previous.top
            container.scrollLeft = previous.left
          }
          handlers.onPage(viewer.currentPageNumber, viewer.pagesCount)
          resolve()
        }, { once: true })
        viewer.setDocument(next)
        linkService.setDocument(next, null)
      })
      if (retired !== null) void retired.destroy()
    },
    position,
    zoomIn: () => { viewer.increaseScale() },
    zoomOut: () => { viewer.decreaseScale() },
    fitWidth: () => { viewer.currentScaleValue = DEFAULT_SCALE },
    goTo: (page) => { viewer.currentPageNumber = Math.max(1, Math.min(page, Math.max(1, viewer.pagesCount))) },
    find(query, backwards) {
      eventBus.dispatch('find', { source: container, type: 'again', query, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: backwards, matchDiacritics: false })
    },
    clearFind() {
      eventBus.dispatch('findbarclose', { source: container })
      lastMatches = { current: 0, total: 0 }
      notFound = false
      report()
    },
    destroy() {
      generation++
      container.removeEventListener('dblclick', onDoubleClick)
      viewer.setDocument(null)
      void task?.destroy()
      doc = null
    },
  }
}
