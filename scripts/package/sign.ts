import { join } from 'node:path'
import { findMachO } from './macho.ts'
import { run } from './run.ts'
import type { Argv } from './run.ts'

export interface SigningOptions {
  readonly identity: string | undefined
  readonly entitlements: string
  readonly bunEntitlements: string
}

export interface SignStep {
  readonly path: string
  readonly argv: Argv
}

function isAdHoc(identity: string | undefined): boolean {
  return identity === undefined || identity === '' || identity === '-'
}

function codesignArgv(path: string, options: SigningOptions, entitlements: string | undefined): Argv {
  const identity = isAdHoc(options.identity) ? undefined : options.identity
  const argv: [string, ...string[]] = ['codesign', '--force', '--sign', identity ?? '-']
  if (identity !== undefined) argv.push('--options', 'runtime', '--timestamp')
  if (entitlements !== undefined) argv.push('--entitlements', entitlements)
  argv.push(path)
  return argv
}

// codesign needs nested code signed before its container; never --deep.
export function signPlan(app: string, machos: readonly string[], options: SigningOptions): SignStep[] {
  const mainExecutable = join(app, 'Contents', 'MacOS', 'Mishu')
  const nested = machos.filter((path) => path !== mainExecutable).sort((a, b) => b.split('/').length - a.split('/').length || a.localeCompare(b))
  const entitlementsOf = (path: string): string | undefined => (/\/runtime\/node\/bin\/node$/.test(path) ? options.entitlements : /\/runtime\/bun\/bin\/bun$/.test(path) ? options.bunEntitlements : undefined)
  const steps = nested.map((path) => ({ path, argv: codesignArgv(path, options, entitlementsOf(path)) }))
  steps.push({ path: mainExecutable, argv: codesignArgv(mainExecutable, options, undefined) })
  steps.push({ path: app, argv: codesignArgv(app, options, undefined) })
  return steps
}

export async function signApp(app: string, options: SigningOptions): Promise<void> {
  for (const step of signPlan(app, await findMachO(app), options)) {
    run(step.argv, { stdio: ['ignore', 'ignore', 'inherit'] })
  }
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

export function notarizeCommands(dmg: string, profile: string): Argv[] {
  return [
    ['xcrun', 'notarytool', 'submit', dmg, '--keychain-profile', profile, '--wait'],
    ['xcrun', 'stapler', 'staple', dmg],
  ]
}
