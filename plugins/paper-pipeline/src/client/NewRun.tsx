import { useState } from 'react'
import type { SyntheticEvent } from 'react'
import { useHost } from '@mishu/plugin-client'
import { messageOf, startRun } from './api.ts'
import { cx } from './cx.ts'
import { parseTarget } from './target.ts'
import styles from './newrun.module.css'

type Source = 'upload' | 'link'

export function NewRun({ onStarted }: { readonly onStarted: (id: string) => void }) {
  const { api, ui } = useHost()
  const [source, setSource] = useState<Source>('upload')
  const [file, setFile] = useState<File>()
  const [link, setLink] = useState('')
  const [title, setTitle] = useState('')
  const [venue, setVenue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const parsed = parseTarget(link)
  const ready = source === 'upload' ? file !== undefined : parsed.kind === 'ok'
  const hint = source === 'link' && parsed.kind === 'bad' ? parsed.message : undefined

  const submit = async (event: SyntheticEvent): Promise<void> => {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    setError(undefined)
    try {
      const venueId = venue.trim().toLowerCase()
      const run = await startRun(api, {
        ...(source === 'upload' && file !== undefined ? { file } : {}),
        ...(source === 'link' && parsed.kind === 'ok' ? { target: parsed.target } : {}),
        ...(title.trim() === '' ? {} : { title: title.trim() }),
        ...(venueId === '' ? {} : { venue: venueId }),
      })
      onStarted(run.id)
    } catch (failure) {
      setError(messageOf(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className={styles['form']} onSubmit={(event) => { void submit(event) }} data-testid="paper-new-run">
      <h1>New run</h1>
      <p className={styles['lead']}>Give the paper the pipeline starts from. Every run begins at 3.1, finding limitations in that paper. The server keeps a copy in the run folder.</p>
      <div className={styles['seg']} role="radiogroup" aria-label="Where the paper comes from">
        <button type="button" role="radio" aria-checked={source === 'upload'} className={cx(source === 'upload' && styles['on'])} onClick={() => { setSource('upload') }}>Upload a PDF</button>
        <button type="button" role="radio" aria-checked={source === 'link'} className={cx(source === 'link' && styles['on'])} onClick={() => { setSource('link') }}>arXiv id or link</button>
      </div>
      {source === 'upload' ? (
        <label className={styles['field']}>
          <span>Paper, as a PDF</span>
          <input type="file" accept="application/pdf,.pdf" className={styles['file']} data-testid="paper-file" onChange={(event) => { setFile(event.target.files?.[0]) }} />
        </label>
      ) : (
        <label className={styles['field']}>
          <span>arXiv id, or the address of the PDF</span>
          <ui.Input value={link} onChange={(event) => { setLink(event.target.value) }} placeholder="2609.19644 or https://arxiv.org/abs/2609.19644" data-testid="paper-link" />
          {hint !== undefined && <small className={styles['hint']}>{hint}</small>}
        </label>
      )}
      <label className={styles['field']}>
        <span>Name of the run, optional</span>
        <ui.Input value={title} onChange={(event) => { setTitle(event.target.value) }} placeholder="The file name or the arXiv id when empty" maxLength={120} />
      </label>
      <label className={styles['field']}>
        <span>Venue, optional</span>
        <ui.Input value={venue} onChange={(event) => { setVenue(event.target.value) }} placeholder="iclr2025" maxLength={40} />
      </label>
      {error !== undefined && <p className={styles['error']} role="alert">{error}</p>}
      <div className={styles['actions']}>
        <ui.Button tone="primary" type="submit" disabled={busy || !ready}>{busy ? 'Starting' : 'Start the run'}</ui.Button>
      </div>
    </form>
  )
}
