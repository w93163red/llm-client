import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ApiError, ApiErrorCode } from '@mishu/protocol'
import type { z } from 'zod'

export class HttpError extends Error {
  readonly code: ApiErrorCode
  readonly dependents: readonly string[] | undefined

  constructor(code: ApiErrorCode, message: string, dependents?: readonly string[]) {
    super(message)
    this.name = 'HttpError'
    this.code = code
    this.dependents = dependents
  }
}

const STATUS: Record<ApiErrorCode, number> = {
  'bad-request': 400,
  forbidden: 403,
  'not-found': 404,
  conflict: 409,
  'agent-unavailable': 502,
  'hung-attempt': 409,
  internal: 500,
}

const MAX_BODY_BYTES = 1024 * 1024

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) })
  res.end(text)
}

export function sendError(res: ServerResponse, error: HttpError): void {
  const body: ApiError = { error: { code: error.code, message: error.message, ...(error.dependents === undefined ? {} : { dependents: [...error.dependents] }) } }
  sendJson(res, STATUS[error.code], body)
}

export async function readBytes(req: IncomingMessage, limit: number): Promise<Buffer> {
  const declared = Number(req.headers['content-length'] ?? 0)
  if (declared > limit) throw new HttpError('bad-request', `request body is larger than ${String(limit)} bytes`)
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buffer.length
    if (size > limit) throw new HttpError('bad-request', `request body is larger than ${String(limit)} bytes`)
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

export async function readJson<S extends z.ZodType>(req: IncomingMessage, schema: S, options: { readonly allowEmpty?: boolean } = {}): Promise<z.infer<S>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buffer.length
    if (size > MAX_BODY_BYTES) throw new HttpError('bad-request', 'request body is larger than 1 MiB')
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  let json: unknown
  try {
    json = text === '' && options.allowEmpty === true ? {} : JSON.parse(text)
  } catch {
    throw new HttpError('bad-request', 'request body is not valid JSON')
  }
  const parsed = schema.safeParse(json)
  if (!parsed.success) {
    const [issue] = parsed.error.issues
    const where = issue && issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''
    throw new HttpError('bad-request', `${where}${issue?.message ?? 'invalid body'}`)
  }
  return parsed.data
}
