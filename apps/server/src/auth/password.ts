import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

const COST = 2 ** 15
const BLOCK = 8
const PARALLEL = 1
const KEY_BYTES = 32
const SALT_BYTES = 16
const MAX_MEMORY = 128 * 1024 * 1024
const FORMAT = /^scrypt:(\d+):(\d+):(\d+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)$/

export const MIN_PASSWORD_LENGTH = 8
export const MAX_PASSWORD_BYTES = 1024

interface Parsed {
  readonly cost: number
  readonly block: number
  readonly parallel: number
  readonly salt: Buffer
  readonly key: Buffer
}

function derive(password: string, salt: Buffer, cost: number, block: number, parallel: number, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, length, { N: cost, r: block, p: parallel, maxmem: MAX_MEMORY }, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

function parse(stored: string): Parsed | null {
  const match = FORMAT.exec(stored)
  if (!match) return null
  const [cost, block, parallel] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const powerOfTwo = cost >= 2 ** 12 && cost <= 2 ** 20 && (cost & (cost - 1)) === 0
  if (!powerOfTwo || block < 1 || block > 16 || parallel < 1 || parallel > 4) return null
  const salt = Buffer.from(match[4] ?? '', 'base64url')
  const key = Buffer.from(match[5] ?? '', 'base64url')
  return salt.length >= 8 && key.length >= 16 ? { cost, block, parallel, salt, key } : null
}

export function isPasswordHash(stored: string): boolean {
  return parse(stored) !== null
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const key = await derive(password, salt, COST, BLOCK, PARALLEL, KEY_BYTES)
  return `scrypt:${String(COST)}:${String(BLOCK)}:${String(PARALLEL)}:${salt.toString('base64url')}:${key.toString('base64url')}`
}

let queue: Promise<unknown> = Promise.resolve()

export function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parse(stored)
  if (parsed === null || Buffer.byteLength(password) > MAX_PASSWORD_BYTES) return Promise.resolve(false)
  const run = async (): Promise<boolean> => {
    const key = await derive(password, parsed.salt, parsed.cost, parsed.block, parsed.parallel, parsed.key.length)
    return timingSafeEqual(key, parsed.key)
  }
  const result = queue.then(run, run)
  queue = result.catch(() => undefined)
  return result
}
