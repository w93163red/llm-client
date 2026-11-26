import { LatexState, MarkdownDocument, MarkdownListResponse, PdfFile as PdfFileSchema, PdfListResponse, SourcePeek, SynctexHit, WritingSettingsResponse } from '@mishu/protocol'
import type { LatexBuildRequest, PdfFile, WritingSettings, WritingSettingsPatch } from '@mishu/protocol'
import { z } from 'zod'
import type { Transport } from './transport.ts'

export interface SynctexPoint {
  readonly page: number
  readonly x: number
  readonly y: number
  readonly pdf: string
}

export interface WritingApi {
  settings(): Promise<WritingSettings>
  updateSettings(patch: WritingSettingsPatch): Promise<WritingSettings>
  pdfs(sessionId: string): Promise<PdfListResponse>
  pdfInfo(sessionId: string, path: string): Promise<PdfFile>
  pdfUrl(sessionId: string, path: string, version?: number): string
  markdowns(sessionId: string): Promise<MarkdownListResponse>
  markdown(sessionId: string, path: string, known?: string): Promise<MarkdownDocument>
  mediaUrl(sessionId: string, path: string): string
  latex(sessionId: string): Promise<LatexState>
  build(sessionId: string, request?: LatexBuildRequest): Promise<LatexState>
  cancel(sessionId: string): Promise<void>
  source(sessionId: string, path: string, line: number): Promise<SourcePeek>
  synctex(sessionId: string, point: SynctexPoint): Promise<SynctexHit | null>
}

const SynctexResponse = z.object({ hit: SynctexHit.nullable() })

export type { PdfFile }

export function pdfUrlOf(sessionId: string, path: string, version?: number): string {
  const query = new URLSearchParams({ path, ...(version === undefined ? {} : { v: String(version) }) })
  return `/api/sessions/${encodeURIComponent(sessionId)}/pdf?${query.toString()}`
}

export function mediaUrlOf(sessionId: string, path: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/media?${new URLSearchParams({ path }).toString()}`
}

export function createHttpWritingApi(send: Transport): WritingApi {
  const session = (id: string, tail: string) => `/api/sessions/${encodeURIComponent(id)}/${tail}`
  return {
    settings: async () => WritingSettingsResponse.parse(await send('/api/writing/settings', 'GET')).settings,
    updateSettings: async (patch) => WritingSettingsResponse.parse(await send('/api/writing/settings', 'POST', patch)).settings,
    pdfs: async (id) => PdfListResponse.parse(await send(session(id, 'pdfs'), 'GET')),
    pdfInfo: async (id, path) => PdfFileSchema.parse(await send(`${session(id, 'pdfinfo')}?${new URLSearchParams({ path }).toString()}`, 'GET')),
    pdfUrl: pdfUrlOf,
    markdowns: async (id) => MarkdownListResponse.parse(await send(session(id, 'markdowns'), 'GET')),
    markdown: async (id, path, known) => MarkdownDocument.parse(await send(`${session(id, 'markdown')}?${new URLSearchParams({ path, ...(known === undefined ? {} : { known }) }).toString()}`, 'GET')),
    mediaUrl: mediaUrlOf,
    latex: async (id) => LatexState.parse(await send(session(id, 'latex'), 'GET')),
    build: async (id, request = {}) => LatexState.parse(await send(session(id, 'latex/build'), 'POST', request)),
    cancel: async (id) => { await send(session(id, 'latex/cancel'), 'POST', {}) },
    source: async (id, path, line) => SourcePeek.parse(await send(`${session(id, 'source')}?${new URLSearchParams({ path, line: String(line) }).toString()}`, 'GET')),
    synctex: async (id, point) =>
      SynctexResponse.parse(await send(`${session(id, 'synctex')}?${new URLSearchParams({ pdf: point.pdf, page: String(point.page), x: String(point.x), y: String(point.y) }).toString()}`, 'GET')).hit,
  }
}
