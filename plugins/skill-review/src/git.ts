import { execFile } from 'node:child_process'

const NO_PUSH_URL = 'disabled://mishu-skill-sources-pull-only'

type Validator = (args: readonly string[]) => boolean

const exactly = (...forms: readonly (readonly string[])[]): Validator => (args) => forms.some((form) => form.length === args.length && form.every((part, i) => part === args[i]))

const PULL_ONLY: Readonly<Record<string, Validator>> = {
  clone: () => true,
  fetch: exactly(['fetch', '--quiet', 'origin']),
  status: exactly(['status', '--porcelain', '--untracked-files=no']),
  'rev-parse': (args) => args[1] === '--verify' && args.length === 3,
  'rev-list': (args) => args[1] === '--left-right' && args[2] === '--count' && args.length === 4,
  'symbolic-ref': exactly(['symbolic-ref', '--short', '-q', 'HEAD']),
  config: exactly(['config', '--get', 'core.sshCommand']),
  merge: (args) => args[1] === '--ff-only' && args.length === 3,
  reset: (args) => args[1] === '--hard' && args.length === 3,
  clean: exactly(['clean', '-fd']),
}

export class PullOnlyViolation extends Error {
  constructor(args: readonly string[]) {
    super(`git ${args.join(' ')} is not allowed: a skill source is only ever pulled`)
    this.name = 'PullOnlyViolation'
  }
}

export class GitError extends Error {
  constructor(args: readonly string[], detail: string) {
    super(detail === '' ? `git ${args[0] ?? ''} failed` : detail)
    this.name = 'GitError'
  }
}

export function assertPullOnly(args: readonly string[]): void {
  const subcommand = args[0]
  const allowed = subcommand === undefined ? undefined : PULL_ONLY[subcommand]
  if (allowed === undefined || !allowed(args)) throw new PullOnlyViolation(args)
}

export interface GitOptions {
  readonly binary?: string
  readonly env?: NodeJS.ProcessEnv
  readonly timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 120_000
const MAX_OUTPUT = 4_000_000

interface Finished {
  readonly code: number
  readonly out: string
  readonly err: string
}

function run(binary: string, args: readonly string[], cwd: string | undefined, env: NodeJS.ProcessEnv, timeout: number): Promise<Finished> {
  return new Promise((resolve, reject) => {
    execFile(binary, [...args], { cwd, env, timeout, maxBuffer: MAX_OUTPUT, encoding: 'utf8' }, (error, out, err) => {
      if (error === null) {
        resolve({ code: 0, out, err })
      } else if (error.killed === true) {
        reject(new Error(`git ${args[0] ?? ''} took longer than ${timeout >= 1000 ? `${String(Math.round(timeout / 1000))} s` : `${String(timeout)} ms`} and was stopped`))
      } else if (typeof error.code === 'number') {
        resolve({ code: error.code, out, err })
      } else {
        reject(error.code === 'ENOENT' ? new Error(`${binary} is not installed or not on PATH`) : error)
      }
    })
  })
}

export class Git {
  readonly #binary: string
  readonly #base: NodeJS.ProcessEnv
  readonly #timeoutMs: number
  #env: Promise<NodeJS.ProcessEnv> | null = null

  constructor({ binary = 'git', env = process.env, timeoutMs = DEFAULT_TIMEOUT_MS }: GitOptions = {}) {
    this.#binary = binary
    this.#base = env
    this.#timeoutMs = timeoutMs
  }

  #environment(): Promise<NodeJS.ProcessEnv> {
    this.#env ??= this.#buildEnvironment()
    return this.#env
  }

  async #buildEnvironment(): Promise<NodeJS.ProcessEnv> {
    const env: NodeJS.ProcessEnv = {
      ...this.#base,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: '',
      SSH_ASKPASS: '',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_ALLOW_PROTOCOL: 'file:git:http:https:ssh',
    }
    if (env['GIT_SSH'] !== undefined && env['GIT_SSH'] !== '') return env
    const configured = env['GIT_SSH_COMMAND'] ?? (await run(this.#binary, ['config', '--get', 'core.sshCommand'], undefined, env, this.#timeoutMs)).out.trim()
    env['GIT_SSH_COMMAND'] = `${configured === '' ? 'ssh' : configured} -o BatchMode=yes`
    return env
  }

  async run(cwd: string | null, args: readonly string[]): Promise<string> {
    assertPullOnly(args)
    const env = await this.#environment()
    const { code, out, err } = await run(this.#binary, args, cwd ?? undefined, env, this.#timeoutMs)
    if (code !== 0) throw new GitError(args, err.trim() || out.trim())
    return out
  }

  clone(url: string, dir: string, branch: string | null): Promise<string> {
    return this.run(null, ['clone', '--quiet', '-c', `remote.origin.pushurl=${NO_PUSH_URL}`, ...(branch === null ? [] : ['--branch', branch]), '--', url, dir])
  }
}
