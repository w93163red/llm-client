import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ImageAttachment } from '@mishu/protocol'
import { attachmentUrl } from '../src/api/attachment-url.ts'
import { createHttpApi } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { ImageStrip } from '../src/components/ImageStrip.tsx'

const id = 'ab'.repeat(32)

describe('attachmentUrl', () => {
  it('is the one place that builds the route of a stored image, escaping the id', () => {
    expect(attachmentUrl(id)).toBe(`/api/attachments/${id}`)
    expect(attachmentUrl('a/b c')).toBe('/api/attachments/a%2Fb%20c')
  })

  it('is what the HTTP client, the mock and the transcript strip answer with', () => {
    expect(createHttpApi().attachmentUrl(id)).toBe(attachmentUrl(id))
    expect(createMockApi().attachmentUrl(id)).toBe(attachmentUrl(id))
    render(<ImageStrip images={[ImageAttachment.parse({ id, mimeType: 'image/png', bytes: 3 })]} />)
    expect(screen.getByTestId('user-images').querySelector('img')?.getAttribute('src')).toBe(attachmentUrl(id))
  })
})
