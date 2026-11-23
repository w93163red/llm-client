import { PaperError } from '@mishu/paper-pipeline'
import type { PaperRuns } from '@mishu/paper-pipeline'
import { CreatePaperRunRequest, PaperGateAnswer, PaperSettingsPatch } from '@mishu/protocol'
import type { PaperRunResponse, PaperRunsResponse, PaperSettingsResponse, PaperTrajectoryResponse, PaperUploadResponse } from '@mishu/protocol'
import { HttpError, readBytes, readJson, sendJson } from './http.ts'
import type { Router } from './router.ts'

const UPLOAD_CAP = 64 * 1024 * 1024

function toHttpError(error: unknown): unknown {
  return error instanceof PaperError ? new HttpError(error.code, error.message) : error
}

export function registerPaperRoutes(router: Router, paper: () => PaperRuns): void {
  const guarded = async <T>(run: () => T | Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (error) {
      throw toHttpError(error)
    }
  }
  const answered = (res: Parameters<typeof sendJson>[0], status: number, run: PaperRunResponse['run']) => {
    const body: PaperRunResponse = { run }
    sendJson(res, status, body)
  }

  router.add('GET', '/api/paper/runs', (_ctx, res) => {
    const body: PaperRunsResponse = { runs: paper().list() }
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/paper/runs', async ({ req }, res) => {
    const request = await readJson(req, CreatePaperRunRequest)
    answered(res, 201, await guarded(() => paper().create(request)))
  })
  router.add('POST', '/api/paper/uploads', async ({ req }, res) => {
    if (!/^application\/pdf\s*(;|$)/i.test(req.headers['content-type'] ?? '')) throw new HttpError('bad-request', 'upload the target paper as application/pdf')
    const body: PaperUploadResponse = await guarded(async () => paper().upload(await readBytes(req, UPLOAD_CAP)))
    sendJson(res, 201, body)
  })
  router.add('GET', '/api/paper/runs/:id', async ({ params }, res) => {
    answered(res, 200, await guarded(() => paper().get(params['id'] ?? '')))
  })
  router.add('GET', '/api/paper/runs/:id/trajectory', async ({ params }, res) => {
    const body: PaperTrajectoryResponse = await guarded(() => paper().trajectory(params['id'] ?? ''))
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/paper/runs/:id/gates/:gate', async ({ req, params }, res) => {
    const answer = await readJson(req, PaperGateAnswer)
    answered(res, 200, await guarded(() => paper().answer(params['id'] ?? '', params['gate'] ?? '', answer)))
  })
  router.add('POST', '/api/paper/runs/:id/stop', async ({ params }, res) => {
    answered(res, 200, await guarded(() => paper().stop(params['id'] ?? '')))
  })
  router.add('GET', '/api/paper/settings', (_ctx, res) => {
    const body: PaperSettingsResponse = { settings: paper().settings() }
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/paper/settings', async ({ req }, res) => {
    const patch = await readJson(req, PaperSettingsPatch)
    const body: PaperSettingsResponse = { settings: await paper().updateSettings(patch) }
    sendJson(res, 200, body)
  })
}
