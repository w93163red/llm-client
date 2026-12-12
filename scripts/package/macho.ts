import { closeSync, openSync, readSync } from 'node:fs'
import { chmod, lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const MACHO_MAGICS: ReadonlySet<string> = new Set(['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca'])
const ELF_MAGICS: ReadonlySet<string> = new Set(['7f454c46'])

function hasMagic(path: string, magics: ReadonlySet<string>): boolean {
  const fd = openSync(path, 'r')
  try {
    const head = Buffer.alloc(4)
    return readSync(fd, head, 0, 4, 0) === 4 && magics.has(head.toString('hex'))
  } finally {
    closeSync(fd)
  }
}

async function findByMagic(root: string, magics: ReadonlySet<string>): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) found.push(...(await findByMagic(path, magics)))
    else if (entry.isFile() && (await lstat(path)).size >= 4 && hasMagic(path, magics)) found.push(path)
  }
  return found
}

export const findMachO = (root: string): Promise<string[]> => findByMagic(root, MACHO_MAGICS)

export const findElf = (root: string): Promise<string[]> => findByMagic(root, ELF_MAGICS)

// node-pty issue 919: a package tarball can ship a helper without the execute bit.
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
