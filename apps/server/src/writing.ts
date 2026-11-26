import { createReadStream } from 'node:fs'
import { basename } from 'node:path'
import { LatexBuildRequest, SynctexQuery, WritingSettingsPatch } from '@mishu/protocol'
import type { LatexState, MarkdownDocument, MarkdownListResponse, OkResponse, PdfFile, PdfListResponse, SourcePeek, WritingSettingsResponse } from '@mishu/protocol'
import { WritingError } from '@mishu/writing'
import type { WritingService } from '@mishu/writing'
import { z } from 'zod'
import { HttpError, readJson, sendJson } from './http.ts'
import type { Router } from './router.ts'

const OK: OkResponse = { ok: true }
const PathQuery = z.object({ path: z.string().min(1).max(4096) })
const MarkdownQuery = PathQuery.extend({ known: z.string().max(64).optional() })
const SourceQuery = PathQuery.extend({ line: z.coerce.number().int().positive().max(10_000_000) })

function toHttpError(error: unknown): unknown {
  return error instanceof WritingError ? new HttpError(error.code, error.message) : error
}

function query<S extends z.ZodType>(schema: S, url: URL): z.infer<S> {
  const parsed = schema.safeParse(Object.fromEntries(url.searchParams))
  if (!parsed.success) {
    const [issue] = parsed.error.issues
    throw new HttpError('bad-request', `${issue?.path.join('.') ?? 'query'}: ${issue?.message ?? 'invalid'}`)
  }
  return parsed.data
}

export function registerWritingRoutes(router: Router, writing: () => WritingService): void {
  const guarded = <T>(run: () => Promise<T>): Promise<T> => run().catch((error: unknown) => { throw toHttpError(error) })

  router.add('GET', '/api/writing/settings', (_ctx, res) => {
    const body: WritingSettingsResponse = { settings: writing().settings() }
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/writing/settings', async ({ req }, res) => {
    const patch = await readJson(req, WritingSettingsPatch)
    const body: WritingSettingsResponse = { settings: await guarded(() => writing().updateSettings(patch)) }
    sendJson(res, 200, body)
  })
  router.add('GET', '/api/sessions/:id/pdfs', async ({ params }, res) => {
    const body: PdfListResponse = await guarded(() => writing().pdfs(params['id'] ?? ''))
    sendJson(res, 200, body)
  })
  router.add('GET', '/api/sessions/:id/pdfinfo', async ({ url, params }, res) => {
    const { path } = query(PathQuery, url)
    const body: PdfFile = await guarded(() => writing().pdfInfo(params['id'] ?? '', path))
    sendJson(res, 200, body)
  })
  router.add('GET', '/api/sessions/:id/pdf', async ({ url, params }, res) => {
    const { path } = query(PathQuery, url)
    const file = await guarded(() => writing().pdfFile(params['id'] ?? '', path))
    res.writeHead(200, {
      'content-type': 'application/pdf',
      'content-length': file.size,
      'content-disposition': `inline; filename="${basename(file.real).replace(/[^\x20-\x7e]|["\\]/g, '_')}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    createReadStream(file.real).on('error', () => { res.destroy() }).pipe(res)
  })
  router.add('GET', '/api/sessions/:id/markdowns', async ({ params }, res) => {
    const body: MarkdownListResponse = await guarded(() => writing().markdowns(params['id'] ?? ''))
    sendJson(res, 200, body)
  })
  router.add('GET', '/api/sessions/:id/markdown', async ({ url, params }, res) => {
    const { path, known } = query(MarkdownQuery, url)
    const body: MarkdownDocument = await guarded(() => writing().markdown(params['id'] ?? '', path, known))
    sendJson(res, 200, body)
  })
  router.add('GET', '/api/sessions/:id/media', async ({ url, params }, res) => {
    const { path } = query(PathQuery, url)
    const file = await guarded(() => writing().media(params['id'] ?? '', path))
    res.writeHead(200, {
      'content-type': file.contentType,
      'content-length': file.size,
      'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    })
    createReadStream(file.real).on('error', () => { res.destroy() }).pipe(res)
  })
  router.add('GET', '/api/sessions/:id/source', async ({ url, params }, res) => {
    const { path, line } = query(SourceQuery, url)
    const body: SourcePeek = await guarded(() => writing().source(params['id'] ?? '', path, line))
    sendJson(res, 200, body)
  })
  router.add('GET', '/api/sessions/:id/latex', async ({ params }, res) => {
    const body: LatexState = await guarded(() => writing().state(params['id'] ?? ''))
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/sessions/:id/latex/build', async ({ req, params }, res) => {
    const request = await readJson(req, LatexBuildRequest, { allowEmpty: true })
    const body: LatexState = await guarded(() => writing().build(params['id'] ?? '', request))
    sendJson(res, 202, body)
  })
  router.add('POST', '/api/sessions/:id/latex/cancel', (ctx, res) => {
    writing().cancel(ctx.params['id'] ?? '')
    sendJson(res, 200, OK)
  })
  router.add('GET', '/api/sessions/:id/synctex', async ({ url, params }, res) => {
    const hit = await guarded(() => writing().synctex(params['id'] ?? '', query(SynctexQuery, url)))
    sendJson(res, 200, { hit })
  })
}
