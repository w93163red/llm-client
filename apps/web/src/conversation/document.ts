import { dirOf, resolveInside, safeDecode } from '../lib/docPath.ts'

export interface DocumentContext {
  readonly file: string
  readonly mediaUrl: (path: string) => string
}

export const MARKDOWN_PATH = /\.(?:md|markdown)$/i

const FOREIGN_REF = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i
const IMAGE_TAG = /<img src="([^"]*)"/g
const ANCHOR_TAG = /<a href="([^"]*)"/g

const unescapeAttribute = (value: string): string => value.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const escapeAttribute = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export interface LocalRef {
  readonly path: string | null
  readonly anchor: string
}

export function localRef(file: string, ref: string): LocalRef {
  const hash = ref.indexOf('#')
  const anchor = hash < 0 ? '' : safeDecode(ref.slice(hash + 1))
  const target = (hash < 0 ? ref : ref.slice(0, hash)).replace(/\?.*$/, '')
  return { path: resolveInside(dirOf(file), safeDecode(target)), anchor }
}

function imageTag(ref: string, { file, mediaUrl }: DocumentContext): string {
  if (ref === '' || FOREIGN_REF.test(ref)) return `<img src="${escapeAttribute(ref)}"`
  const { path } = localRef(file, ref)
  return path === null ? '<img data-unavailable=""' : `<img src="${escapeAttribute(mediaUrl(path))}"`
}

function anchorTag(ref: string, context: DocumentContext): string {
  if (ref.startsWith('#')) return `<a href="${escapeAttribute(ref)}"`
  if (FOREIGN_REF.test(ref)) return `<a href="${escapeAttribute(ref)}" target="_blank" rel="noopener noreferrer"`
  const { path, anchor } = localRef(context.file, ref)
  if (path !== null && MARKDOWN_PATH.test(path)) return `<a href="#" data-md-path="${escapeAttribute(path)}" data-md-anchor="${escapeAttribute(anchor)}"`
  if (path !== null && /\.pdf$/i.test(path)) return `<a href="#" data-pdf="${escapeAttribute(path)}"`
  return '<a href="#" data-dead=""'
}

export function rewriteDocument(html: string, context: DocumentContext): string {
  return html
    .replace(IMAGE_TAG, (_match, ref: string) => imageTag(unescapeAttribute(ref), context))
    .replace(ANCHOR_TAG, (_match, ref: string) => anchorTag(unescapeAttribute(ref), context))
}
