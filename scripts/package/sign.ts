import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { findMachO } from './macho.ts'

export interface SigningOptions {
  readonly identity: string | undefined
  readonly entitlements: string
}

export interface SignStep {
  readonly path: string
  readonly argv: readonly string[]
}

export function isAdHoc(identity: string | undefined): boolean {
  return identity === undefined || identity === '' || identity === '-'
}

function codesignArgv(path: string, options: SigningOptions, entitlements: boolean): string[] {
  const argv = ['codesign', '--force', '--sign', isAdHoc(options.identity) ? '-' : (options.identity ?? '-')]
  if (!isAdHoc(options.identity)) argv.push('--options', 'runtime', '--timestamp')
  if (entitlements) argv.push('--entitlements', options.entitlements)
  argv.push(path)
  return argv
}

// Inside out: every nested Mach-O first (deepest paths first), then the main executable, then the bundle itself. Never --deep.
export function signPlan(app: string, machos: readonly string[], options: SigningOptions): SignStep[] {
  const mainExecutable = join(app, 'Contents', 'MacOS', 'Mishu')
  const nested = machos.filter((path) => path !== mainExecutable).sort((a, b) => b.split('/').length - a.split('/').length || a.localeCompare(b))
  const steps = nested.map((path) => ({ path, argv: codesignArgv(path, options, /\/bin\/node$/.test(path)) }))
  steps.push({ path: mainExecutable, argv: codesignArgv(mainExecutable, options, false) })
  steps.push({ path: app, argv: codesignArgv(app, options, false) })
  return steps
}

export async function signApp(app: string, options: SigningOptions): Promise<SignStep[]> {
  const steps = signPlan(app, await findMachO(app), options)
  for (const step of steps) {
    const [command, ...args] = step.argv
    const run = spawnSync(command ?? 'codesign', args, { stdio: ['ignore', 'ignore', 'inherit'] })
    if (run.status !== 0) throw new Error(`signing ${step.path} failed`)
  }
  return steps
}

export interface NotarizeOptions {
  readonly identity: string
  readonly keychainProfile: string | undefined
}

export function notarizationRequest(options: { identity: string | undefined; keychainProfile: string | undefined }): NotarizeOptions | undefined {
  if (isAdHoc(options.identity)) {
    if (options.keychainProfile !== undefined && options.keychainProfile !== '') throw new Error('KEYCHAIN_PROFILE needs SIGN_IDENTITY: notarization requires a Developer ID signature')
    return undefined
  }
  return { identity: options.identity ?? '', keychainProfile: options.keychainProfile === '' ? undefined : options.keychainProfile }
}

export function notarizeCommands(dmg: string, profile: string): string[][] {
  return [
    ['xcrun', 'notarytool', 'submit', dmg, '--keychain-profile', profile, '--wait'],
    ['xcrun', 'stapler', 'staple', dmg],
  ]
}

export function runCommands(commands: readonly (readonly string[])[]): void {
  for (const argv of commands) {
    const [command, ...args] = argv
    const run = spawnSync(command ?? '', args, { stdio: 'inherit' })
    if (run.status !== 0) throw new Error(`${argv.join(' ')} failed`)
  }
}
