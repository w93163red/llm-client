import { ATTACHMENT_TYPES, AttachmentMime } from '@mishu/protocol'
import type { AttachmentType } from '@mishu/protocol'

const MIMES = AttachmentMime.options

export const ACCEPT = MIMES.join(',')

const MIME_ALIASES: Readonly<Record<string, AttachmentMime>> = { 'image/jpg': 'image/jpeg' }

export interface FileFacts {
  readonly type: string
  readonly name: string
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase()
}

export function acceptedType({ type, name }: FileFacts): AttachmentMime | null {
  const parsed = AttachmentMime.safeParse(MIME_ALIASES[type] ?? type)
  if (parsed.success) return parsed.data
  if (type !== '') return null
  const byExtension = MIMES.find((mime) => ATTACHMENT_TYPES[mime].kind === 'document' && ATTACHMENT_TYPES[mime].extension === extensionOf(name))
  return byExtension ?? null
}

export const typeOf = (mime: AttachmentMime): AttachmentType => ATTACHMENT_TYPES[mime]

function listed(kind: AttachmentType['kind'] | null): string {
  const labels = MIMES.filter((mime) => kind === null || ATTACHMENT_TYPES[mime].kind === kind).map((mime) => ATTACHMENT_TYPES[mime].label)
  return labels.length < 2 ? (labels[0] ?? '') : `${labels.slice(0, -1).join(', ')} or ${labels.at(-1) ?? ''}`
}

export const IMAGE_LABELS = listed('image')

export const notAcceptedMessage = (name: string): string => `${name === '' ? 'That file' : name} is not a ${listed(null)} file`
