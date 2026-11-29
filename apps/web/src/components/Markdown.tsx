import { memo, useMemo, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { ImageId } from '@mishu/protocol'
import { ATTACHMENTS_PATH } from '../api/attachment-url.ts'
import { renderMarkdown, splitBlocks } from '../conversation/markdown.ts'
import { cx } from '../lib/cx.ts'
import { linkOf, mathOf } from '../menu/targets.ts'
import { useMathRender } from '../math/useMath.ts'
import type { RetryPoint } from '../sessions/branches.ts'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import type { MathRender } from '../math/render.ts'
import { useWritingUi } from '../state/writing.tsx'
import { ImageViewer } from './ImageStrip.tsx'
import styles from './Markdown.module.css'

export const PDF_PATH_ATTRIBUTE = 'data-pdf'
export const MARKDOWN_PATH_ATTRIBUTE = 'data-md'
const LOCAL_PDF_LINK = /^(?![a-z][a-z0-9+.-]*:|\/\/)[^?#]*\.pdf$/i
const LOCAL_MARKDOWN_LINK = /^(?![a-z][a-z0-9+.-]*:|\/\/)[^?#]*\.(?:md|markdown)$/i

function isAttachmentLink(href: string): boolean {
  try {
    const { origin, pathname } = new URL(href, document.baseURI)
    const prefix = `${ATTACHMENTS_PATH}/`
    return origin === window.location.origin && pathname.startsWith(prefix) && ImageId.safeParse(pathname.slice(prefix.length)).success
  } catch {
    return false
  }
}

function enhanceMedia(html: string): string {
  if (!html.includes('<img ') && !html.includes('<a ')) return html
  const template = document.createElement('template')
  template.innerHTML = html
  for (const link of template.content.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (!isAttachmentLink(link.getAttribute('href') ?? '')) continue
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  }
  for (const image of template.content.querySelectorAll('img')) {
    if (image.closest('a') !== null || !image.getAttribute('src')) continue
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset['imagePreview'] = ''
    button.setAttribute('aria-label', `Open ${image.alt.trim() || 'image'}`)
    button.setAttribute('aria-haspopup', 'dialog')
    image.replaceWith(button)
    button.append(image)
  }
  return template.innerHTML
}

const IMAGE_BUTTON = 'button[data-image-preview]'

interface Preview {
  url: string
  label: string
  restoreFocus: () => void
}

const Block = memo(function Block({ source, streaming, math }: { source: string; streaming: boolean; math: MathRender | null }) {
  const html = useMemo(() => enhanceMedia(renderMarkdown(source, streaming, math)), [source, streaming, math])
  return <div className={styles['block']} dangerouslySetInnerHTML={{ __html: html }} />
})

export function Markdown({ text, streaming, anchor, retry }: { text: string; streaming: boolean; anchor?: string; retry?: RetryPoint | null }) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const math = useMathRender(text)
  const { openPdf, openMarkdown } = useWritingUi()
  const { onMessage } = useSurfaceMenus()
  const blocks = useMemo(() => splitBlocks(text), [text])
  const open = (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return
    if (event.type === 'click') {
      const trigger = event.target.closest<HTMLButtonElement>(IMAGE_BUTTON)
      const image = trigger?.querySelector('img') ?? null
      if (trigger !== null && image !== null) {
        const message = event.currentTarget
        const { src: url, alt } = image
        const restoreFocus = () => {
          const current = trigger.isConnected ? trigger : [...message.querySelectorAll<HTMLButtonElement>(IMAGE_BUTTON)].find((button) => {
            const candidate = button.querySelector('img')
            return candidate?.src === url && candidate.alt === alt
          })
          current?.focus({ preventScroll: true })
        }
        setPreview({ url, label: alt.trim() || 'Image', restoreFocus })
        return
      }
    }
    const code = event.target.closest(`[${PDF_PATH_ATTRIBUTE}]`)?.getAttribute(PDF_PATH_ATTRIBUTE)
    const href = event.target.closest('a')?.getAttribute('href')
    const path = code ?? (href !== null && href !== undefined && LOCAL_PDF_LINK.test(href) ? decodeURI(href) : null)
    const markdownCode = event.target.closest(`[${MARKDOWN_PATH_ATTRIBUTE}]`)?.getAttribute(MARKDOWN_PATH_ATTRIBUTE)
    const markdown = markdownCode ?? (href !== null && href !== undefined && LOCAL_MARKDOWN_LINK.test(href) ? decodeURI(href) : null)
    if (path === null && markdown === null) return
    event.preventDefault()
    if (path !== null) openPdf(path)
    else if (markdown !== null) openMarkdown(markdown)
  }
  return (
    <div
      className={cx(styles['md'], styles['chat'], 'math-scope')}
      data-testid="assistant-text"
      data-anchor={anchor}
      onClick={open}
      onKeyDown={(event) => { if (event.key === 'Enter') open(event) }}
      onContextMenu={(event) => { onMessage(event, { kind: 'assistant', text, math: mathOf(event.target), link: linkOf(event.target), ...(retry === undefined ? {} : { retry }) }) }}
    >
      {blocks.map((source, index) => (
        <Block key={index} source={source} streaming={streaming && index === blocks.length - 1} math={math} />
      ))}
      {preview !== null && <ImageViewer url={preview.url} label={preview.label} restoreFocus={preview.restoreFocus} onClose={() => { setPreview(null) }} />}
    </div>
  )
}
