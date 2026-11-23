import { execFile } from 'node:child_process'
import { PaperTrajectory } from '@mishu/protocol'
import { pipelinePath, UpstreamError } from './upstream.ts'

const TIMEOUT_MS = 60_000

export function readTrajectory(upstream: string, dir: string, env: NodeJS.ProcessEnv): Promise<PaperTrajectory> {
  const python = env['MISHU_PYTHON'] ?? 'python3'
  return new Promise((resolve, reject) => {
    execFile(python, [pipelinePath(upstream), 'status', dir], { env: { ...env, PYTHONDONTWRITEBYTECODE: '1' }, timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        reject(new UpstreamError(`pipeline.py status failed: ${(stderr || error.message).trim().slice(-800)}`))
        return
      }
      let json: unknown
      try {
        json = JSON.parse(stdout)
      } catch {
        reject(new UpstreamError(`pipeline.py status printed no JSON: ${stdout.trim().slice(0, 400)}`))
        return
      }
      const parsed = PaperTrajectory.safeParse(json)
      if (!parsed.success) {
        reject(new UpstreamError(`pipeline.py status printed a trajectory outside research-pipeline/1: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`))
        return
      }
      resolve(parsed.data)
    })
  })
}
