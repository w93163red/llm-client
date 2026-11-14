import { chmod, cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const FIXTURE_PAPERS = join(import.meta.dirname, 'fixtures', 'papers')

export async function scratch(): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), 'mishu-writing-')))
}

export async function remove(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

export async function copyPaper(name: string, into: string): Promise<string> {
  const target = join(into, name)
  await cp(join(FIXTURE_PAPERS, name), target, { recursive: true })
  return target
}

export async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true })
    await writeFile(join(root, path), content)
  }
}

export async function fakeLatexmk(binDir: string, body: string): Promise<string> {
  await mkdir(binDir, { recursive: true })
  const path = join(binDir, 'latexmk')
  await writeFile(path, `#!/bin/sh\n${body}\n`)
  await chmod(path, 0o755)
  return path
}

export async function waitFor<T>(read: () => Promise<T | undefined> | T | undefined, what: string, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}
