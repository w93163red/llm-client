import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { run } from './run.ts'

export type Arch = 'arm64' | 'x64'
export type NodeOs = 'darwin' | 'linux'

const NODE_VERSION = '24.22.3'

// From https://nodejs.org/dist/v24.22.3/SHASUMS256.txt
export const NODE_SHA256: Readonly<Record<NodeOs, Readonly<Record<Arch, string>>>> = {
  darwin: {
    arm64: 'ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd',
    x64: '977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7',
  },
  linux: {
    arm64: '261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8',
    x64: '061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2',
  },
}

export function nodeTarball(arch: Arch, os: NodeOs = 'darwin'): string {
  return `node-v${NODE_VERSION}-${os}-${arch}.tar.gz`
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export class ChecksumError extends Error {}

export function verifyChecksum(bytes: Uint8Array, expected: string, name: string): void {
  const actual = sha256(bytes)
  if (actual !== expected) throw new ChecksumError(`${name}: sha256 ${actual} does not match the pinned ${expected}`)
}

export async function fetchNode(arch: Arch, cacheDir: string, os: NodeOs = 'darwin'): Promise<string> {
  const name = nodeTarball(arch, os)
  const root = join(cacheDir, 'node')
  const tarball = join(root, name)
  const extracted = join(root, name.replace(/\.tar\.gz$/, ''))
  await mkdir(root, { recursive: true })
  if (!existsSync(tarball)) {
    const response = await fetch(`https://nodejs.org/dist/v${NODE_VERSION}/${name}`)
    if (!response.ok) throw new Error(`downloading ${name}: HTTP ${String(response.status)}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    verifyChecksum(bytes, NODE_SHA256[os][arch], name)
    const partial = `${tarball}.partial`
    await writeFile(partial, bytes)
    await rename(partial, tarball)
  } else {
    verifyChecksum(await readFile(tarball), NODE_SHA256[os][arch], name)
  }
  if (!existsSync(join(extracted, 'bin', 'node'))) {
    await rm(extracted, { recursive: true, force: true })
    run(['tar', '-xzf', tarball, '-C', root])
  }
  return extracted
}
