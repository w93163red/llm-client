import { readFile, truncate } from 'node:fs/promises'

export async function readJsonlCuttingTornTail(path: string): Promise<string> {
  let bytes: Buffer
  try {
    bytes = await readFile(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return ''
    throw error
  }
  const end = bytes.lastIndexOf('\n') + 1
  if (end < bytes.length) await truncate(path, end)
  return bytes.toString('utf8', 0, end)
}
