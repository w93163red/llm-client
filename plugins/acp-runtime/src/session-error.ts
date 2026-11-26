import type { ApiErrorCode } from '@mishu/protocol'

export class SessionError extends Error {
  readonly code: Exclude<ApiErrorCode, 'internal'>

  constructor(code: SessionError['code'], message: string) {
    super(message)
    this.name = 'SessionError'
    this.code = code
  }
}
