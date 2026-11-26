import { spawnSync } from 'node:child_process'

export interface BuildVersion {
  short: string
  bundle: string
  deb: string
  file: string
}

const RELEASE = /^v?(\d+)\.(\d+)\.(\d+)$/
const DESCRIBE = /^v(\d+)\.(\d+)\.(\d+)-(\d+)-g([0-9a-f]+)(-dirty)?$/

function exact(release: string): BuildVersion {
  return { short: release, bundle: release, deb: release, file: release }
}

const FIXES = 'fetch the tags (git fetch --tags) or set MISHU_VERSION to x.y.z'

export function versionFrom(describe: string, commitCount: number): BuildVersion {
  const match = DESCRIBE.exec(describe.trim())
  if (match === null) throw new Error(`git describe gave "${describe.trim()}", not v<x.y.z>-<n>-g<sha>: ${FIXES}`)
  const [, major, minor, patch, ahead, sha, dirty] = match
  if (ahead === '0' && dirty === undefined) return exact(`${String(major)}.${String(minor)}.${String(patch)}`)
  const next = `${String(major)}.${String(minor)}.${String(Number(patch) + 1)}`
  const dev = `dev${String(ahead)}`
  return {
    short: next,
    bundle: String(commitCount),
    deb: `${next}~${dev}+g${String(sha)}${dirty === undefined ? '' : '.dirty'}`,
    file: `${next}-${dev}${dirty === undefined ? '' : '-dirty'}`,
  }
}

function git(args: readonly string[], cwd: string): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${FIXES}`)
  return result.stdout
}

export function buildVersion(env: NodeJS.ProcessEnv, cwd: string): BuildVersion {
  const override = env['MISHU_VERSION']
  if (override !== undefined && override !== '') {
    const match = RELEASE.exec(override)
    if (match === null) throw new Error(`MISHU_VERSION must be x.y.z, got "${override}"`)
    return exact(`${String(match[1])}.${String(match[2])}.${String(match[3])}`)
  }
  const describe = git(['describe', '--tags', '--match', 'v[0-9]*', '--long', '--dirty'], cwd)
  return versionFrom(describe, Number(git(['rev-list', '--count', 'HEAD'], cwd)))
}
