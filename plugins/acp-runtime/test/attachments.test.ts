import { existsSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AttachmentStore, safeFileName } from '../src/attachments.ts'
import { removeDir, tempDir, distinctPdf, distinctPng } from './helpers.ts'

let dir = ''
let store: AttachmentStore
beforeEach(async () => {
  dir = await tempDir('mishu-attachments-')
  store = new AttachmentStore(dir)
})
afterEach(async () => {
  await removeDir(dir)
})

const files = () => readdirSync(join(dir, 'attachments')).sort()

describe('AttachmentStore.put', () => {
  it('names the file by the sha256 of its bytes and returns a reference with no data', () => {
    const png = distinctPng(1)
    const id = createHash('sha256').update(png).digest('hex')
    expect(store.put(png, 'image/png')).toEqual({ id, mimeType: 'image/png', bytes: png.length })
    expect(files()).toEqual([`${id}.png`])
  })

  it('stores the same bytes once', () => {
    store.put(distinctPng(2), 'image/png')
    store.put(distinctPng(2), 'image/png')
    expect(files()).toHaveLength(1)
  })

  it('refuses a type outside the table and lists the accepted ones', () => {
    expect(() => store.put(distinctPng(), 'image/svg+xml')).toThrow('image/svg+xml is not a type Mishu accepts (png, jpeg, gif, webp, pdf)')
  })

  it('refuses bytes that are not the declared type', () => {
    expect(() => store.put(Buffer.from('<script>alert(1)</script>'), 'image/png')).toThrow('the bytes are not a type Mishu accepts, not image/png')
    expect(() => store.put(distinctPng(), 'image/jpeg')).toThrow('the bytes are image/png, not image/jpeg')
  })

  it('refuses an empty body and one over the cap of its own type', () => {
    expect(() => store.put(Buffer.alloc(0), 'image/png')).toThrow('the file is empty')
    expect(() => store.put(Buffer.concat([distinctPng(), Buffer.alloc(4 * 1024 * 1024)]), 'image/png')).toThrow('a png is larger than 4194304 bytes')
  })
})

describe('AttachmentStore limits', () => {
  it('takes a file of exactly the cap of its type and refuses one a byte over', () => {
    const png = distinctPng(30)
    const pngCap = 4 * 1024 * 1024
    expect(store.put(Buffer.concat([png, Buffer.alloc(pngCap - png.length)]), 'image/png').bytes).toBe(pngCap)
    expect(() => store.put(Buffer.concat([png, Buffer.alloc(pngCap - png.length + 1)]), 'image/png')).toThrow('a png is larger than 4194304 bytes')
    const pdf = distinctPdf(30)
    const pdfCap = 25 * 1024 * 1024
    expect(store.put(Buffer.concat([pdf, Buffer.alloc(pdfCap - pdf.length)]), 'application/pdf').bytes).toBe(pdfCap)
    expect(() => store.put(Buffer.concat([pdf, Buffer.alloc(pdfCap - pdf.length + 1)]), 'application/pdf')).toThrow('a pdf is larger than 26214400 bytes')
  })

  it.each([
    ['image/jpeg', 'jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])],
    ['image/gif', 'gif', Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1')],
    ['image/webp', 'webp', Buffer.from('RIFF\x04\x00\x00\x00WEBPVP8 ', 'latin1')],
  ])('takes a %s file of exactly 4 MiB and refuses a byte over', (mime, label, head) => {
    const cap = 4 * 1024 * 1024
    expect(store.put(Buffer.concat([head, Buffer.alloc(cap - head.length)]), mime).bytes).toBe(cap)
    expect(() => store.put(Buffer.concat([head, Buffer.alloc(cap - head.length + 1)]), mime)).toThrow(`a ${label} is larger than 4194304 bytes`)
  })

  it('refuses bytes that begin with the first two bytes of a jpeg but not the three of its marker', () => {
    expect(() => store.put(Buffer.from([0xff, 0xd8, 0x00, 0x00]), 'image/jpeg')).toThrow('the bytes are not a type Mishu accepts, not image/jpeg')
  })

  it('refuses bytes that begin with %PDF but not with the %PDF- marker', () => {
    expect(() => store.put(Buffer.from('%PDF1.4 no dash'), 'application/pdf')).toThrow('the bytes are not a type Mishu accepts, not application/pdf')
  })

  it.each([
    ['image/jpeg', 'jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])],
    ['image/gif', 'gif', Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1')],
    ['image/webp', 'webp', Buffer.from('RIFF\x04\x00\x00\x00WEBPVP8 ', 'latin1')],
  ])('names a %s file with the extension %s', (mime, extension, bytes) => {
    const { id } = store.put(bytes, mime)
    expect(files()).toEqual([`${id}.${extension}`])
    expect(store.pathOf(id)).toBe(join(dir, 'attachments', `${id}.${extension}`))
  })

  it('does not follow an id that climbs out of the attachment folder to a file beside it', () => {
    writeFileSync(join(dir, 'secret.png'), distinctPng(31))
    expect(store.get('../secret')).toBeUndefined()
    expect(store.pathOf('../secret')).toBeUndefined()
  })
})

describe('safeFileName', () => {
  it('keeps the base name of a path written with slashes or backslashes', () => {
    expect(safeFileName('../../etc/paper.pdf')).toBe('paper.pdf')
    expect(safeFileName('C:\\Users\\me\\paper.pdf')).toBe('paper.pdf')
  })

  it('removes control characters and surrounding spaces', () => {
    expect(safeFileName('  re\u0007po\nrt.pdf ')).toBe('report.pdf')
  })

  it('falls back to attachment when nothing is left of the name', () => {
    expect(safeFileName('\u0007\u0000')).toBe('attachment')
    expect(safeFileName('folder/')).toBe('attachment')
    expect(safeFileName('   ')).toBe('attachment')
  })
})

describe('AttachmentStore with a PDF', () => {
  it('stores a PDF by its sha256 once, returns its type and serves the bytes and an absolute path', () => {
    const pdf = distinctPdf(1)
    const id = createHash('sha256').update(pdf).digest('hex')
    expect(store.put(pdf, 'application/pdf')).toEqual({ id, mimeType: 'application/pdf', bytes: pdf.length })
    store.put(pdf, 'application/pdf')
    expect(files()).toEqual([`${id}.pdf`])
    expect(store.get(id)).toEqual({ attachment: { id, mimeType: 'application/pdf', bytes: pdf.length }, data: pdf })
    expect(store.pathOf(id)).toBe(join(dir, 'attachments', `${id}.pdf`))
    expect(isAbsolute(store.pathOf(id) ?? '')).toBe(true)
  })

  it('has no path for an id that is not stored or not a digest', () => {
    expect(store.pathOf('0'.repeat(64))).toBeUndefined()
    expect(store.pathOf('../../etc/passwd')).toBeUndefined()
  })

  it('refuses a png declared as a PDF, text declared as a PDF and an empty PDF', () => {
    expect(() => store.put(distinctPng(), 'application/pdf')).toThrow('the bytes are image/png, not application/pdf')
    expect(() => store.put(Buffer.from('hello, not a pdf'), 'application/pdf')).toThrow('the bytes are not a type Mishu accepts, not application/pdf')
    expect(() => store.put(Buffer.alloc(0), 'application/pdf')).toThrow('the file is empty')
  })

  it('refuses a PDF declared as a png', () => {
    expect(() => store.put(distinctPdf(2), 'image/png')).toThrow('the bytes are application/pdf, not image/png')
  })

  it('takes a PDF above the image cap and refuses one above 25 MiB', () => {
    const big = Buffer.concat([distinctPdf(3), Buffer.alloc(5 * 1024 * 1024)])
    expect(store.put(big, 'application/pdf').bytes).toBe(big.length)
    expect(() => store.put(Buffer.concat([distinctPdf(4), Buffer.alloc(25 * 1024 * 1024)]), 'application/pdf')).toThrow('a pdf is larger than 26214400 bytes')
  })
})

describe('AttachmentStore.get', () => {
  it('returns the bytes and the type that were stored', () => {
    const png = distinctPng(3)
    const { id } = store.put(png, 'image/png')
    expect(store.get(id)).toEqual({ attachment: { id, mimeType: 'image/png', bytes: png.length }, data: png })
  })

  it('finds nothing for an unknown id or one that is not a digest', () => {
    expect(store.get('0'.repeat(64))).toBeUndefined()
    expect(store.get('../../etc/passwd')).toBeUndefined()
  })
})

describe('AttachmentStore.sweepOlderThan', () => {
  const age = (id: string, hoursAgo: number, extension = 'png') => {
    const then = new Date(Date.now() - hoursAgo * 3_600_000)
    utimesSync(join(dir, 'attachments', `${id}.${extension}`), then, then)
  }

  it('removes an unreferenced file written before the cutoff, keeps referenced and fresh ones, and is idempotent', () => {
    const kept = store.put(distinctPng(10), 'image/png').id
    const orphan = store.put(distinctPng(11), 'image/png').id
    const fresh = store.put(distinctPng(12), 'image/png').id
    age(kept, 5)
    age(orphan, 5)
    const cutoff = Date.now() - 3_600_000
    expect(store.sweepOlderThan(new Set([kept]), cutoff)).toBe(1)
    expect(files()).toEqual([`${kept}.png`, `${fresh}.png`].sort())
    expect(store.sweepOlderThan(new Set([kept]), cutoff)).toBe(0)
    expect(existsSync(join(dir, 'attachments', `${orphan}.png`))).toBe(false)
  })

  it('sweeps an unreferenced PDF and keeps a referenced one', () => {
    const kept = store.put(distinctPdf(10), 'application/pdf').id
    const orphan = store.put(distinctPdf(11), 'application/pdf').id
    age(kept, 5, 'pdf')
    age(orphan, 5, 'pdf')
    expect(store.sweepOlderThan(new Set([kept]), Date.now() - 3_600_000)).toBe(1)
    expect(files()).toEqual([`${kept}.pdf`])
  })

  it('counts putting the same bytes again as a new use, so a file just put again is not swept', () => {
    const { id } = store.put(distinctPng(13), 'image/png')
    age(id, 5)
    store.put(distinctPng(13), 'image/png')
    expect(store.sweepOlderThan(new Set(), Date.now() - 3_600_000)).toBe(0)
    expect(files()).toEqual([`${id}.png`])
  })

  it('removes a leftover temporary file from an interrupted write once it is old', () => {
    const tmp = join(dir, 'attachments', `${'a'.repeat(64)}.png.tmp`)
    writeFileSync(tmp, 'half')
    expect(store.sweepOlderThan(new Set(), Date.now() - 3_600_000)).toBe(0)
    expect(existsSync(tmp)).toBe(true)
    const then = new Date(Date.now() - 5 * 3_600_000)
    utimesSync(tmp, then, then)
    store.sweepOlderThan(new Set(), Date.now() - 3_600_000)
    expect(existsSync(tmp)).toBe(false)
  })
})
