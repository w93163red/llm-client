import { spawn } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { LatexEngine } from '@mishu/protocol'

const OUTPUT_TAIL_BYTES = 64 * 1024
const KILL_GRACE_MS = 2000
const BUILD_TIMEOUT_MS = 10 * 60 * 1000

export interface BuildSpec {
  readonly rootDir: string
  readonly rootFile: string | null
  readonly engine: LatexEngine
  readonly outDir: string
  readonly passOutDir: boolean
  readonly synctex: boolean
}

export type BuildEnd = 'ok' | 'failed' | 'cancelled'

export interface BuildOutcome {
  readonly end: BuildEnd
  readonly exitCode: number | null
  readonly output: string
  readonly log: string | null
  readonly pdf: { readonly path: string; readonly size: number; readonly mtimeMs: number } | null
}

const ENGINE_FLAG: Readonly<Record<LatexEngine, string>> = { pdflatex: '-pdf', xelatex: '-xelatex', lualatex: '-lualatex' }

export function latexmkArgs(spec: BuildSpec): string[] {
  return [
    ENGINE_FLAG[spec.engine],
    '-interaction=nonstopmode',
    '-file-line-error',
    ...(spec.synctex ? ['-synctex=1'] : []),
    ...(spec.passOutDir ? [`-outdir=${spec.outDir}`] : []),
    ...(spec.rootFile === null ? [] : [spec.rootFile]),
  ]
}

function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('MISHU_')))
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && (error.code === 'ESRCH' || error.code === 'EPERM'))) throw error
  }
}

interface Pdf {
  readonly path: string
  readonly size: number
  readonly mtimeMs: number
}

async function pdfAt(path: string): Promise<Pdf | null> {
  const info = await stat(path).catch(() => null)
  return info?.isFile() === true ? { path, size: info.size, mtimeMs: info.mtimeMs } : null
}

export async function locateOutputs(spec: BuildSpec, since: number): Promise<{ readonly pdf: Pdf | null; readonly log: string | null }> {
  const dirs = [join(spec.rootDir, spec.outDir), spec.rootDir]
  const job = spec.rootFile === null ? null : basename(spec.rootFile, '.tex')
  const candidates: Pdf[] = []
  if (job === null) return { pdf: null, log: null }
  for (const dir of dirs) {
    const found = await pdfAt(join(dir, `${job}.pdf`))
    if (found !== null) candidates.push(found)
  }
  const fresh = candidates.filter((candidate) => candidate.mtimeMs >= since - 1000)
  const pdf = [...(fresh.length > 0 ? fresh : candidates)].sort((a, b) => b.mtimeMs - a.mtimeMs)[0] ?? null
  const logDir = pdf === null ? dirs[0] : join(pdf.path, '..')
  const logPath = join(logDir ?? spec.rootDir, `${job}.log`)
  const logInfo = await stat(logPath).catch(() => null)
  const log = logInfo !== null && logInfo.mtimeMs >= since - 1000 ? await readFile(logPath, 'utf8').catch(() => null) : null
  return { pdf, log }
}

export async function runLatexmk(latexmk: string, spec: BuildSpec, env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<BuildOutcome> {
  const startedAt = Date.now()
  let output = ''
  const exit = await new Promise<{ code: number | null; cancelled: boolean }>((resolve) => {
    const child = spawn(latexmk, latexmkArgs(spec), { cwd: spec.rootDir, env: childEnv(env), stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    const pid = child.pid
    let cancelled = false
    let killTimer: NodeJS.Timeout | undefined
    const stop = (): void => {
      if (cancelled || pid === undefined) return
      cancelled = true
      signalGroup(pid, 'SIGTERM')
      killTimer = setTimeout(() => { signalGroup(pid, 'SIGKILL') }, KILL_GRACE_MS)
    }
    const timeout = setTimeout(stop, BUILD_TIMEOUT_MS)
    const collect = (chunk: Buffer): void => {
      output += chunk.toString('utf8')
      if (output.length > OUTPUT_TAIL_BYTES * 2) output = output.slice(-OUTPUT_TAIL_BYTES)
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    const done = (code: number | null): void => {
      clearTimeout(timeout)
      clearTimeout(killTimer)
      signal.removeEventListener('abort', stop)
      resolve({ code, cancelled })
    }
    child.once('error', (error) => {
      output += `${error.message}\n`
      done(null)
    })
    child.once('close', (code) => { done(code) })
  })
  const tail = output.length > OUTPUT_TAIL_BYTES ? output.slice(-OUTPUT_TAIL_BYTES) : output
  if (exit.cancelled) return { end: 'cancelled', exitCode: exit.code, output: tail, log: null, pdf: null }
  const found = await locateOutputs(spec, startedAt)
  return { end: exit.code === 0 ? 'ok' : 'failed', exitCode: exit.code, output: tail, log: found.log, pdf: found.pdf }
}
