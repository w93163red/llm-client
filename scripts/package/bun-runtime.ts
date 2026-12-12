import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { verifyChecksum } from './node-runtime.ts'
import type { Arch, NodeOs } from './node-runtime.ts'
import { run } from './run.ts'

export const BUN_VERSION = '1.4.2'

// From https://github.com/oven-sh/bun/releases/download/bun-v1.4.2/SHASUMS256.txt
// x64 is the baseline build: the plain one needs AVX2 and dies with SIGILL on an emulated x86 CPU (a container on Apple silicon), which would leave every agent uninstallable there.
export const BUN_SHA256: Readonly<Record<NodeOs, Readonly<Record<Arch, string>>>> = {
  darwin: {
    arm64: '90987a3a16d7db556d886ac3d551e7b6d3edf0a1cf43acaed622e8676be1d12f',
    x64: 'bad5bbd6cf14d0980d115f5954c9ff904df619d5e994d2da1ffccd3f316300b0',
  },
  linux: {
    arm64: '54328bbc2d9c8e0c9f892c544d66c57a83b84139e34909e5ee81758f1ac8fda7',
    x64: 'c678040f14fe0440eb839d37cbd0ce4c051a32da72806ac97de6a6aab6bf728f',
  },
}

export function bunTarget(arch: Arch, os: NodeOs): string {
  return `bun-${os}-${arch === 'arm64' ? 'aarch64' : 'x64-baseline'}`
}

export function bunArchive(arch: Arch, os: NodeOs): string {
  return `${bunTarget(arch, os)}.zip`
}

export function bunUrl(arch: Arch, os: NodeOs): string {
  return `https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}/${bunArchive(arch, os)}`
}

export async function fetchBun(arch: Arch, cacheDir: string, os: NodeOs): Promise<string> {
  const name = bunArchive(arch, os)
  const root = join(cacheDir, 'bun', BUN_VERSION)
  const archive = join(root, name)
  const extracted = join(root, bunTarget(arch, os))
  await mkdir(root, { recursive: true })
  if (!existsSync(archive)) {
    const response = await fetch(bunUrl(arch, os))
    if (!response.ok) throw new Error(`downloading ${name}: HTTP ${String(response.status)}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    verifyChecksum(bytes, BUN_SHA256[os][arch], name)
    const partial = `${archive}.partial`
    await writeFile(partial, bytes)
    await rename(partial, archive)
  } else {
    verifyChecksum(await readFile(archive), BUN_SHA256[os][arch], name)
  }
  if (!existsSync(join(extracted, 'bun'))) {
    await rm(extracted, { recursive: true, force: true })
    run(['unzip', '-q', '-o', archive, '-d', root])
  }
  return join(extracted, 'bun')
}
