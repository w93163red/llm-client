import { isPasswordHash, hashPassword, MIN_PASSWORD_LENGTH } from './password.ts'
import { publicOriginsOf } from './index.ts'
import type { AuthOptions } from './index.ts'
import { TrustedProxies } from './network.ts'

export interface ResolvedAuth {
  readonly auth: AuthOptions | undefined
  readonly openNetwork: boolean
  readonly hostGuard: { readonly publicUrls: readonly string[]; readonly anyHost: boolean }
  readonly terminals: boolean
  readonly warnings: readonly string[]
}

function list(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((entry) => entry.trim()).filter((entry) => entry !== '')
}

export async function resolveAuth(env: NodeJS.ProcessEnv): Promise<ResolvedAuth> {
  const hashed = env['MISHU_HASHED_PASSWORD'] ?? ''
  const plain = env['MISHU_PASSWORD'] ?? ''
  const mode = env['MISHU_AUTH'] || undefined
  if (mode !== undefined && mode !== 'password' && mode !== 'none') throw new Error(`MISHU_AUTH must be "password" or "none", got "${mode}"`)
  if (hashed !== '' && plain !== '') throw new Error('Set MISHU_HASHED_PASSWORD or MISHU_PASSWORD, not both.')
  const hasPassword = hashed !== '' || plain !== ''
  if (mode === 'none' && hasPassword) throw new Error('MISHU_AUTH=none contradicts the password that is set. Unset one of them.')
  if (mode === 'password' && !hasPassword) throw new Error('MISHU_AUTH=password needs MISHU_HASHED_PASSWORD (run "mishu-server hash-password") or MISHU_PASSWORD.')

  if (!hasPassword && env['MISHU_REQUIRE_PASSWORD'] === '1') throw new Error('MISHU_REQUIRE_PASSWORD=1: set MISHU_HASHED_PASSWORD (run "mishu-server hash-password") before starting.')
  const terminals = env['MISHU_TERMINALS'] !== '0'
  const publicUrls = list(env['MISHU_PUBLIC_URL'])
  publicOriginsOf(publicUrls)
  if (!hasPassword) {
    const warnings = mode === 'none'
      ? ['MISHU_AUTH=none: anyone who can reach this port can run code as this user. Use it only behind something that already signs people in.']
      : []
    return { auth: undefined, openNetwork: mode === 'none', hostGuard: { publicUrls, anyHost: env['MISHU_ALLOWED_HOSTS'] === '*' }, terminals, warnings }
  }

  if (hashed !== '' && !isPasswordHash(hashed)) throw new Error('MISHU_HASHED_PASSWORD is not a hash made by "mishu-server hash-password".')
  if (plain !== '' && plain.length < MIN_PASSWORD_LENGTH) throw new Error(`MISHU_PASSWORD must have at least ${String(MIN_PASSWORD_LENGTH)} characters.`)
  const trustedProxies = list(env['MISHU_TRUSTED_PROXIES'])
  new TrustedProxies(trustedProxies)

  const warnings: string[] = []
  if (publicUrls.some((url) => url.startsWith('https:')) && trustedProxies.length === 0) {
    warnings.push('MISHU_PUBLIC_URL is https but MISHU_TRUSTED_PROXIES is empty, so the session cookie is not marked Secure. Add the address of your reverse proxy.')
  }
  return {
    auth: { passwordHash: hashed !== '' ? hashed : await hashPassword(plain), publicUrls, trustedProxies },
    openNetwork: false,
    hostGuard: { publicUrls, anyHost: false },
    terminals,
    warnings,
  }
}
