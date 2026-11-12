import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { userInfo } from 'node:os'
import { basename, delimiter } from 'node:path'

export const LOGIN_ENV_TIMEOUT_MS = 10_000
const FALLBACK_SHELLS: readonly string[] = ['/bin/zsh', '/bin/bash']
const MAX_OUTPUT = 4 * 1024 * 1024

// An rc file can skip its slow parts when it sees the first variable. The other three stop oh-my-zsh
// from updating itself or starting tmux while the probe waits on it (sindresorhus/shell-env).
const PROBE_ENV: Readonly<Record<string, string>> = {
  MISHU_RESOLVING_ENVIRONMENT: '1',
  DISABLE_AUTO_UPDATE: 'true',
  ZSH_TMUX_AUTOSTARTED: 'true',
  ZSH_TMUX_AUTOSTART: 'false',
}
const SHELL_ARTIFACTS = ['PWD', 'OLDPWD', 'SHLVL', '_']

export type LoginEnvFailure = 'timeout' | 'no-environment'

export interface LoginEnvResult {
  readonly env: NodeJS.ProcessEnv
  readonly shell: string | undefined
  readonly ms: number
  readonly failure?: LoginEnvFailure
}

export interface LoginEnvOptions {
  readonly shell?: string
  readonly node?: string
  readonly timeoutMs?: number
  readonly fallbackShells?: readonly string[]
}

export function probeArgs(shell: string, node: string, mark: string): string[] | undefined {
  if (node.includes("'")) return undefined
  const program = `'${node}' -p '"${mark}" + JSON.stringify(process.env) + "${mark}"'`
  switch (basename(shell)) {
    case 'tcsh':
    case 'csh':
      return ['-ic', program]
    case 'nu':
      return ['-i', '-l', '-c', `^${program}`]
    default:
      return ['-i', '-l', '-c', program]
  }
}

export function parseProbeOutput(raw: string, mark: string): Record<string, string> | undefined {
  const start = raw.indexOf(mark)
  if (start === -1) return undefined
  const end = raw.indexOf(mark, start + mark.length)
  if (end === -1) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.slice(start + mark.length, end))
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
}

export function mergeLoginEnv(inherited: NodeJS.ProcessEnv, login: Readonly<Record<string, string>>, shell: string): NodeJS.ProcessEnv {
  const launcherOwns = (key: string): boolean => key === 'HOME' || key.startsWith('MISHU_') || key in PROBE_ENV || SHELL_ARTIFACTS.includes(key)
  const merged: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries({ ...inherited, ...login })) {
    if (!launcherOwns(key)) merged[key] = value
  }
  for (const [key, value] of Object.entries(inherited)) {
    if (launcherOwns(key)) merged[key] = value
  }
  merged['SHELL'] ??= shell
  return merged
}

type Probe = { readonly kind: 'found'; readonly env: Record<string, string> } | { readonly kind: 'timeout' } | { readonly kind: 'none' }

function probe(shell: string, node: string, inherited: NodeJS.ProcessEnv, timeoutMs: number): Promise<Probe> {
  const mark = randomUUID().replaceAll('-', '')
  const args = probeArgs(shell, node, mark)
  if (args === undefined) return Promise.resolve({ kind: 'none' })
  return new Promise((resolve) => {
    // A new session keeps an interactive shell from fighting for a terminal this process does not have.
    const child = spawn(shell, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...inherited, ...PROBE_ENV } })
    let output = ''
    let settled = false
    const settle = (result: Probe): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.stdout.destroy()
      child.stderr.destroy()
      resolve(result)
    }
    const timer = setTimeout(() => {
      if (child.pid !== undefined) {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          child.kill('SIGKILL')
        }
      }
      settle({ kind: 'timeout' })
    }, timeoutMs)
    // The exit status is not read: an rc file can fail after the marker has printed, and a daemon the rc
    // file started can hold the pipe open long after the shell is done (zed `util/src/shell_env.rs`).
    child.stdout.on('data', (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-MAX_OUTPUT)
      const env = parseProbeOutput(output, mark)
      if (env !== undefined) settle({ kind: 'found', env })
    })
    child.stderr.resume()
    child.once('error', () => {
      settle({ kind: 'none' })
    })
    child.once('close', () => {
      settle({ kind: 'none' })
    })
  })
}

export async function resolveLoginEnv(inherited: NodeJS.ProcessEnv, options: LoginEnvOptions = {}): Promise<LoginEnvResult> {
  const started = Date.now()
  const deadline = started + (options.timeoutMs ?? LOGIN_ENV_TIMEOUT_MS)
  const node = options.node ?? process.execPath
  const preferred = options.shell ?? (inherited['SHELL'] || userInfo().shell || '/bin/zsh')
  const shells = [preferred, ...(options.fallbackShells ?? FALLBACK_SHELLS).filter((shell) => shell !== preferred)]
  let failure: LoginEnvFailure = 'no-environment'
  for (const shell of shells) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      failure = 'timeout'
      break
    }
    const result = await probe(shell, node, inherited, remaining)
    if (result.kind === 'found') return { env: mergeLoginEnv(inherited, result.env, shell), shell, ms: Date.now() - started }
    if (result.kind === 'timeout') {
      failure = 'timeout'
      break
    }
  }
  return { env: inherited, shell: undefined, ms: Date.now() - started, failure }
}

export function describeLoginEnv(result: LoginEnvResult): string {
  const took = `${String(result.ms)} ms`
  if (result.shell === undefined) {
    const why = result.failure === 'timeout' ? 'timed out' : 'the shell printed no environment'
    return `login shell environment: unavailable after ${took} (${why}), using the environment Mishu started with`
  }
  const folders = (result.env['PATH'] ?? '').split(delimiter).filter((dir) => dir !== '').length
  return `login shell environment: ${result.shell} in ${took} (${String(Object.keys(result.env).length)} variables, ${String(folders)} PATH folders)`
}
