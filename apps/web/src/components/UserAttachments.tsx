import { FileText } from 'lucide-react'
import type { FileAttachment } from '@mishu/protocol'
import { cn } from '../lib/utils.ts'
import { useWritingUi } from '../state/writing.tsx'
import { Attachment, AttachmentContent, AttachmentMedia, AttachmentTitle, AttachmentTrigger } from './ui/attachment.tsx'

export const isPdfPath = (path: string): boolean => path.toLowerCase().endsWith('.pdf')

interface FileChipProps {
  readonly testId: string
  readonly label: string
  readonly title: string
  readonly fromLeft?: boolean
  readonly onOpen?: () => void
}

function FileChip({ testId, label, title, fromLeft = false, onOpen }: FileChipProps) {
  return (
    <Attachment size="xs" className="min-w-0 max-w-full" title={title} data-testid={testId}>
      <AttachmentMedia><FileText /></AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle className={cn(fromLeft && 'text-left [direction:rtl]')}><bdi>{label}</bdi></AttachmentTitle>
      </AttachmentContent>
      {onOpen !== undefined && <AttachmentTrigger aria-label={title} onClick={onOpen} />}
    </Attachment>
  )
}

export function UserAttachments({ files, mentions }: { files: readonly FileAttachment[]; mentions: readonly string[] }) {
  const { openPdf, openUpload } = useWritingUi()
  return (
    <div className="mt-1.5 flex max-w-full flex-wrap justify-end gap-1.5" data-testid="user-files">
      {files.map((file, index) => (
        <FileChip key={`${file.id}-${String(index)}`} testId="pdf-chip" label={file.name} title={`Open ${file.name} in Preview`} onOpen={() => { openUpload(file.id, file.name) }} />
      ))}
      {mentions.map((path) => (
        <FileChip
          key={path}
          testId="mention-chip"
          label={path}
          title={isPdfPath(path) ? `Open ${path} in Preview` : path}
          fromLeft
          {...(isPdfPath(path) ? { onOpen: () => { openPdf(path) } } : {})}
        />
      ))}
    </div>
  )
}
