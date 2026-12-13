import { act } from '@testing-library/react'
import { createMockApi } from '../src/api/mock.ts'
import type { Api } from '../src/api/client.ts'
import { fakeServer, logOf } from './chat-harness.ts'

export type ChatServer = ReturnType<typeof fakeServer>

export function chatApi() {
  const server = fakeServer()
  const api: Api = { ...createMockApi(), ...server.api }
  return { server, api }
}

export async function replayed(server: ChatServer, bodies: readonly Record<string, unknown>[], start = 0) {
  await act(async () => { await server.replay(logOf(bodies, start)) })
}

export async function played(server: ChatServer, bodies: readonly Record<string, unknown>[], start: number) {
  await act(async () => { await server.play(logOf(bodies, start)) })
}
