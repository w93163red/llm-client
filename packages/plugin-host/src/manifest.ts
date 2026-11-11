import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PluginManifest } from '@mishu/protocol'
import type { Grants } from '@mishu/protocol'
import { firstGrantOutsideCaps } from './grants.ts'

export const MANIFEST_KEY = 'mishu'

export type ManifestResult =
  | { readonly kind: 'ok'; readonly manifest: PluginManifest }
  | { readonly kind: 'not-bundle' }
  | { readonly kind: 'invalid-manifest'; readonly path: string; readonly message: string }

function formatPath(path: readonly PropertyKey[]): string {
  return path
    .map((key, i) => {
      if (typeof key === 'string' && !/^[A-Za-z_$][\w$]*$/.test(key)) return `[${JSON.stringify(key)}]`
      return i === 0 ? String(key) : `.${String(key)}`
    })
    .join('')
}

function invalid(path: readonly PropertyKey[], message: string): ManifestResult {
  return { kind: 'invalid-manifest', path: formatPath(path), message }
}

export function parsePluginManifest(packageJson: unknown, grantCaps: Grants): ManifestResult {
  if (typeof packageJson !== 'object' || packageJson === null || !(MANIFEST_KEY in packageJson)) {
    return { kind: 'not-bundle' }
  }
  const parsed = PluginManifest.safeParse(packageJson)
  if (!parsed.success) {
    const [first] = parsed.error.issues
    return first ? invalid(first.path, first.message) : invalid([], 'invalid manifest')
  }
  const { grants } = parsed.data.mishu
  const outside = grants ? firstGrantOutsideCaps(grants, grantCaps) : null
  if (outside) return invalid([MANIFEST_KEY, 'grants', ...outside], "exceeds the profile's grant caps")
  return { kind: 'ok', manifest: parsed.data }
}

export async function readPluginManifest(dir: string, grantCaps: Grants): Promise<ManifestResult> {
  let text: string
  try {
    text = await readFile(join(dir, 'package.json'), 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { kind: 'not-bundle' }
    throw error
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return invalid([], 'package.json is not valid JSON')
  }
  return parsePluginManifest(json, grantCaps)
}
