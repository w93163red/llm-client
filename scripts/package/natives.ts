import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { findMachO } from './macho.ts'

interface Manifest {
  readonly name?: string
  readonly version?: string
  readonly dependencies?: Record<string, string>
  readonly optionalDependencies?: Record<string, string>
}

export interface PackageNode {
  readonly name: string
  readonly version: string
  readonly dir: string
  readonly workspace: boolean
  readonly deps: readonly string[]
}

function readManifest(dir: string): Manifest {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest
}

// Production closure of one workspace, resolved the way Node would from the repo root. Optional deps count when they are installed.
export function productionClosure(repo: string, entryDir: string): Map<string, PackageNode> {
  const nodes = new Map<string, PackageNode>()
  const visit = (name: string, dir: string): void => {
    if (nodes.has(name)) return
    const manifest = readManifest(dir)
    const real = realpathSync(dir)
    const deps = [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.optionalDependencies ?? {})]
    nodes.set(name, { name, version: manifest.version ?? '0.0.0', dir: real, workspace: !real.includes('/node_modules/'), deps })
    for (const dep of deps) {
      const depDir = join(repo, 'node_modules', dep)
      if (existsSync(join(depDir, 'package.json'))) visit(dep, depDir)
    }
  }
  const entry = readManifest(entryDir)
  visit(entry.name ?? 'entry', entryDir)
  return nodes
}

export interface NativeReport {
  readonly externals: readonly string[]
  readonly roots: readonly string[]
}

// A package must stay out of the bundle when it holds a Mach-O, or depends on one that does (a JS loader that picks a per-platform package by name).
// `roots` are the externals no other external depends on; `npm install` of the roots pulls the rest for the target arch.
export async function nativeReport(closure: ReadonlyMap<string, PackageNode>): Promise<NativeReport> {
  const native = new Set<string>()
  for (const node of closure.values()) {
    if (!node.workspace && (await findMachO(node.dir)).length > 0) native.add(node.name)
  }
  const external = new Set(native)
  for (let grew = true; grew; ) {
    grew = false
    for (const node of closure.values()) {
      if (!external.has(node.name) && !node.workspace && node.deps.some((dep) => external.has(dep))) {
        external.add(node.name)
        grew = true
      }
    }
  }
  const dependedOn = new Set([...closure.values()].filter((node) => external.has(node.name)).flatMap((node) => node.deps))
  const roots = [...external].filter((name) => !dependedOn.has(name))
  return { externals: [...external].sort(), roots: roots.sort() }
}
