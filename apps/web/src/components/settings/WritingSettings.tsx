import { Puzzle } from 'lucide-react'
import { useState } from 'react'
import { BUILD_DIR_NAME } from '@mishu/protocol'
import type { LatexEngine } from '@mishu/protocol'
import { useWritingSettings } from '../../state/writing.tsx'
import { Row, Segmented, Switch } from './Controls.tsx'
import type { SectionProps } from './sections.ts'
import styles from './Settings.module.css'
import own from './WritingSettings.module.css'

const ENGINES: readonly { readonly value: LatexEngine; readonly label: string }[] = [
  { value: 'pdflatex', label: 'pdfLaTeX' },
  { value: 'xelatex', label: 'XeLaTeX' },
  { value: 'lualatex', label: 'LuaLaTeX' },
]

function FolderName({ value, onCommit }: { value: string; onCommit: (next: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? value
  const invalid = !BUILD_DIR_NAME.test(shown)
  const commit = () => {
    if (draft !== null && !invalid && draft !== value) onCommit(draft)
    setDraft(null)
  }
  return (
    <input
      type="text"
      className={own['text']}
      aria-label="Build folder"
      aria-invalid={invalid}
      title={invalid ? 'One folder name of letters, digits, dot, dash or underscore.' : undefined}
      value={shown}
      onChange={(event) => { setDraft(event.target.value) }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          event.stopPropagation()
          setDraft(null)
        }
      }}
    />
  )
}

export function WritingSettings({ entry }: SectionProps) {
  const { settings, error, update } = useWritingSettings()
  return (
    <section aria-label="Writing" data-testid="writing-settings">
      <h2 className={styles['pageTitle']}>Writing</h2>
      <p className={styles['lead']}>Preview PDFs and LaTeX papers next to the conversation, and see math in messages.</p>
      <div className={styles['blk']}>
        <div className={styles['head']}>
          <span className={styles['blkTitle']}>LaTeX and math</span>
          <span className={styles['src']}><Puzzle aria-hidden />{entry.plugin} plugin</span>
        </div>
        {error !== null && <div className={styles['error']} role="alert">{error}</div>}
        {settings === null ? (
          <div className={styles['empty']}>The writing plugin is not running. Turn it on in Plugins.</div>
        ) : (
          <>
            <Row title="Default LaTeX engine" hint={<>Used when the root file has no <code>% !TEX program</code> comment and the session has no choice of its own.</>}>
              <Segmented label="Default LaTeX engine" value={settings.engine} choices={ENGINES} onChange={(engine) => { update({ engine }) }} />
            </Row>
            <Row title="Build when files change" hint="Runs latexmk after a .tex, .bib, .sty or .cls file in the session folder changes, a moment after the last edit. A running build is cancelled when the next one starts.">
              <Switch checked={settings.autoBuild} label="Build when files change" onChange={(autoBuild) => { update({ autoBuild }) }} />
            </Row>
            <Row title="Build folder" hint="Where latexmk puts the PDF and the other output, inside the folder of the root file. A latexmkrc that sets its own output folder wins.">
              <FolderName value={settings.buildDir} onCommit={(buildDir) => { update({ buildDir }) }} />
            </Row>
            <Row title="SyncTeX" hint="Builds with -synctex=1, and lets a double-click in the PDF name the source file and line.">
              <Switch checked={settings.synctex} label="SyncTeX" onChange={(synctex) => { update({ synctex }) }} />
            </Row>
            <Row title="Render math in messages" hint={<>Draws <code>$x^2$</code>, <code>$$ … $$</code>, <code>\( … \)</code> and <code>\[ … \]</code> with KaTeX. Code stays as written, and a dollar sign in a price such as $5 stays a dollar sign.</>}>
              <Switch checked={settings.math} label="Render math in messages" onChange={(math) => { update({ math }) }} />
            </Row>
          </>
        )}
      </div>
    </section>
  )
}
