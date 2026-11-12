import { z } from 'zod'
import { AbsolutePath, IsoTime, SessionId } from './session.ts'

export const TerminalId = z.string().min(1).brand<'TerminalId'>()
export type TerminalId = z.infer<typeof TerminalId>

export const TerminalExit = z.object({ code: z.number().int().nullable(), signal: z.string().nullable() })
export type TerminalExit = z.infer<typeof TerminalExit>

export const MAX_TERMINAL_COLS = 1000
export const MAX_TERMINAL_ROWS = 500

const cols = z.number().int().min(2).max(MAX_TERMINAL_COLS)
const rows = z.number().int().min(1).max(MAX_TERMINAL_ROWS)

export const TerminalInfo = z.object({
  id: TerminalId,
  sessionId: SessionId,
  cwd: AbsolutePath,
  shell: z.string().min(1),
  cols,
  rows,
  pid: z.number().int().positive(),
  startedAt: IsoTime,
  cursor: z.number().int().nonnegative(),
  exit: TerminalExit.optional(),
})
export type TerminalInfo = z.infer<typeof TerminalInfo>

export const CreateTerminalRequest = z.object({ cols, rows })
export type CreateTerminalRequest = z.infer<typeof CreateTerminalRequest>

export const TerminalsResponse = z.object({ terminals: z.array(TerminalInfo) })
export type TerminalsResponse = z.infer<typeof TerminalsResponse>

export const TerminalTicketResponse = z.object({ ticket: z.string().min(1) })
export type TerminalTicketResponse = z.infer<typeof TerminalTicketResponse>

export const TerminalServerControl = z.discriminatedUnion('type', [
  z.object({ type: z.literal('synced'), from: z.number().int().nonnegative(), cursor: z.number().int().nonnegative() }),
  z.object({ type: z.literal('exit'), exit: TerminalExit }),
])
export type TerminalServerControl = z.infer<typeof TerminalServerControl>

export const TerminalClientControl = z.object({ type: z.literal('resize'), cols, rows })
export type TerminalClientControl = z.infer<typeof TerminalClientControl>

export const TerminalAttachQuery = z.object({
  ticket: z.string().min(1),
  cursor: z.coerce.number().int().nonnegative().optional(),
})
export type TerminalAttachQuery = z.infer<typeof TerminalAttachQuery>

export const ToolTerminal = z.object({
  id: z.string().min(1),
  data: z.string().optional(),
  exit: TerminalExit.optional(),
})
export type ToolTerminal = z.infer<typeof ToolTerminal>
