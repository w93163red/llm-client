import { createHttpApi } from './client.ts'
import type { Api } from './client.ts'
import { createMockApi } from './mock.ts'

export function mockRequested(search: string, env: string | undefined): boolean {
  return new URLSearchParams(search).get('mock') === '1' || env === '1'
}

export function selectApi(): Api {
  const mock = mockRequested(window.location.search, import.meta.env['VITE_MOCK'] as string | undefined)
  if (!mock) return createHttpApi()
  const query = new URLSearchParams(window.location.search)
  return createMockApi(undefined, {
    safeMode: query.get('safeMode') === '1',
    hangs: query.getAll('hangs'),
    restart: query.get('restart') === 'manual' ? 'manual' : 'shell',
    ...(query.get('startCrashes') === null ? {} : { startCrashes: Number(query.get('startCrashes')) }),
    ...(query.get('crashLoop') === '1' ? { crashLoop: { count: 3, windowSeconds: 300 } } : {}),
  }, {
    required: query.get('auth') === '1' || query.has('expire'),
    ...(query.has('expire') ? { expireAfterMs: Number(query.get('expire')) } : {}),
  })
}
