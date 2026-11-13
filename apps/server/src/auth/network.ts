import { BlockList, isIP } from 'node:net'

export function normalizeAddress(address: string | undefined): string {
  if (address === undefined) return ''
  const bare = address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare)
  return (mapped?.[1] ?? bare).toLowerCase()
}

export function isLoopbackAddress(address: string): boolean {
  const normal = normalizeAddress(address)
  return normal === '::1' || (isIP(normal) === 4 && normal.startsWith('127.'))
}

export class TrustedProxies {
  readonly #list = new BlockList()
  readonly #empty: boolean

  constructor(entries: readonly string[]) {
    this.#empty = entries.length === 0
    for (const entry of entries) {
      const [address = '', prefix] = entry.split('/')
      const normal = normalizeAddress(address)
      const family = isIP(normal)
      if (family === 0) throw new Error(`MISHU_TRUSTED_PROXIES: "${entry}" is not an IP address or CIDR range`)
      const type = family === 4 ? 'ipv4' : 'ipv6'
      if (prefix === undefined) {
        this.#list.addAddress(normal, type)
        continue
      }
      const bits = Number(prefix)
      if (!Number.isInteger(bits) || bits < 0 || bits > (family === 4 ? 32 : 128)) throw new Error(`MISHU_TRUSTED_PROXIES: "${entry}" has an invalid prefix length`)
      this.#list.addSubnet(normal, bits, type)
    }
  }

  trusts(address: string): boolean {
    if (this.#empty) return false
    const normal = normalizeAddress(address)
    const family = isIP(normal)
    return family !== 0 && this.#list.check(normal, family === 4 ? 'ipv4' : 'ipv6')
  }
}
