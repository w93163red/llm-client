import type { TerminalApi } from './terminal.ts'

const UNAVAILABLE = 'Terminals need the Mishu server. The mock API has no shell to run.'

export function createMockTerminals(): TerminalApi {
  return {
    list: () => Promise.resolve([]),
    create: () => Promise.reject(new Error(UNAVAILABLE)),
    close: () => Promise.resolve(),
    connect: () => Promise.reject(new Error(UNAVAILABLE)),
  }
}
