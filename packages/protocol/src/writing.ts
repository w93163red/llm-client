import { z } from 'zod'

export const LatexEngine = z.enum(['pdflatex', 'xelatex', 'lualatex'])
export type LatexEngine = z.infer<typeof LatexEngine>

export const BUILD_DIR_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,39}$/

export const WritingSettings = z.object({
  engine: LatexEngine,
  autoBuild: z.boolean(),
  buildDir: z.string().regex(BUILD_DIR_NAME, 'a single folder name of letters, digits, dot, dash or underscore'),
  synctex: z.boolean(),
  math: z.boolean(),
})
export type WritingSettings = z.infer<typeof WritingSettings>

export const WritingSettingsPatch = WritingSettings.partial().strict()
export type WritingSettingsPatch = z.infer<typeof WritingSettingsPatch>

export const WritingSettingsResponse = z.object({ settings: WritingSettings })
export type WritingSettingsResponse = z.infer<typeof WritingSettingsResponse>

export const PdfFile = z.object({ path: z.string().min(1), size: z.number().int().nonnegative(), mtimeMs: z.number().nonnegative() })
export type PdfFile = z.infer<typeof PdfFile>

export const PdfListResponse = z.object({ files: z.array(PdfFile), truncated: z.boolean() })
export type PdfListResponse = z.infer<typeof PdfListResponse>

export const MarkdownFile = z.object({ path: z.string().min(1), size: z.number().int().nonnegative(), mtimeMs: z.number().nonnegative() })
export type MarkdownFile = z.infer<typeof MarkdownFile>

export const MarkdownListResponse = z.object({ files: z.array(MarkdownFile), truncated: z.boolean() })
export type MarkdownListResponse = z.infer<typeof MarkdownListResponse>

export const MarkdownDocument = MarkdownFile.extend({ text: z.string().nullable() })
export type MarkdownDocument = z.infer<typeof MarkdownDocument>

export const LatexIssueLevel = z.enum(['error', 'warning', 'box'])
export type LatexIssueLevel = z.infer<typeof LatexIssueLevel>

export const LatexIssue = z.object({
  level: LatexIssueLevel,
  message: z.string(),
  file: z.string().nullable(),
  line: z.number().int().positive().nullable(),
  detail: z.string().optional(),
})
export type LatexIssue = z.infer<typeof LatexIssue>

export const LatexRoot = z.object({
  path: z.string().min(1),
  engine: LatexEngine.nullable(),
})
export type LatexRoot = z.infer<typeof LatexRoot>

export const LatexProject = z.object({ roots: z.array(LatexRoot), latexmkrc: z.boolean() })
export type LatexProject = z.infer<typeof LatexProject>

export const EngineSource = z.enum(['magic-comment', 'session', 'default'])
export type EngineSource = z.infer<typeof EngineSource>

export const BuildState = z.enum(['idle', 'building', 'ok', 'failed', 'cancelled'])
export type BuildState = z.infer<typeof BuildState>

export const LatexBuild = z.object({
  state: BuildState,
  startedAt: z.number().nonnegative().nullable(),
  finishedAt: z.number().nonnegative().nullable(),
  root: z.string().nullable(),
  engine: LatexEngine,
  engineSource: EngineSource,
  pdf: PdfFile.nullable(),
  synctex: z.boolean(),
  issues: z.array(LatexIssue),
  output: z.string(),
  run: z.number().int().nonnegative(),
})
export type LatexBuild = z.infer<typeof LatexBuild>

export const TexTools = z.discriminatedUnion('available', [
  z.object({ available: z.literal(true), synctex: z.boolean() }),
  z.object({ available: z.literal(false), hint: z.string() }),
])
export type TexTools = z.infer<typeof TexTools>

export const LatexState = z.object({
  tools: TexTools,
  project: LatexProject.nullable(),
  root: z.string().nullable(),
  build: LatexBuild,
  settings: WritingSettings,
})
export type LatexState = z.infer<typeof LatexState>

export const LatexBuildRequest = z.object({ root: z.string().min(1).optional(), engine: LatexEngine.optional() })
export type LatexBuildRequest = z.infer<typeof LatexBuildRequest>

export const SourcePeek = z.object({
  path: z.string().min(1),
  line: z.number().int().positive(),
  first: z.number().int().positive(),
  lines: z.array(z.string()),
})
export type SourcePeek = z.infer<typeof SourcePeek>

export const SynctexQuery = z.object({
  page: z.coerce.number().int().positive(),
  x: z.coerce.number().nonnegative(),
  y: z.coerce.number().nonnegative(),
  pdf: z.string().min(1),
})
export type SynctexQuery = z.infer<typeof SynctexQuery>

export const SynctexHit = z.object({ path: z.string().min(1), line: z.number().int().positive(), column: z.number().int().nonnegative().nullable() })
export type SynctexHit = z.infer<typeof SynctexHit>
