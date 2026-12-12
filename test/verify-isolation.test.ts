import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentSkillFolders, isolationEnv, isolationProblems, outside, scratchUserRegistry, seedSkillReview } from '../scripts/verify/isolation.ts'

const root = join(import.meta.dirname, '..')
const common = join(root, 'scripts', 'verify', 'common.sh')
const skillsDir = join(root, '.claude', 'skills')

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? filesUnder(path) : [path]
  })
}

const BASH_STARTS = [/\b(?:bun|npm) run (?:dev:server|dev|start|start:lan)(?![\w:-])/, /\bopen -n\b/, /\bMISHU_SHELL_HEADLESS=1\b/]
const BASH_HELPERS = /\bisolated_run\b|\bISOLATED_OPEN_ARGS\b/
const TS_STARTS = [/\bspawn(?:Sync)?\([^)]*apps\/server\/src\/main\.ts/, /\bcreateMishuServer\(/]
const TS_HELPERS = /\bisolationEnv\b/

function logicalLines(text: string): string[] {
  return text.replace(/\\\n\s*/g, ' ').split('\n').filter((line) => !/^\s*#/.test(line))
}

function bashStartsWithoutHelper(text: string): string[] {
  return logicalLines(text).filter((line) => BASH_STARTS.some((start) => start.test(line)) && !BASH_HELPERS.test(line))
}

const TS_CALL_SPAN = 500

function tsStartsWithoutHelper(text: string): string[] {
  return TS_STARTS.flatMap((start) =>
    [...text.matchAll(new RegExp(start, 'g'))].flatMap((match) => (TS_HELPERS.test(text.slice(match.index, match.index + TS_CALL_SPAN)) ? [] : [`${match[0]} is not given isolationEnv`])),
  )
}

describe('verify launches keep HOME writes inside their scratch folder', () => {
  const skills = readdirSync(skillsDir).filter((name) => name.startsWith('verify-mishu-'))
  const launchers = [...skills.flatMap((skill) => filesUnder(join(skillsDir, skill))), ...filesUnder(join(root, 'scripts', 'verify'))].filter(
    (file) => !file.endsWith('scripts/verify/common.sh') && !file.endsWith('scripts/verify/isolation.ts'),
  )

  it('finds the launch scripts it guards', () => {
    expect(launchers.filter((file) => file.endsWith('launch.sh')).length).toBeGreaterThanOrEqual(5)
  })

  it.each([
    'MISHU_DATA_DIR="$SCRATCH/data" MISHU_PORT="$PORT" bun run dev:server >"$EVID/server.log" 2>&1 &',
    'MISHU_PORT=$port MISHU_DATA_DIR=$dir/data bun run start >"$dir/dev.log" 2>&1 &',
    'MISHU_WEB_PORT=$port MISHU_PORT=$api MISHU_DATA_DIR=$d/data bun run dev >"$d/dev.log" 2>&1 &',
    'open -n "$APP" --env MISHU_DATA_DIR="$DATA" \\\n  --stdout "$o"',
    'MISHU_SHELL_HEADLESS=1 MISHU_DATA_DIR="$DATA" "$BIN" >out 2>&1 &',
  ])('flags a bash launch with no isolation helper: %s', (line) => {
    expect(bashStartsWithoutHelper(line)).toHaveLength(1)
  })

  it.each([
    'MISHU_DATA_DIR="$SCRATCH/data" MISHU_PORT="$PORT" isolated_run "$SCRATCH" bun run dev:server >"$EVID/server.log" 2>&1 &',
    'open -n "$APP" "${ISOLATED_OPEN_ARGS[@]}" --env MISHU_DATA_DIR="$DATA" \\\n  --stdout "$o"',
    'MISHU_WEB_PORT=$port bun run dev:web >"$dir/dev.log" 2>&1 &',
    '# bun run dev:server is started by launch.sh',
  ])('lets a safe bash line through: %s', (line) => {
    expect(bashStartsWithoutHelper(line)).toEqual([])
  })

  it('flags a TypeScript file that spawns the server with the process environment', () => {
    expect(tsStartsWithoutHelper("spawn('node', ['apps/server/src/main.ts'], { env: process.env })")).toHaveLength(1)
    expect(tsStartsWithoutHelper('await createMishuServer({ dataDir })')).toHaveLength(1)
    expect(tsStartsWithoutHelper("spawn('node', ['apps/server/src/main.ts'], { env: { ...process.env, ...isolationEnv(scratch) } })")).toEqual([])
    expect(tsStartsWithoutHelper(`const env = isolationEnv(s)\n${' '.repeat(600)}spawn('node', ['apps/server/src/main.ts'], { env: process.env })`)).toHaveLength(1)
  })

  it('starts every server and app through the isolation helper', () => {
    const found = launchers.flatMap((file) => {
      const text = readFileSync(file, 'utf8')
      if (file.endsWith('.sh')) return bashStartsWithoutHelper(text).map((line) => `${file}: ${line.trim()}`)
      if (file.endsWith('.ts')) return tsStartsWithoutHelper(text).map((problem) => `${file}: ${problem}`)
      return []
    })
    expect(found).toEqual([])
  })
})

describe('the isolation helper', () => {
  let scratch: string
  let data: string

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), 'mishu-isolation-'))
    data = join(scratch, 'data')
    mkdirSync(data)
  })

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true })
  })

  const isolated = (env: Record<string, string>) =>
    spawnSync('bash', ['-c', `. "${common}"\nisolated_run "$1" node -e 'console.log(JSON.stringify([process.env.HOME, process.env.CLAUDE_CONFIG_DIR]))'`, 'bash', scratch], {
      encoding: 'utf8',
      env: { ...process.env, MISHU_DATA_DIR: data, HOME: '/real/home', CLAUDE_CONFIG_DIR: '', MISHU_VERIFY_REAL_AGENTS: '', ...env },
    })

  it('runs the command with HOME and the agent config folders under the scratch folder', () => {
    const result = isolated({})
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toEqual([join(scratch, 'home'), join(scratch, 'home', '.claude')])
  })

  it('keeps the real HOME for a run that drives real agents, and still aims skill review at the scratch folders', () => {
    const result = isolated({ MISHU_VERIFY_REAL_AGENTS: '1' })
    expect(JSON.parse(result.stdout)).toEqual(['/real/home', ''])
    expect(JSON.parse(readFileSync(join(data, 'skill-review', 'settings.json'), 'utf8'))).toEqual({
      library: join(data, 'skills'),
      publishTo: [join(scratch, 'home', '.claude', 'skills'), join(scratch, 'home', '.agents', 'skills'), join(scratch, 'home', '.pi', 'agent', 'skills')],
      userRegistry: scratchUserRegistry(scratch),
    })
  })

  it('replaces folders that an earlier run left in a seeded settings file and keeps the other settings', () => {
    mkdirSync(join(data, 'skill-review'))
    seedSkillReview(data, '/some/earlier/run', {})
    const stale = JSON.parse(readFileSync(join(data, 'skill-review', 'settings.json'), 'utf8')) as Record<string, unknown>
    expect(stale['publishTo']).toEqual(agentSkillFolders('/some/earlier/run'))
    seedSkillReview(data, scratch, {})
    expect(JSON.parse(readFileSync(join(data, 'skill-review', 'settings.json'), 'utf8'))).toMatchObject({ publishTo: agentSkillFolders(scratch), library: join(data, 'skills'), userRegistry: scratchUserRegistry(scratch) })
  })

  it('refuses to start without a data dir', () => {
    const result = spawnSync('bash', ['-c', `. "${common}"\n(isolated_run "$1" true)`, 'bash', scratch], { encoding: 'utf8', env: { ...process.env, MISHU_DATA_DIR: '' } })
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('isolated_run needs MISHU_DATA_DIR')
  })

  it('names every HOME-derived folder an agent or a shell would write to', () => {
    expect(isolationEnv('/s')).toMatchObject({ HOME: '/s/home', CLAUDE_CONFIG_DIR: '/s/home/.claude', CODEX_HOME: '/s/home/.codex', PI_CODING_AGENT_DIR: '/s/home/.pi/agent', XDG_CONFIG_HOME: '/s/home/.config', ZDOTDIR: '/s/home' })
  })

  describe('outside', () => {
    it('flags a folder in the real home and a folder that only looks like it is inside', () => {
      expect(outside('/s', { a: '/Users/someone/.claude/skills', b: '/s/../etc', c: '/sx/home' })).toHaveLength(3)
    })

    it('accepts folders under the scratch folder', () => {
      expect(outside('/s', { a: '/s/data', b: '/s/home/.claude/skills' })).toEqual([])
    })

    it('flags a folder inside the scratch folder that is a link to somewhere else', () => {
      const elsewhere = mkdtempSync(join(tmpdir(), 'mishu-elsewhere-'))
      symlinkSync(elsewhere, join(scratch, 'link'))
      expect(lstatSync(join(scratch, 'link')).isSymbolicLink()).toBe(true)
      expect(outside(scratch, { link: join(scratch, 'link') })).toHaveLength(1)
      rmSync(elsewhere, { recursive: true })
    })
  })

  describe('check against a server', () => {
    const serve = async (settings: unknown, body: (url: string) => Promise<void>) => {
      const server = createServer((_request, response) => {
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ settings }))
      })
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      try {
        await body(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}`)
      } finally {
        server.close()
      }
    }

    it('passes when the library and every publish folder are in the scratch folder', async () => {
      await serve({ library: join(data, 'skills'), publishTo: agentSkillFolders(scratch) }, async (url) => {
        expect(await isolationProblems(url, scratch, data, {})).toEqual([])
      })
    })

    it('passes a registry path inside the scratch folder and fails the user registry of a server that kept the real HOME', async () => {
      await serve({ library: join(data, 'skills'), publishTo: agentSkillFolders(scratch), userRegistry: scratchUserRegistry(scratch) }, async (url) => {
        expect(await isolationProblems(url, scratch, data, {})).toEqual([])
      })
      await serve({ library: join(data, 'skills'), publishTo: agentSkillFolders(scratch), userRegistry: '/real/home/.claude/state/skill-provenance.json' }, async (url) => {
        expect(await isolationProblems(url, scratch, data, {})).toEqual([`skill-review userRegistry is /real/home/.claude/state/skill-provenance.json, outside the scratch folder ${scratch}`])
      })
    })

    it('fails on the default publish folders of a server that kept the real HOME', async () => {
      await serve({ library: join(data, 'skills'), publishTo: ['/real/home/.claude/skills', '/real/home/.agents/skills'] }, async (url) => {
        expect(await isolationProblems(url, scratch, data, {})).toEqual([
          `skill-review publishTo[0] is /real/home/.claude/skills, outside the scratch folder ${scratch}`,
          `skill-review publishTo[1] is /real/home/.agents/skills, outside the scratch folder ${scratch}`,
        ])
      })
    })

    it('fails when the data dir is outside the scratch folder', async () => {
      await serve({ library: '/elsewhere/skills', publishTo: [] }, async (url) => {
        expect(await isolationProblems(url, scratch, '/elsewhere', {})).toHaveLength(2)
      })
    })

    it('lets the real agent folders through only when the run asked for them by name', async () => {
      const env = { HOME: '/real/home', MISHU_VERIFY_REAL_FOLDERS: '1' }
      await serve({ library: join(data, 'skills'), publishTo: ['/real/home/.claude/skills', '/real/home/.agents/skills'] }, async (url) => {
        expect(await isolationProblems(url, scratch, data, env)).toEqual([])
        expect(await isolationProblems(url, scratch, data, { HOME: '/real/home' })).toHaveLength(2)
      })
    })
  })
})

describe('skill-folders.sh plants its probe skills', () => {
  const script = join(skillsDir, 'verify-mishu-skill-review', 'scripts', 'skill-folders.sh')
  let sandbox: string
  let realHome: string
  let base: string

  beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), 'mishu-skill-folders-'))
    realHome = join(sandbox, 'real-home')
    base = join(sandbox, 'base')
    mkdirSync(join(realHome, 'Library', 'Keychains'), { recursive: true })
    mkdirSync(join(realHome, '.codex'), { recursive: true })
    writeFileSync(join(realHome, '.codex', 'auth.json'), 'not a real login')
  })

  afterEach(() => {
    rmSync(sandbox, { recursive: true, force: true })
  })

  const run = (command: string, env: Record<string, string>) =>
    spawnSync('bash', [script, command], {
      encoding: 'utf8',
      env: { ...process.env, HOME: realHome, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', MISHU_VERIFY_REAL_FOLDERS: '', MISHU_SKILL_FOLDERS_BASE: base, MISHU_VERIFY_EVIDENCE_ROOT: join(sandbox, 'evidence'), ...env },
    })

  const probesUnder = (dir: string): string[] => (existsSync(dir) ? filesUnder(dir).filter((file) => file.includes('mishu-probe')) : [])

  it('puts every probe in a scratch HOME and leaves the real home without one', () => {
    const result = run('setup', {})
    expect(result.status).toBe(0)
    expect(probesUnder(realHome)).toEqual([])
    expect(readdirSync(join(base, 'home', '.claude', 'skills')).sort()).toEqual(['mishu-probe-link-claude', 'mishu-probe-user-claude'])
    expect(readdirSync(join(base, 'home', '.agents', 'skills')).sort()).toEqual(['mishu-probe-link-agents', 'mishu-probe-user-agents'])
    expect(readdirSync(join(base, 'home', '.codex', 'skills'))).toEqual(['mishu-probe-user-codexhome'])
  })

  it('links only the login files into the scratch HOME, and cleanup leaves the real ones', () => {
    run('setup', {})
    expect(readlinkSync(join(base, 'home', '.codex', 'auth.json'))).toBe(join(realHome, '.codex', 'auth.json'))
    expect(readlinkSync(join(base, 'home', 'Library', 'Keychains'))).toBe(join(realHome, 'Library', 'Keychains'))
    expect(readdirSync(join(base, 'home')).sort()).toEqual(['.agents', '.claude', '.codex', 'Library'])

    expect(run('cleanup', {}).status).toBe(0)
    expect(existsSync(base)).toBe(false)
    expect(readFileSync(join(realHome, '.codex', 'auth.json'), 'utf8')).toBe('not a real login')
    expect(existsSync(join(realHome, 'Library', 'Keychains'))).toBe(true)
  })

  it('writes into the real skill folders only when the run asks for them by name, and removes them again', () => {
    run('setup', { MISHU_VERIFY_REAL_FOLDERS: '1' })
    expect(readdirSync(join(realHome, '.claude', 'skills')).sort()).toEqual(['mishu-probe-link-claude', 'mishu-probe-user-claude'])
    expect(readdirSync(join(realHome, '.agents', 'skills')).sort()).toEqual(['mishu-probe-link-agents', 'mishu-probe-user-agents'])
    expect(readdirSync(join(realHome, '.codex', 'skills'))).toEqual(['mishu-probe-user-codexhome'])
    expect(existsSync(join(realHome, '.codex', 'auth.json'))).toBe(true)
    expect(existsSync(join(base, 'home'))).toBe(false)

    run('cleanup', { MISHU_VERIFY_REAL_FOLDERS: '1' })
    expect(probesUnder(realHome)).toEqual([])
    expect(readFileSync(join(realHome, '.codex', 'auth.json'), 'utf8')).toBe('not a real login')
  })
})
