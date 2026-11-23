import type { PaperTarget } from '@mishu/protocol'

const ARXIV_ID = /^(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/
const ARXIV_URL = /^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/(.+?)(?:\.pdf)?\/?$/i

export type TargetParse = { readonly kind: 'ok'; readonly target: PaperTarget } | { readonly kind: 'empty' } | { readonly kind: 'bad'; readonly message: string }

export function parseTarget(text: string): TargetParse {
  const value = text.trim()
  if (value === '') return { kind: 'empty' }
  const bare = value.replace(/^arxiv:\s*/i, '')
  if (ARXIV_ID.test(bare)) return { kind: 'ok', target: { kind: 'arxiv', id: bare } }
  const fromUrl = ARXIV_URL.exec(value)?.[1]
  if (fromUrl !== undefined && ARXIV_ID.test(fromUrl)) return { kind: 'ok', target: { kind: 'arxiv', id: fromUrl } }
  if (/^https?:\/\/\S+$/i.test(value)) return { kind: 'ok', target: { kind: 'url', url: value } }
  return { kind: 'bad', message: 'Enter an arXiv id such as 2609.19644, or an http or https address of the PDF.' }
}
