import { createHttpApi } from './client.ts'
import type { Api } from './client.ts'
import { createMockApi } from './mock.ts'

export function mockRequested(search: string, env: string | undefined): boolean {
  return new URLSearchParams(search).get('mock') === '1' || env === '1'
}

export function selectApi(): Api {
  const mock = mockRequested(window.location.search, import.meta.env['VITE_MOCK'] as string | undefined)
  return mock ? createMockApi() : createHttpApi()
}
