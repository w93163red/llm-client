import { ChevronDown, ChevronUp, Maximize2, Minus, Plus, Search, X } from 'lucide-react'
import { Suspense, useCallback, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import { messageOf } from '@mishu/protocol'
import type { SynctexHit } from '@mishu/protocol'
import { lazyNamed } from '../lib/lazyNamed.ts'
import { positionKey, savedPosition, savePosition } from '../pdf/positions.ts'
import type { FindState, PdfPoint } from '../pdf/viewer.ts'
import { useApi } from '../state/api-context.tsx'
import { usePdfList, usePdfStamp } from '../state/usePdfFiles.ts'
import { useWritingUi } from '../state/writing.tsx'
import { IconButton } from './IconButton.tsx'
import type { PdfHandle } from './PdfViewerHost.tsx'
import { SourcePeek } from './SourcePeek.tsx'
import type { SourceTarget } from './SourcePeek.tsx'
import styles from './PdfPanel.module.css'

const PdfViewerHost = lazyNamed(() => import('./PdfViewerHost.tsx'), 'PdfViewerHost')

type Spot = { readonly kind: 'hit'; readonly hit: SynctexHit } | { readonly kind: 'none' } | { readonly kind: 'error'; readonly message: string }

function FindBar({ state, onFind, onClose }: { state: FindState; onFind: (query: string, backwards: boolean) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const submit = (event: SyntheticEvent) => {
    event.preventDefault()
    onFind(query, false)
  }
  return (
    <form className={styles['search']} role="search" onSubmit={submit} data-testid="pdf-find">
      <input
        autoFocus
        type="search"
        aria-label="Find in PDF"
        aria-invalid={state.notFound}
        placeholder="Find in PDF"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          onFind(event.target.value, false)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose()
          if (event.key === 'Enter' && event.shiftKey) {
            event.preventDefault()
            onFind(query, true)
          }
        }}
      />
      <span className={styles['hits']} data-testid="pdf-find-count">{query === '' ? '' : state.notFound ? 'No matches' : `${String(state.current)} of ${String(state.total)}`}</span>
      <IconButton icon={ChevronUp} label="Previous match" size="sm" onClick={() => { onFind(query, true) }} />
      <IconButton icon={ChevronDown} label="Next match" size="sm" onClick={() => { onFind(query, false) }} />
      <IconButton icon={X} label="Close search" size="sm" onClick={onClose} />
    </form>
  )
}

export function PdfPanel({ sessionId }: { sessionId: string }) {
  const api = useApi()
  const { pdf, openPdf, openUpload, quote } = useWritingUi()
  const list = usePdfList(api, sessionId)
  const upload = pdf?.kind === 'upload' ? pdf : null
  const chosen = pdf?.kind === 'folder' ? pdf.path : upload === null ? (list.files[0]?.path ?? null) : null
  const info = usePdfStamp(api, sessionId, chosen)
  const handle = useRef<PdfHandle>(null)
  const [page, setPage] = useState({ current: 1, total: 0 })
  const [percent, setPercent] = useState(100)
  const [finding, setFinding] = useState(false)
  const [find, setFind] = useState<FindState>({ current: 0, total: 0, notFound: false })
  const [problem, setProblem] = useState<string | null>(null)
  const [spot, setSpot] = useState<Spot | null>(null)
  const [peek, setPeek] = useState<SourceTarget | null>(null)
  const [pageDraft, setPageDraft] = useState<string | null>(null)

  const onPoint = useCallback((point: PdfPoint) => {
    if (chosen === null) return
    setPeek(null)
    api.writing.synctex(sessionId, { ...point, pdf: chosen }).then(
      (hit) => { setSpot(hit === null ? { kind: 'none' } : { kind: 'hit', hit }) },
      (failure: unknown) => { setSpot({ kind: 'error', message: messageOf(failure) }) },
    )
  }, [api, sessionId, chosen])

  const handlers = {
    onPage: (current: number, total: number) => { setPage({ current, total }); setProblem(null) },
    onScale: setPercent,
    onFind: setFind,
    onPoint,
    onError: setProblem,
  }

  const choose = (value: string) => {
    if (upload !== null && value === uploadValue(upload)) openUpload(upload.id, upload.name)
    else openPdf(value)
  }

  if (upload === null && (chosen === null || info.missing)) {
    return (
      <div className={styles['root']} data-testid="pdf-panel">
        {list.files.length > 0 && <FileSelect options={list.files.map((file) => ({ value: file.path, label: file.path }))} value={chosen ?? ''} onChange={choose} />}
        <div className={styles['empty']} data-testid="pdf-empty">
          {chosen !== null ? (
            <><b>{chosen}</b> is not in this session&apos;s folder any more, or cannot be read.</>
          ) : list.loaded ? (
            <>No PDF in this folder yet. A PDF the agent writes shows here, and a <b>.pdf</b> path in the conversation opens here.</>
          ) : (
            'Looking for PDFs'
          )}
        </div>
      </div>
    )
  }

  const folderPaths = list.files.map((file) => file.path)
  const options = upload !== null
    ? [{ value: uploadValue(upload), label: upload.name }, ...folderPaths.map((path) => ({ value: path, label: path }))]
    : (folderPaths.includes(chosen ?? '') ? folderPaths : [chosen ?? '', ...folderPaths]).map((path) => ({ value: path, label: path }))
  const selected = upload !== null ? uploadValue(upload) : (chosen ?? '')
  const source = positionKey(sessionId, upload !== null ? uploadValue(upload) : (chosen ?? ''))
  const viewerUrl = upload !== null ? api.attachmentUrl(upload.id) : api.writing.pdfUrl(sessionId, chosen ?? '', Number(info.stamp?.split(':')[1]))
  const shown = upload !== null || info.stamp !== null
  const goTo = (event: SyntheticEvent) => {
    event.preventDefault()
    const wanted = Number(pageDraft)
    if (Number.isInteger(wanted)) handle.current?.goTo(wanted)
    setPageDraft(null)
  }

  return (
    <div className={styles['root']} data-testid="pdf-panel">
      <div className={styles['bar']}>
        <FileSelect options={options} value={selected} onChange={choose} />
        <span className={styles['group']}>
          <IconButton icon={ChevronUp} label="Previous page" size="sm" onClick={() => { handle.current?.goTo(page.current - 1) }} />
          <form onSubmit={goTo}>
            <input
              className={styles['page']}
              aria-label="Page number"
              data-testid="pdf-page"
              inputMode="numeric"
              value={pageDraft ?? String(page.current)}
              onChange={(event) => { setPageDraft(event.target.value) }}
              onBlur={() => { setPageDraft(null) }}
            />
          </form>
          <span className={styles['of']} data-testid="pdf-pages">{`/ ${String(page.total)}`}</span>
          <IconButton icon={ChevronDown} label="Next page" size="sm" onClick={() => { handle.current?.goTo(page.current + 1) }} />
        </span>
        <span className={styles['group']}>
          <IconButton icon={Minus} label="Zoom out" size="sm" onClick={() => { handle.current?.zoomOut() }} />
          <span className={styles['zoom']} data-testid="pdf-zoom">{`${String(percent)}%`}</span>
          <IconButton icon={Plus} label="Zoom in" size="sm" onClick={() => { handle.current?.zoomIn() }} />
          <IconButton icon={Maximize2} label="Fit to width" size="sm" onClick={() => { handle.current?.fitWidth() }} />
          <IconButton icon={Search} label="Find in PDF" size="sm" active={finding} onClick={() => { setFinding(!finding) }} />
        </span>
      </div>
      {finding && (
        <FindBar
          state={find}
          onFind={(query, backwards) => { if (query === '') handle.current?.clearFind(); else handle.current?.find(query, backwards) }}
          onClose={() => {
            setFinding(false)
            handle.current?.clearFind()
          }}
        />
      )}
      <div className={styles['stage']}>
        {shown && (
          <Suspense fallback={<div className={styles['empty']}>Loading the viewer</div>}>
            <PdfViewerHost
              handle={handle}
              source={source}
              url={viewerUrl}
              saved={savedPosition(source)}
              handlers={handlers}
              onLeave={savePosition}
            />
          </Suspense>
        )}
        {problem !== null && <div className={styles['notice']} data-tone="error" role="alert" data-testid="pdf-problem">{`This PDF could not be shown: ${problem}`}</div>}
      </div>
      {spot !== null && peek === null && <SpotBar spot={spot} onShow={(target) => { setPeek(target) }} onQuote={quote} onClose={() => { setSpot(null) }} />}
      {peek !== null && <SourcePeek sessionId={sessionId} target={peek} onClose={() => { setPeek(null) }} />}
    </div>
  )
}

interface FileOption {
  readonly value: string
  readonly label: string
}

const uploadValue = (upload: { readonly id: string }) => `upload:${upload.id}`

function FileSelect({ options, value, onChange }: { options: readonly FileOption[]; value: string; onChange: (value: string) => void }) {
  return (
    <select className={styles['file']} aria-label="PDF file" data-testid="pdf-file" value={value} onChange={(event) => { onChange(event.target.value) }}>
      {value === '' && <option value="">Choose a PDF</option>}
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  )
}

function SpotBar({ spot, onShow, onQuote, onClose }: { spot: Spot; onShow: (target: SourceTarget) => void; onQuote: (text: string) => void; onClose: () => void }) {
  return (
    <div className={styles['hit']} data-testid="synctex-hit">
      {spot.kind === 'hit' ? (
        <>
          <code className={styles['grow']} data-testid="synctex-reference">{`${spot.hit.path}:${String(spot.hit.line)}`}</code>
          <button type="button" className={styles['btn']} data-testid="synctex-show" onClick={() => { onShow({ path: spot.hit.path, line: spot.hit.line }) }}>Show</button>
          <button type="button" className={styles['btn']} data-testid="synctex-quote" onClick={() => { onQuote(`${spot.hit.path}:${String(spot.hit.line)} `) }}>Send to composer</button>
        </>
      ) : (
        <span className={styles['grow']} data-testid="synctex-none">{spot.kind === 'none' ? 'No source line at that spot. Double-click on text.' : spot.message}</span>
      )}
      <IconButton icon={X} label="Dismiss" size="sm" onClick={onClose} />
    </div>
  )
}
