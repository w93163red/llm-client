import { AuthStatus } from '@mishu/protocol'
import type { Transport } from './transport.ts'

export interface AuthApi {
  status(): Promise<AuthStatus>
  logout(): Promise<void>
}

export function createHttpAuthApi(send: Transport): AuthApi {
  return {
    status: async () => AuthStatus.parse(await send('/api/auth/status', 'GET')),
    logout: async () => { await send('/api/auth/logout', 'POST', {}) },
  }
}
