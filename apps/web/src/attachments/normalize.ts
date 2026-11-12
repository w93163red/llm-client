import { IMAGE_LIMITS, ImageMime } from '@mishu/protocol'

export const ACCEPT = ImageMime.options.join(',')

export interface Pixels {
  readonly width: number
  readonly height: number
  encode(scale: number, type: ImageMime): Promise<Blob>
  close(): void
}

export interface Codec {
  decode(file: Blob): Promise<Pixels>
}

export function fitScale(width: number, height: number, maxEdge: number): number {
  return Math.min(1, maxEdge / Math.max(width, height))
}

export function acceptedType(type: string): ImageMime | null {
  const parsed = ImageMime.safeParse(type === 'image/jpg' ? 'image/jpeg' : type)
  return parsed.success ? parsed.data : null
}

const SHRINK = 0.75
const ATTEMPTS = 8
const PNG_TRIES_BEFORE_JPEG = 2

export async function normalizeImage(file: Blob, codec: Codec = browserCodec): Promise<Blob> {
  const type = acceptedType(file.type)
  if (type === null) throw new Error(`${file.type === '' ? 'This file' : file.type} is not a png, jpeg, gif or webp image`)
  if (type === 'image/gif' && file.size <= IMAGE_LIMITS.maxBytes) return file
  const pixels = await codec.decode(file)
  try {
    let scale = fitScale(pixels.width, pixels.height, IMAGE_LIMITS.maxEdge)
    let target: ImageMime = type === 'image/gif' ? 'image/png' : type
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt === PNG_TRIES_BEFORE_JPEG && target === 'image/png') target = 'image/jpeg'
      const blob = await pixels.encode(scale, target)
      if (blob.size <= IMAGE_LIMITS.maxBytes) return blob
      scale *= SHRINK
    }
    throw new Error('This image is too large to send, even after shrinking it')
  } finally {
    pixels.close()
  }
}

export const browserCodec: Codec = {
  async decode(file) {
    const bitmap = await createImageBitmap(file)
    return {
      width: bitmap.width,
      height: bitmap.height,
      async encode(scale, type) {
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        const context = canvas.getContext('2d')
        if (context === null) throw new Error('The browser cannot draw this image')
        if (type === 'image/jpeg') {
          context.fillStyle = '#fff'
          context.fillRect(0, 0, canvas.width, canvas.height)
        }
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, type, 0.92) })
        if (blob === null) throw new Error('The browser could not encode this image')
        return blob
      },
      close: () => { bitmap.close() },
    }
  },
}
