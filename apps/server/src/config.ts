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

export function resolveConfig(env: NodeJS.ProcessEnv, home: string = homedir(), argv: readonly string[] = []): ServerConfig {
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
