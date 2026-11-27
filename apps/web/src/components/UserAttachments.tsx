import type { FileAttachment } from '@mishu/protocol'
import { useWritingUi } from '../state/writing.tsx'
import { Chip } from './Chips.tsx'
import styles from './UserAttachments.module.css'

export const isPdfPath = (path: string): boolean => path.toLowerCase().endsWith('.pdf')

export function UserAttachments({ files, mentions }: { files: readonly FileAttachment[]; mentions: readonly string[] }) {
  const { openPdf, openUpload } = useWritingUi()
  return (
    <div className={styles['row']} data-testid="user-files">
      {files.map((file, index) => (
        <Chip key={`${file.id}-${String(index)}`} testId="pdf-chip" label={file.name} title={`Open ${file.name} in the PDF tab`} onOpen={() => { openUpload(file.id, file.name) }} />
      ))}
      {mentions.map((path) => (
        <Chip
          key={path}
          testId="mention-chip"
          label={path}
          fromLeft
          {...(isPdfPath(path) ? { title: `Open ${path} in the PDF tab`, onOpen: () => { openPdf(path) } } : {})}
        />
      ))}
    </div>
  )
}
