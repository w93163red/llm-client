import { spawnSync } from 'node:child_process'
import type { SpawnSyncOptions } from 'node:child_process'

export type Argv = readonly [string, ...string[]]

export function run([command, ...args]: Argv, options: SpawnSyncOptions = {}): void {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${String(result.status)})`)
}
