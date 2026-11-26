import { ATTACHMENT_TYPES } from '@mishu/protocol'
import { describe, expect, it } from 'vitest'
import { formatBytes } from '../src/lib/format.ts'
import { ACCEPT, acceptedType, notAcceptedMessage } from '../src/attachments/types.ts'

const facts = (type: string, name = 'x') => ({ type, name })

describe('the accepted attachment types', () => {
  it('lists every type of the protocol table and nothing else for the file picker', () => {
    expect(ACCEPT.split(',').sort()).toEqual(Object.keys(ATTACHMENT_TYPES).sort())
  })

  it('takes png, jpeg, gif, webp and pdf, reads image/jpg as jpeg, and refuses the rest', () => {
    const types = ['image/png', 'image/jpg', 'image/gif', 'image/webp', 'application/pdf', 'image/svg+xml', 'image/heic', 'text/plain']
    expect(types.map((type) => acceptedType(facts(type)))).toEqual(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', null, null, null])
  })

  it('decides by the .pdf extension when the browser gives the file no type, and only then', () => {
    expect(acceptedType(facts('', 'Paper.PDF'))).toBe('application/pdf')
    expect(acceptedType(facts('', 'photo.png'))).toBeNull()
    expect(acceptedType(facts('', 'notes'))).toBeNull()
    expect(acceptedType(facts('text/plain', 'paper.pdf'))).toBeNull()
  })

  it('names the accepted types, from the same table, when it refuses a file', () => {
    expect(notAcceptedMessage('notes.txt')).toBe('notes.txt is not a png, jpeg, gif, webp or pdf file')
    expect(notAcceptedMessage('')).toBe('That file is not a png, jpeg, gif, webp or pdf file')
  })
})

describe('formatBytes', () => {
  it('writes bytes, kilobytes and megabytes the way the tray and the cap notice read', () => {
    expect([8, 1500, 25 * 1024 * 1024, 1.5 * 1024 * 1024].map(formatBytes)).toEqual(['8 B', '1 KB', '25 MB', '1.5 MB'])
  })
})
