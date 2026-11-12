import { closeSync, openSync, readSync } from 'node:fs'
import { chmod, lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const MAGICS = new Set(['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca'])

export function isMachO(path: string): boolean {
  const fd = openSync(path, 'r')
  try {
    const head = Buffer.alloc(4)
    return readSync(fd, head, 0, 4, 0) === 4 && MAGICS.has(head.toString('hex'))
  } finally {
    closeSync(fd)
  }
}

// Walks by file content, not by name, so a native addon or helper added by any dependency is found.
export async function findMachO(root: string): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) found.push(...(await findMachO(path)))
    else if (entry.isFile() && (await lstat(path)).size >= 4 && isMachO(path)) found.push(path)
  }
  return found
}

// An npm tarball can ship a helper without the execute bit (node-pty issue 919); a Mach-O that is not a .node or .dylib is meant to be run.
export async function makeHelpersExecutable(machos: readonly string[]): Promise<string[]> {
  const fixed: string[] = []
  for (const path of machos) {
    if (/\.(node|dylib|so)$/.test(path)) continue
    const mode = (await lstat(path)).mode
    if ((mode & 0o111) === 0o111) continue
    await chmod(path, mode | 0o755)
    fixed.push(path)
  }
  return fixed
}
