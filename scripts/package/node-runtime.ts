import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

export type Arch = 'arm64' | 'x64'

export const NODE_VERSION = '24.22.3'

// From https://nodejs.org/dist/v24.22.3/SHASUMS256.txt
export const NODE_SHA256: Readonly<Record<Arch, string>> = {
  arm64: 'ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd',
  x64: '977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7',
}

export function nodeTarball(arch: Arch): string {
  return `node-v${NODE_VERSION}-darwin-${arch}.tar.gz`
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export class ChecksumError extends Error {}

export function verifyChecksum(bytes: Uint8Array, expected: string, name: string): void {
  const actual = sha256(bytes)
  if (actual !== expected) throw new ChecksumError(`${name}: sha256 ${actual} does not match the pinned ${expected}`)
}

// Returns the extracted `node-v<version>-darwin-<arch>` directory, downloading and checking the tarball once per cache dir.
export async function fetchNode(arch: Arch, cacheDir: string): Promise<string> {
  const name = nodeTarball(arch)
  const root = join(cacheDir, 'node')
  const tarball = join(root, name)
  const extracted = join(root, name.replace(/\.tar\.gz$/, ''))
  await mkdir(root, { recursive: true })
  if (!existsSync(tarball)) {
    const response = await fetch(`https://nodejs.org/dist/v${NODE_VERSION}/${name}`)
    if (!response.ok) throw new Error(`downloading ${name}: HTTP ${String(response.status)}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    verifyChecksum(bytes, NODE_SHA256[arch], name)
    const partial = `${tarball}.partial`
    await writeFile(partial, bytes)
    await rename(partial, tarball)
  } else {
    verifyChecksum(await readFile(tarball), NODE_SHA256[arch], name)
  }
  if (!existsSync(join(extracted, 'bin', 'node'))) {
    await rm(extracted, { recursive: true, force: true })
    const untar = spawnSync('tar', ['-xzf', tarball, '-C', root], { stdio: 'inherit' })
    if (untar.status !== 0) throw new Error(`extracting ${name} failed`)
  }
  return extracted
}
