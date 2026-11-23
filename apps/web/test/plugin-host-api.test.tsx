import { describe, expect, it, vi } from 'vitest'
import { ClientApiError } from '@mishu/plugin-client'
import { ApiRequestError } from '../src/api/client.ts'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { clientHost } from '../src/plugins/host.ts'
import { parseHash } from '../src/state/route.ts'

function hostOver(request: Api['request']) {
  return clientHost({ ...createMockApi(), request })
}

describe('the API a plugin client gets', () => {
  it('forwards GET and POST on the app routes, with an empty body when none is given', async () => {
    const request = vi.fn<Api['request']>().mockResolvedValue({ ok: true })
    const { api } = hostOver(request)
    expect(await api.get('/api/paper/runs?open=1')).toEqual({ ok: true })
    await api.post('/api/paper/runs/r1/stop')
    await api.post('/api/paper/settings', { upstream: '/srv/x' })
    expect(request.mock.calls).toEqual([
      ['/api/paper/runs?open=1', 'GET'],
      ['/api/paper/runs/r1/stop', 'POST', {}],
      ['/api/paper/settings', 'POST', { upstream: '/srv/x' }],
    ])
  })

  it('forwards an upload as the blob it was given, on an app route only', async () => {
    const upload = vi.fn<Api['upload']>().mockResolvedValue({ upload: 'u1' })
    const { api } = clientHost({ ...createMockApi(), upload })
    const pdf = new Blob(['%PDF-1.4'], { type: 'application/pdf' })
    expect(await api.upload('/api/paper/uploads', pdf)).toEqual({ upload: 'u1' })
    expect(upload.mock.calls).toEqual([['/api/paper/uploads', pdf]])
    await expect(Promise.resolve().then(() => api.upload('https://example.com/api/uploads', pdf))).rejects.toMatchObject({ name: 'ClientApiError', status: 400 })
    expect(upload).toHaveBeenCalledOnce()
  })

  it('refuses a path outside /api, so a plugin cannot call another origin or climb out', async () => {
    const request = vi.fn<Api['request']>()
    const { api } = hostOver(request)
    for (const path of ['https://example.com/api/x', '//example.com/api/x', '/__mishu/restart', '/api/../__mishu/restart', 'api/runs']) {
      await expect(Promise.resolve().then(() => api.get(path))).rejects.toMatchObject({ name: 'ClientApiError', status: 400 })
    }
    expect(request).not.toHaveBeenCalled()
  })

  it("gives a failing call the plugin client's own error type, with the status and code", async () => {
    const { api } = hostOver(() => Promise.reject(new ApiRequestError('the paper-pipeline plugin is not running', 404, 'not-found')))
    const failure = await api.get('/api/paper/runs').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ClientApiError)
    expect(failure).toMatchObject({ message: 'the paper-pipeline plugin is not running', status: 404, code: 'not-found' })
  })

  it('links a session with its id escaped', () => {
    expect(hostOver(() => Promise.resolve(null)).sessionHref('a/b c')).toBe('#/sessions/a%2Fb%20c')
  })
})

describe('the plugin page route', () => {
  it('parses a page hash, and treats a half hash as no route', () => {
    expect(parseHash('#/page/paper-pipeline/runs')).toEqual({ kind: 'page', plugin: 'paper-pipeline', id: 'runs' })
    expect(parseHash('#/page/paper-pipeline')).toEqual({ kind: 'none' })
    expect(parseHash('#/page//runs')).toEqual({ kind: 'none' })
  })
})
