import type { ComposerInput } from '../composer/useComposerInput.ts'
import { CompletionMenu, CompletionNote } from './CompletionMenu.tsx'
import styles from './ComposerField.module.css'

export interface ComposerFieldProps {
  input: ComposerInput
  placeholder: string
  rows: number
  opens?: 'above' | 'below'
}

export function ComposerField({ input, placeholder, rows, opens = 'above' }: ComposerFieldProps) {
  const { textarea, menu, note, ghost } = input
  return (
    <>
      <div className={styles['field']}>
        <textarea className={styles['editor']} aria-label="Message" placeholder={placeholder} rows={rows} {...textarea} />
        {ghost !== null && (
          <div className={styles['ghost']} aria-hidden="true" data-testid="completion-ghost">
            <span className={styles['spacer']}>{textarea.value}</span>
            {ghost}
          </div>
        )}
      </div>
      {menu !== null && <CompletionMenu menu={menu} opens={opens} />}
      {note !== null && <CompletionNote text={note} opens={opens} />}
    </>
  )
}
