import { execFile } from 'node:child_process'
import { dirname, resolve } from 'node:path'

const TIMEOUT_MS = 10_000

export interface SynctexResult {
  readonly input: string
  readonly line: number
  readonly column: number | null
}

export function parseSynctexEdit(stdout: string, relativeTo: string): SynctexResult | null {
  const input = /^Input:(.+)$/m.exec(stdout)?.[1]
  const line = /^Line:(\d+)$/m.exec(stdout)?.[1]
  if (input === undefined || line === undefined || Number(line) < 1) return null
  const column = /^Column:(-?\d+)$/m.exec(stdout)?.[1]
  return { input: resolve(relativeTo, input.trim()), line: Number(line), column: column === undefined || Number(column) < 0 ? null : Number(column) }
}

export function synctexEdit(synctex: string, pdf: string, point: { readonly page: number; readonly x: number; readonly y: number }, env: NodeJS.ProcessEnv): Promise<SynctexResult | null> {
  return new Promise((resolveResult, reject) => {
    execFile(synctex, ['edit', '-o', `${String(point.page)}:${String(point.x)}:${String(point.y)}:${pdf}`], { cwd: dirname(pdf), env, timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      if (error !== null) {
        reject(new Error(error.message, { cause: error }))
        return
      }
      resolveResult(parseSynctexEdit(stdout, dirname(pdf)))
    })
  })
}
