import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

export const HOME_DIR = 'home'

export function isolationEnv(scratch: string): Record<string, string> {
  const home = join(scratch, HOME_DIR)
  return {
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    CODEX_HOME: join(home, '.codex'),
    PI_CODING_AGENT_DIR: join(home, '.pi', 'agent'),
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_CACHE_HOME: join(home, '.cache'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
    ZDOTDIR: home,
    npm_config_logs_max: '0',
  }
}

export const scratchUserRegistry = (scratch: string): string => join(scratch, HOME_DIR, '.claude', 'state', 'skill-provenance.json')

export const agentSkillFolders = (scratch: string): string[] => [join(scratch, HOME_DIR, '.claude', 'skills'), join(scratch, HOME_DIR, '.agents', 'skills'), join(scratch, HOME_DIR, '.pi', 'agent', 'skills')]

const realFolders = (env: NodeJS.ProcessEnv): string[] => {
  const home = env['HOME'] ?? homedir()
  return [join(env['CLAUDE_CONFIG_DIR'] ?? join(home, '.claude'), 'skills'), join(home, '.agents', 'skills'), join(env['PI_CODING_AGENT_DIR'] || join(home, '.pi', 'agent'), 'skills')]
}

const wantsRealFolders = (env: NodeJS.ProcessEnv): boolean => env['MISHU_VERIFY_REAL_FOLDERS'] === '1'

export function seedSkillReview(dataDir: string, scratch: string, env: NodeJS.ProcessEnv = process.env): void {
  const path = join(dataDir, 'skill-review', 'settings.json')
  let stored: Record<string, unknown>
  try {
    stored = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  } catch {
    stored = {}
  }
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify({ ...stored, library: join(dataDir, 'skills'), publishTo: wantsRealFolders(env) ? realFolders(env) : agentSkillFolders(scratch), userRegistry: scratchUserRegistry(scratch) }, null, 2))
}

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export function outside(scratch: string, paths: Readonly<Record<string, string>>): string[] {
  const root = resolve(scratch)
  const realRoot = existsSync(root) ? realpathSync(root) : root
  return Object.entries(paths).flatMap(([label, path]) => {
    const absolute = resolve(path)
    if (!inside(root, absolute)) return [`${label} is ${path}, outside the scratch folder ${scratch}`]
    if (existsSync(absolute) && !inside(realRoot, realpathSync(absolute))) return [`${label} is ${path}, which resolves to ${realpathSync(absolute)}, outside the scratch folder ${scratch}`]
    return []
  })
}

interface SettingsBody {
  readonly settings?: { readonly library?: string; readonly publishTo?: readonly string[]; readonly userRegistry?: string | null }
}

export async function isolationProblems(url: string, scratch: string, dataDir: string, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const paths: Record<string, string> = { 'the data dir': dataDir }
  const response = await fetch(`${url}/api/skill-review/settings`)
  if (response.ok) {
    const { settings } = (await response.json()) as SettingsBody
    if (settings?.library !== undefined) paths['skill-review library'] = settings.library
    if (typeof settings?.userRegistry === 'string') paths['skill-review userRegistry'] = settings.userRegistry
    const allowed = wantsRealFolders(env) ? realFolders(env) : []
    settings?.publishTo?.forEach((folder, index) => {
      if (!allowed.includes(folder)) paths[`skill-review publishTo[${String(index)}]`] = folder
    })
  }
  return outside(scratch, paths)
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'env' && args.length === 1) {
    for (const [key, value] of Object.entries(isolationEnv(args[0] ?? ''))) console.log(`${key}=${value}`)
  } else if (command === 'seed' && args.length === 2) {
    seedSkillReview(args[0] ?? '', args[1] ?? '')
  } else if (command === 'check' && args.length === 3) {
    const problems = await isolationProblems(args[0] ?? '', args[1] ?? '', args[2] ?? '')
    for (const problem of problems) console.error(problem)
    process.exit(problems.length === 0 ? 0 : 1)
  } else {
    console.error('usage: isolation.ts env <scratch> | seed <data-dir> <scratch> | check <server-url> <scratch> <data-dir>')
    process.exit(2)
  }
}
