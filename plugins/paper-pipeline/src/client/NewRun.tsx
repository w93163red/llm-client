import { useState } from 'react'
import type { SyntheticEvent } from 'react'
import { AbsolutePath } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import { messageOf, startRun } from './api.ts'
import type { StartRun } from './api.ts'
import { cx } from './cx.ts'
import { parseTarget } from './target.ts'
import styles from './newrun.module.css'

const STARTS = {
  scratch: 'Start from scratch',
  project: 'Continue a project',
  reference: 'Use a reference paper',
} as const
type Start = keyof typeof STARTS
const START_OPTIONS = Object.keys(STARTS) as Start[]

export function NewRun({ onStarted }: { readonly onStarted: (id: string) => void }) {
  const { api, ui } = useHost()
  const [start, setStart] = useState<Start>('scratch')
  const [reference, setReference] = useState<'upload' | 'link'>('upload')
  const [file, setFile] = useState<File>()
  const [link, setLink] = useState('')
  const [folder, setFolder] = useState('')
  const [brief, setBrief] = useState('')
  const [title, setTitle] = useState('')
  const [venue, setVenue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const parsed = parseTarget(link)
  const projectFolder = folder.trim()
  const researchBrief = brief.trim()
  const context = researchBrief === '' ? {} : { brief: researchBrief }
  let input: StartRun | undefined
  if (start === 'scratch') input = { source: { kind: 'scratch', ...context } }
  else if (start === 'project') {
    if (AbsolutePath.safeParse(projectFolder).success) input = { source: { kind: 'project', folder: projectFolder, ...context } }
  } else if (reference === 'upload') {
    if (file !== undefined) input = { file }
  } else if (parsed.kind === 'ok') input = { target: parsed.target }

  const submit = async (event: SyntheticEvent): Promise<void> => {
    event.preventDefault()
    if (input === undefined || busy) return
    setBusy(true)
    setError(undefined)
    try {
      const name = title.trim()
      const venueId = venue.trim().toLowerCase()
      const run = await startRun(api, {
        ...input,
        ...(name === '' ? {} : { title: name }),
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
      <div className={styles['seg']} role="radiogroup" aria-label="How to start the run">
        {START_OPTIONS.map((option) => (
          <button key={option} type="button" role="radio" aria-checked={start === option} className={cx(start === option && styles['on'])} data-testid={`paper-start-${option}`} onClick={() => { setStart(option); setError(undefined) }}>{STARTS[option]}</button>
        ))}
      </div>
      {start === 'reference' ? (
        <>
          <p className={styles['lead']}>Use a reference paper to start the automated pipeline at 3.1, finding limitations.</p>
          <div className={styles['seg']} role="radiogroup" aria-label="Reference paper">
            <button type="button" role="radio" aria-checked={reference === 'upload'} className={cx(reference === 'upload' && styles['on'])} data-testid="paper-reference-upload" onClick={() => { setReference('upload') }}>Upload a PDF</button>
            <button type="button" role="radio" aria-checked={reference === 'link'} className={cx(reference === 'link' && styles['on'])} data-testid="paper-reference-link" onClick={() => { setReference('link') }}>arXiv id or link</button>
          </div>
          {reference === 'upload' ? (
            <label className={styles['field']}>
              <span>Paper, as a PDF</span>
              <input type="file" accept="application/pdf,.pdf" className={styles['file']} data-testid="paper-file" onChange={(event) => { setFile(event.target.files?.[0]) }} />
            </label>
          ) : (
            <label className={styles['field']}>
              <span>arXiv id, or the address of the PDF</span>
              <ui.Input value={link} onChange={(event) => { setLink(event.target.value) }} placeholder="2609.19644 or https://arxiv.org/abs/2609.19644" data-testid="paper-link" />
              {parsed.kind === 'bad' && <small className={styles['hint']}>{parsed.message}</small>}
            </label>
          )}
        </>
      ) : (
        <>
          <p className={styles['lead']}>{start === 'scratch' ? 'Prepare a research plan in a new working folder.' : 'Prepare the next research steps in your existing folder.'} Open the project chat to review and send the prepared message.</p>
          {start === 'project' && (
            <label className={styles['field']}>
              <span>Project folder on the server</span>
              <ui.Input value={folder} onChange={(event) => { setFolder(event.target.value) }} placeholder="/absolute/path/to/project" spellCheck={false} data-testid="paper-project-folder" />
            </label>
          )}
          <label className={styles['field']}>
            <span>Research brief, optional</span>
            <textarea className={styles['brief']} value={brief} onChange={(event) => { setBrief(event.target.value) }} placeholder="Research goal, evidence you have, or what to do next" maxLength={6000} rows={4} data-testid="paper-brief" />
          </label>
        </>
      )}
      <label className={styles['field']}>
        <span>Name of the run, optional</span>
        <ui.Input value={title} onChange={(event) => { setTitle(event.target.value) }} maxLength={120} />
      </label>
      <label className={styles['field']}>
        <span>Venue, optional</span>
        <ui.Input value={venue} onChange={(event) => { setVenue(event.target.value) }} placeholder={start === 'reference' ? 'iclr2025' : 'icse2027'} maxLength={40} />
      </label>
      {error !== undefined && <p className={styles['error']} role="alert">{error}</p>}
      <div className={styles['actions']}>
        <ui.Button tone="primary" type="submit" disabled={busy || input === undefined}>{busy ? 'Starting' : 'Start the run'}</ui.Button>
      </div>
    </form>
  )
}
