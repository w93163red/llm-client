import { createReadStream } from 'node:fs'
import { openRunFile, PaperError, readTrajectory, UpstreamError } from '@mishu/paper-pipeline'
import type { PaperRuns } from '@mishu/paper-pipeline'
import type { PaperTrajectoryResponse } from '@mishu/protocol'
import { z } from 'zod'
import { HttpError, sendJson } from './http.ts'
import type { Router } from './router.ts'

const FileQuery = z.object({ path: z.string().min(1).max(4096) })

function toHttpError(error: unknown): unknown {
  if (error instanceof PaperError) return new HttpError(error.code, error.message)
  if (error instanceof UpstreamError) return new HttpError('conflict', error.message)
  return error
}

export function registerPaperViewRoutes(router: Router, paper: () => PaperRuns, env: NodeJS.ProcessEnv): void {
  const guarded = async <T>(run: () => T | Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (error) {
      throw toHttpError(error)
    }
  }

  router.add('GET', '/api/paper/runs/:id/trajectory', async ({ params }, res) => {
    const body = await guarded(async (): Promise<PaperTrajectoryResponse> => {
      const run = paper().get(params['id'] ?? '')
      return { run, trajectory: await readTrajectory(run.upstream, run.dir, env) }
    })
    sendJson(res, 200, body)
  })

  router.add('GET', '/api/paper/runs/:id/file', async ({ url, params }, res) => {
    const parsed = FileQuery.safeParse(Object.fromEntries(url.searchParams))
    if (!parsed.success) throw new HttpError('bad-request', `path: ${parsed.error.issues[0]?.message ?? 'invalid'}`)
    const file = await guarded(() => openRunFile(paper().get(params['id'] ?? '').dir, parsed.data.path))
    res.writeHead(200, {
      'content-type': file.contentType,
      'content-length': file.size,
      'content-disposition': `inline; filename="${file.name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    createReadStream(file.real).on('error', () => { res.destroy() }).pipe(res)
  })
}
