import { homedir } from 'node:os'
import { join } from 'node:path'

export interface ServerConfig {
  readonly dataDir: string
  readonly host: string
  readonly port: number
  readonly webDir: string | undefined
  readonly safeMode: boolean
  readonly loginEnv: boolean
  readonly shell: boolean
  readonly startCrashes: number | undefined
}

function positiveInt(raw: string | undefined): number | undefined {
  const value = Number(raw)
  return Number.isInteger(value) && value > 0 ? value : undefined
}

const VALUE_FLAGS = { '--host': 'MISHU_HOST', '--port': 'MISHU_PORT', '--data-dir': 'MISHU_DATA_DIR', '--web-dir': 'MISHU_WEB_DIR' } as const

export function applyFlags(env: NodeJS.ProcessEnv, argv: readonly string[]): NodeJS.ProcessEnv {
  const merged = { ...env }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    const [flag = '', inline] = arg.split(/=(.*)/s)
    if (!Object.hasOwn(VALUE_FLAGS, flag)) {
      if (arg.startsWith('--') && arg !== '--safe-mode') throw new Error(`unknown option ${arg}`)
      continue
    }
    const value = inline ?? argv[++i]
    if (value === undefined || value === '') throw new Error(`${flag} needs a value`)
    merged[VALUE_FLAGS[flag as keyof typeof VALUE_FLAGS]] = value
  }
  return merged
}

export function resolveConfig(rawEnv: NodeJS.ProcessEnv, home: string = homedir(), argv: readonly string[] = []): ServerConfig {
  const env = applyFlags(rawEnv, argv)
  const rawPort = env['MISHU_PORT']
  const port = rawPort === undefined || rawPort === '' ? 4317 : Number(rawPort)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`MISHU_PORT must be an integer from 0 to 65535, got "${rawPort ?? ''}"`)
  return {
    dataDir: env['MISHU_DATA_DIR'] || join(home, '.mishu'),
    host: env['MISHU_HOST'] || '127.0.0.1',
    port,
    webDir: env['MISHU_WEB_DIR'] || undefined,
    safeMode: env['MISHU_SAFE_MODE'] === '1' || argv.includes('--safe-mode'),
    loginEnv: env['MISHU_LOGIN_ENV'] === '1',
    shell: env['MISHU_SHELL'] === '1',
    startCrashes: positiveInt(env['MISHU_START_CRASHES']),
  }
}

export function rootRefusal(uid: number | undefined, env: NodeJS.ProcessEnv): string | null {
  if (uid !== 0 || env['MISHU_ALLOW_ROOT'] === '1') return null
  return 'Mishu will not run as root: an agent it starts would have root on this machine. Run it as your own user (systemctl enable --now mishu-server@<user>), or set MISHU_ALLOW_ROOT=1 inside a container.'
}
