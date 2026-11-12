import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { IMAGE_LIMITS, ImageId } from '@mishu/protocol'
import type { ImageAttachment, ImageMime } from '@mishu/protocol'

const EXTENSION: Record<ImageMime, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
const MIMES = Object.keys(EXTENSION) as ImageMime[]
const FILE_NAME = /^([0-9a-f]{64})\.(png|jpg|gif|webp)$/

export class AttachmentError extends Error {
  readonly code: 'bad-request' | 'not-found'

  constructor(code: AttachmentError['code'], message: string) {
    super(message)
    this.name = 'AttachmentError'
    this.code = code
  }
}

export function isImageMime(value: string): value is ImageMime {
  return MIMES.some((mime) => mime === value)
}

function sniff(bytes: Buffer): ImageMime | undefined {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg'
  if (['GIF87a', 'GIF89a'].includes(bytes.toString('latin1', 0, 6))) return 'image/gif'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return undefined
}

export class AttachmentStore {
  readonly #dir: string

  constructor(dataDir: string) {
    this.#dir = join(dataDir, 'attachments')
    mkdirSync(this.#dir, { recursive: true })
  }

  put(bytes: Buffer, declared: string): ImageAttachment {
    if (!isImageMime(declared)) throw new AttachmentError('bad-request', `${declared} is not an image type Mishu accepts (png, jpeg, gif, webp)`)
    if (bytes.length === 0) throw new AttachmentError('bad-request', 'the image is empty')
    if (bytes.length > IMAGE_LIMITS.uploadCap) throw new AttachmentError('bad-request', `the image is larger than ${String(IMAGE_LIMITS.uploadCap)} bytes`)
    const actual = sniff(bytes)
    if (actual !== declared) throw new AttachmentError('bad-request', `the bytes are ${actual ?? 'not an image'}, not ${declared}`)
    const id = ImageId.parse(createHash('sha256').update(bytes).digest('hex'))
    const path = this.#path(id, declared)
    if (existsSync(path)) {
      const now = new Date()
      utimesSync(path, now, now)
    } else {
      writeFileSync(`${path}.tmp`, bytes)
      renameSync(`${path}.tmp`, path)
    }
    return { id, mimeType: declared, bytes: bytes.length }
  }

  get(id: string): { readonly attachment: ImageAttachment; readonly data: Buffer } | undefined {
    if (!ImageId.safeParse(id).success) return undefined
    for (const mimeType of MIMES) {
      const path = this.#path(id, mimeType)
      if (existsSync(path)) {
        const data = readFileSync(path)
        return { attachment: { id: ImageId.parse(id), mimeType, bytes: data.length }, data }
      }
    }
    return undefined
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

  // A draft's upload is referenced by no session until it is sent, so a file is only swept once it is older than the cutoff.
  sweep(referenced: ReadonlySet<string>, writtenBefore: number): number {
    const stale: string[] = []
    for (const name of readdirSync(this.#dir)) {
      const path = join(this.#dir, name)
      if (statSync(path).mtimeMs >= writtenBefore) continue
      if (name.endsWith('.tmp')) {
        rmSync(path)
        continue
      }
      const id = FILE_NAME.exec(name)?.[1]
      if (id !== undefined && !referenced.has(id)) stale.push(id)
    }
    return this.remove(stale)
  }

  #path(id: string, mime: ImageMime): string {
    return join(this.#dir, `${id}.${EXTENSION[mime]}`)
  }
}
