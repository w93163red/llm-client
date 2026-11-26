import type { ApiErrorCode } from '@mishu/protocol'

export class ApiRequestError extends Error {
  readonly status: number
  readonly code: ApiErrorCode | null
  readonly dependents: readonly string[]

  constructor(message: string, status: number, code: ApiErrorCode | null, dependents: readonly string[] = []) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = code
    this.dependents = dependents
  }
}
