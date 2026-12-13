import { FileText } from 'lucide-react'
import { useState } from 'react'
import type { SyntheticEvent } from 'react'
import { AbsolutePath } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import { messageOf, startRun } from './api.ts'
import type { StartRun } from './api.ts'
import { parseTarget } from './target.ts'
import { ERROR, FIELD, FIELD_LABEL, SEGMENT, SEGMENTS, TEXTAREA } from './look.ts'

const STARTS = {
  scratch: 'Start from scratch',
  project: 'Continue a project',
  reference: 'Use a reference paper',
} as const
type Start = keyof typeof STARTS
const START_OPTIONS = Object.keys(STARTS) as Start[]

function Segment({ selected, testId, label, onSelect }: { readonly selected: boolean; readonly testId: string; readonly label: string; readonly onSelect: () => void }) {
  return <button type="button" role="radio" aria-checked={selected} className={SEGMENT} data-testid={testId} onClick={onSelect}>{label}</button>
}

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
    <form className="mx-auto flex w-full max-w-[560px] flex-col gap-3.5 px-8 pt-8 pb-16 max-[540px]:px-4 max-[540px]:pt-5 max-[540px]:pb-12" onSubmit={(event) => { void submit(event) }} data-testid="paper-new-run">
      <h1 className="m-0 text-xl/[30px] font-medium">New run</h1>
      <div className={SEGMENTS} role="radiogroup" aria-label="How to start the run">
        {START_OPTIONS.map((option) => <Segment key={option} selected={start === option} testId={`paper-start-${option}`} label={STARTS[option]} onSelect={() => { setStart(option); setError(undefined) }} />)}
      </div>
      {start === 'reference' ? (
        <>
          <p className="m-0 text-[13px]/5 text-muted-foreground">Use a reference paper to start the automated pipeline at 3.1, finding limitations.</p>
          <div className={SEGMENTS} role="radiogroup" aria-label="Reference paper">
            <Segment selected={reference === 'upload'} testId="paper-reference-upload" label="Upload a PDF" onSelect={() => { setReference('upload') }} />
            <Segment selected={reference === 'link'} testId="paper-reference-link" label="arXiv id or link" onSelect={() => { setReference('link') }} />
          </div>
          {reference === 'upload' ? (
            <label className={FIELD}>
              <span className={FIELD_LABEL}>Paper, as a PDF</span>
              <span
                className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border bg-card p-2.5 text-sm text-card-foreground transition-colors focus-within:ring-3 focus-within:ring-ring/30 hover:bg-muted/50 data-[state=idle]:border-dashed"
                data-slot="attachment"
                data-state={file === undefined ? 'idle' : 'done'}
              >
                <span data-slot="attachment-media" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                  <FileText className="size-4" aria-hidden />
                </span>
                <span data-slot="attachment-content" className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm/5 font-medium">{file === undefined ? 'Choose a PDF' : file.name}</span>
                  <span className="text-xs/[18px] text-muted-foreground">{file === undefined ? 'The reference paper the pipeline starts from' : `${(file.size / 1024).toFixed(file.size < 10240 ? 1 : 0)} KB`}</span>
                </span>
                <input type="file" accept="application/pdf,.pdf" className="sr-only" data-testid="paper-file" onChange={(event) => { setFile(event.target.files?.[0]) }} />
              </span>
            </label>
          ) : (
            <label className={FIELD}>
              <span className={FIELD_LABEL}>arXiv id, or the address of the PDF</span>
              <ui.Input className="w-full" value={link} onChange={(event) => { setLink(event.target.value) }} placeholder="2609.19644 or https://arxiv.org/abs/2609.19644" data-testid="paper-link" />
              {parsed.kind === 'bad' && <small className="text-xs/[18px] text-muted-foreground">{parsed.message}</small>}
            </label>
          )}
        </>
      ) : (
        <>
          <p className="m-0 text-[13px]/5 text-muted-foreground">{start === 'scratch' ? 'Prepare a research plan in a new working folder.' : 'Prepare the next research steps in your existing folder.'} Open the project chat to review and send the prepared message.</p>
          {start === 'project' && (
            <label className={FIELD}>
              <span className={FIELD_LABEL}>Project folder on the server</span>
              <ui.Input className="w-full" value={folder} onChange={(event) => { setFolder(event.target.value) }} placeholder="/absolute/path/to/project" spellCheck={false} data-testid="paper-project-folder" />
            </label>
          )}
          <label className={FIELD}>
            <span className={FIELD_LABEL}>Research brief, optional</span>
            <textarea className={TEXTAREA} value={brief} onChange={(event) => { setBrief(event.target.value) }} placeholder="Research goal, evidence you have, or what to do next" maxLength={6000} rows={4} data-testid="paper-brief" />
          </label>
        </>
      )}
      <label className={FIELD}>
        <span className={FIELD_LABEL}>Name of the run, optional</span>
        <ui.Input className="w-full" value={title} onChange={(event) => { setTitle(event.target.value) }} maxLength={120} />
      </label>
      <label className={FIELD}>
        <span className={FIELD_LABEL}>Venue, optional</span>
        <ui.Input className="w-full" value={venue} onChange={(event) => { setVenue(event.target.value) }} placeholder={start === 'reference' ? 'iclr2025' : 'icse2027'} maxLength={40} />
      </label>
      {error !== undefined && <p className={ERROR} role="alert">{error}</p>}
      <div className="flex gap-2">
        <ui.Button tone="primary" type="submit" disabled={busy || input === undefined}>{busy ? 'Starting' : 'Start the run'}</ui.Button>
      </div>
    </form>
  )
}
