import { existsSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AttachmentStore } from '../src/attachments.ts'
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
