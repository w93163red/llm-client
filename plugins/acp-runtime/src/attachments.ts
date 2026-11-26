import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ATTACHMENT_TYPES, AttachmentMime, ImageId } from '@mishu/protocol'
import type { StoredAttachment } from '@mishu/protocol'

const MIMES = AttachmentMime.options
const LABELS = MIMES.map((mime) => ATTACHMENT_TYPES[mime].label).join(', ')
const FILE_NAME = new RegExp(`^([0-9a-f]{64})\\.(${MIMES.map((mime) => ATTACHMENT_TYPES[mime].extension).join('|')})$`)

// The name the user gave a file, cut to its base name with control characters removed.
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  return base.replace(/\p{Cc}/gu, '').trim() || 'attachment'
}

export class AttachmentError extends Error {
  readonly code: 'bad-request' | 'not-found'

  constructor(code: AttachmentError['code'], message: string) {
    super(message)
    this.name = 'AttachmentError'
    this.code = code
  }
}

const startsWith = (bytes: Buffer, prefix: readonly number[]): boolean => bytes.subarray(0, prefix.length).equals(Buffer.from(prefix))

const SNIFFERS: Record<AttachmentMime, (bytes: Buffer) => boolean> = {
  'image/png': (bytes) => startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg': (bytes) => startsWith(bytes, [0xff, 0xd8, 0xff]),
  'image/gif': (bytes) => ['GIF87a', 'GIF89a'].includes(bytes.toString('latin1', 0, 6)),
  'image/webp': (bytes) => bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP',
  'application/pdf': (bytes) => bytes.toString('latin1', 0, 5) === '%PDF-',
}

function sniff(bytes: Buffer): AttachmentMime | undefined {
  return MIMES.find((mime) => SNIFFERS[mime](bytes))
}

export class AttachmentStore {
  readonly #dir: string

  constructor(dataDir: string) {
    this.#dir = resolve(dataDir, 'attachments')
    mkdirSync(this.#dir, { recursive: true })
  }

  get directory(): string {
    return this.#dir
  }

  put(bytes: Buffer, declared: string): StoredAttachment {
    const parsed = AttachmentMime.safeParse(declared)
    if (!parsed.success) throw new AttachmentError('bad-request', `${declared} is not a type Mishu accepts (${LABELS})`)
    const mime = parsed.data
    const { uploadCap } = ATTACHMENT_TYPES[mime]
    if (bytes.length === 0) throw new AttachmentError('bad-request', 'the file is empty')
    if (bytes.length > uploadCap) throw new AttachmentError('bad-request', `a ${ATTACHMENT_TYPES[mime].label} is larger than ${String(uploadCap)} bytes`)
    const actual = sniff(bytes)
    if (actual !== mime) throw new AttachmentError('bad-request', `the bytes are ${actual ?? 'not a type Mishu accepts'}, not ${mime}`)
    const id = ImageId.parse(createHash('sha256').update(bytes).digest('hex'))
    const path = this.#path(id, mime)
    if (existsSync(path)) {
      const now = new Date()
      utimesSync(path, now, now)
    } else {
      writeFileSync(`${path}.tmp`, bytes)
      renameSync(`${path}.tmp`, path)
    }
    return { id, mimeType: mime, bytes: bytes.length }
  }

  get(id: string): { readonly attachment: StoredAttachment; readonly data: Buffer } | undefined {
    const found = this.#find(id)
    if (found === undefined) return undefined
    const data = readFileSync(found.path)
    return { attachment: { id: ImageId.parse(id), mimeType: found.mimeType, bytes: data.length }, data }
  }

  pathOf(id: string): string | undefined {
    return this.#find(id)?.path
  }

  remove(ids: Iterable<string>): number {
    let removed = 0
    for (const id of ids) {
      for (const mimeType of MIMES) {
        const path = this.#path(id, mimeType)
        if (existsSync(path)) {
          rmSync(path)
          removed += 1
        }
      }
    }
    return removed
  }

  sweepOlderThan(referenced: ReadonlySet<string>, cutoffMs: number): number {
    const stale: string[] = []
    for (const name of readdirSync(this.#dir)) {
      const path = join(this.#dir, name)
      if (statSync(path).mtimeMs >= cutoffMs) continue
      if (name.endsWith('.tmp')) {
        rmSync(path)
        continue
      }
      const id = FILE_NAME.exec(name)?.[1]
      if (id !== undefined && !referenced.has(id)) stale.push(id)
    }
    return this.remove(stale)
  }

  #find(id: string): { readonly mimeType: AttachmentMime; readonly path: string } | undefined {
    if (!ImageId.safeParse(id).success) return undefined
    for (const mimeType of MIMES) {
      const path = this.#path(id, mimeType)
      if (existsSync(path)) return { mimeType, path }
    }
    return undefined
  }

  #path(id: string, mime: AttachmentMime): string {
    return join(this.#dir, `${id}.${ATTACHMENT_TYPES[mime].extension}`)
  }
}
