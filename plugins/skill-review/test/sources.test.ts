import { chmod, lstat, mkdir, readFile, readlink, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assertPullOnly, Git } from '../src/git.ts'
import { SkillSources } from '../src/sources.ts'
import type { SkillSourcesOptions } from '../src/sources.ts'
import { git, makeUpstream, skillFile } from './git-fixture.ts'
import type { Upstream } from './git-fixture.ts'
import { removeDir, tempDir, writeText } from './helpers.ts'

const dirs: string[] = []
const running: SkillSources[] = []

afterEach(async () => {
  vi.useRealTimers()
  for (const sources of running.splice(0)) sources.stop()
  for (const dir of dirs.splice(0)) await removeDir(dir)
})

const FILES = {
  'skills/alpha/SKILL.md': skillFile('alpha', 'Alpha v1.'),
  'skills/alpha/notes.md': 'notes\n',
  'skills/beta/SKILL.md': skillFile('beta', 'Beta v1.'),
  'README.md': '# Skills\n',
}

interface Rig {
  readonly dir: string
  readonly library: string
  readonly root: string
  readonly upstream: Upstream
  readonly sources: SkillSources
  readonly changes: { count: number }
  make(overrides?: Partial<SkillSourcesOptions>): SkillSources
}

async function rig(files: Readonly<Record<string, string>> = FILES): Promise<Rig> {
  const dir = await tempDir()
  dirs.push(dir)
  const library = join(dir, 'data', 'skills')
  const root = join(dir, 'data', 'skill-sources')
  await mkdir(library, { recursive: true })
  const upstream = await makeUpstream(join(dir, 'remote'), files)
  const changes = { count: 0 }
  const make = (overrides: Partial<SkillSourcesOptions> = {}): SkillSources => {
    const made = new SkillSources({
      file: join(dir, 'data', 'skill-review', 'sources.json'),
      root,
      library: () => library,
      git: new Git({ env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } }),
      pathEnv: process.env['PATH'],
      clock: () => Date.parse('2026-11-13T12:00:00.000Z'),
      exclusive: (work) => work(),
      changed: () => {
        changes.count++
        return Promise.resolve()
      },
      onProblem: (message) => {
        throw new Error(message)
      },
      ...overrides,
    })
    running.push(made)
    return made
  }
  return { dir, library, root, upstream, sources: make(), changes, make }
}

const rowOf = async (r: Rig, name = 'upstream') => (await r.sources.list()).find((row) => row.name === name)

describe('adding a source', () => {
  it('clones it into the data folder and links every skill of its skills folder into the library', async () => {
    const r = await rig()

    const row = await r.sources.add({ url: r.upstream.bare, name: 'upstream' })

    const head = await git(join(r.root, 'upstream'), 'rev-parse', 'HEAD')
    expect(row).toMatchObject({
      name: 'upstream',
      url: r.upstream.bare,
      branch: null,
      subfolder: 'skills',
      checkedOut: 'main',
      commit: head,
      status: 'current',
      ahead: 0,
      behind: 0,
      lastFetchAt: '2026-11-13T12:00:00.000Z',
      error: null,
      syncing: false,
      skills: [
        { name: 'alpha', linked: true, conflict: null },
        { name: 'beta', linked: true, conflict: null },
      ],
      skipped: [],
    })
    expect(await readlink(join(r.library, 'alpha'))).toBe(await realpath(join(r.root, 'upstream', 'skills', 'alpha')))
    expect(await readFile(join(r.library, 'beta', 'SKILL.md'), 'utf8')).toBe(skillFile('beta', 'Beta v1.'))
    expect(r.changes.count).toBe(1)
  })

  it('names the source after the repository when none is given', async () => {
    const r = await rig()

    const row = await r.sources.add({ url: r.upstream.bare })

    expect(row.name).toBe('upstream')
  })

  it('follows the branch and the subfolder it is told to', async () => {
    const r = await rig({ ...FILES, 'pack/gamma/SKILL.md': skillFile('gamma') })
    await git(join(r.dir, 'remote', 'upstream-work'), 'checkout', '--quiet', '-b', 'stable')
    await git(join(r.dir, 'remote', 'upstream-work'), 'push', '--quiet', 'origin', 'stable')

    const row = await r.sources.add({ url: r.upstream.bare, branch: 'stable', subfolder: 'pack/' })

    expect(row).toMatchObject({ branch: 'stable', checkedOut: 'stable', subfolder: 'pack', skills: [{ name: 'gamma', linked: true }] })
    expect((await readdir(r.library)).sort()).toEqual(['gamma'])
  })

  it('refuses a URL with a token or a password in it, one that starts like an option, and a subfolder that leaves the repository', async () => {
    const r = await rig()

    await expect(r.sources.add({ url: 'https://ghp_secret@github.com/a/b.git' })).rejects.toThrow('Leave the password or token out of the URL')
    await expect(r.sources.add({ url: 'ssh://git:secret@github.com/a/b.git' })).rejects.toThrow('Leave the password or token out of the URL')
    await expect(r.sources.add({ url: '--upload-pack=touch /tmp/x' })).rejects.toThrow('is not a git URL')
    await expect(r.sources.add({ url: r.upstream.bare, subfolder: '../outside' })).rejects.toThrow('must be a folder inside the repository')
    await expect(r.sources.add({ url: r.upstream.bare, subfolder: '/etc' })).rejects.toThrow('must be a folder inside the repository')
    expect(await readdir(r.root).catch(() => [])).toEqual([])
  })

  it('accepts an ssh URL with the git user, which carries no secret', async () => {
    const r = await rig()

    await expect(r.sources.add({ url: 'ssh://git@127.0.0.1:1/nothing.git', name: 'unreachable' })).rejects.toThrow('could not clone')
    expect(await readdir(r.root).catch(() => [])).toEqual([])
  })

  it('refuses a second source of the same name and a clone that fails leaves nothing behind', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })

    await expect(r.sources.add({ url: r.upstream.bare })).rejects.toThrow('a source named upstream already exists')
    await expect(r.sources.add({ url: join(r.dir, 'no-such.git') })).rejects.toThrow('could not clone')
    expect(await readdir(r.root)).toEqual(['upstream'])
    expect((await r.sources.list()).map((row) => row.name)).toEqual(['upstream'])
  })

  it('stores no credential, only the URL, the branch and the folder, and keeps its own list across a restart', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare, branch: 'main', name: 'upstream' })

    const stored = JSON.parse(await readFile(join(r.dir, 'data', 'skill-review', 'sources.json'), 'utf8')) as unknown
    expect(stored).toEqual([{ name: 'upstream', url: r.upstream.bare, branch: 'main', subfolder: 'skills', lastFetch: { at: '2026-11-13T12:00:00.000Z', error: null } }])
    const again = r.make()
    await again.start(0)
    await again.idle()
    expect((await again.list()).map((row) => row.name)).toEqual(['upstream'])
  })
})

describe('syncing', () => {
  it('fast-forwards to the new commits: an edited skill, an added skill', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    const head = await r.upstream.commit({ 'skills/alpha/SKILL.md': skillFile('alpha', 'Alpha v2.'), 'skills/gamma/SKILL.md': skillFile('gamma') })

    const row = await r.sources.sync('upstream')

    expect(row).toMatchObject({ commit: head, status: 'current', behind: 0, skills: [{ name: 'alpha' }, { name: 'beta' }, { name: 'gamma', linked: true }] })
    expect(await readFile(join(r.library, 'alpha', 'SKILL.md'), 'utf8')).toBe(skillFile('alpha', 'Alpha v2.'))
    expect((await readdir(r.library)).sort()).toEqual(['alpha', 'beta', 'gamma'])
  })

  it('unlinks a skill that disappeared upstream and leaves the others', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    await r.upstream.commit({ 'skills/beta': null })

    const row = await r.sources.sync('upstream')

    expect(row.skills.map((s) => s.name)).toEqual(['alpha'])
    expect((await readdir(r.library)).sort()).toEqual(['alpha'])
  })

  it('takes a skill back when it reappears upstream', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    await r.upstream.commit({ 'skills/beta': null })
    await r.sources.sync('upstream')
    await r.upstream.commit({ 'skills/beta/SKILL.md': skillFile('beta', 'Beta v3.') })

    await r.sources.sync('upstream')

    expect(await readFile(join(r.library, 'beta', 'SKILL.md'), 'utf8')).toBe(skillFile('beta', 'Beta v3.'))
  })

  it('does not touch a clone that has local changes, and says so', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    const edited = join(r.root, 'upstream', 'skills', 'alpha', 'SKILL.md')
    await writeFile(edited, 'my own edit\n')
    const first = await git(join(r.root, 'upstream'), 'rev-parse', 'HEAD')
    await r.upstream.commit({ 'skills/alpha/SKILL.md': skillFile('alpha', 'Alpha v2.') })

    const row = await r.sources.sync('upstream')

    expect(row).toMatchObject({ status: 'dirty', behind: 1, commit: first, error: null })
    expect(await readFile(edited, 'utf8')).toBe('my own edit\n')
  })

  it('does not count an untracked file as a local change, so a skill that writes a cache never blocks the pull', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    await writeText(join(r.root, 'upstream', 'skills', 'alpha', 'scripts', '__pycache__', 'run.pyc'), 'x')
    const head = await r.upstream.commit({ 'skills/alpha/SKILL.md': skillFile('alpha', 'Alpha v2.') })

    const row = await r.sources.sync('upstream')

    expect(row).toMatchObject({ status: 'current', commit: head })
  })

  it('does not touch a clone that has diverged, and says so', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    const clone = join(r.root, 'upstream')
    await writeFile(join(clone, 'skills', 'alpha', 'notes.md'), 'local commit\n')
    await git(clone, '-c', 'user.name=me', '-c', 'user.email=me@example.test', 'commit', '--quiet', '-am', 'local')
    const local = await git(clone, 'rev-parse', 'HEAD')
    await r.upstream.commit({ 'skills/beta/SKILL.md': skillFile('beta', 'Beta v2.') })

    const row = await r.sources.sync('upstream')

    expect(row).toMatchObject({ status: 'diverged', ahead: 1, behind: 1, commit: local, error: null })
    expect(await readFile(join(r.library, 'beta', 'SKILL.md'), 'utf8')).toBe(skillFile('beta', 'Beta v1.'))
  })

  it('reports local commits with nothing new upstream as ahead', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    const clone = join(r.root, 'upstream')
    await writeFile(join(clone, 'skills', 'alpha', 'notes.md'), 'local commit\n')
    await git(clone, '-c', 'user.name=me', '-c', 'user.email=me@example.test', 'commit', '--quiet', '-am', 'local')

    expect(await r.sources.sync('upstream')).toMatchObject({ status: 'ahead', ahead: 1, behind: 0 })
  })

  it('resets a dirty clone to the remote after the user confirms, and then pulls normally', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    const clone = join(r.root, 'upstream')
    await writeFile(join(clone, 'skills', 'alpha', 'SKILL.md'), 'my own edit\n')
    await writeText(join(clone, 'skills', 'alpha', 'stray.md'), 'untracked\n')
    const head = await r.upstream.commit({ 'skills/alpha/SKILL.md': skillFile('alpha', 'Alpha v2.') })
    await r.sources.sync('upstream')

    const row = await r.sources.reset('upstream')

    expect(row).toMatchObject({ status: 'current', commit: head, error: null })
    expect(await readFile(join(clone, 'skills', 'alpha', 'SKILL.md'), 'utf8')).toBe(skillFile('alpha', 'Alpha v2.'))
    expect(await stat(join(clone, 'skills', 'alpha', 'stray.md')).catch(() => null)).toBeNull()
  })

  it('resets a diverged clone to the remote', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    const clone = join(r.root, 'upstream')
    await writeFile(join(clone, 'skills', 'alpha', 'notes.md'), 'local commit\n')
    await git(clone, '-c', 'user.name=me', '-c', 'user.email=me@example.test', 'commit', '--quiet', '-am', 'local')
    const head = await r.upstream.commit({ 'skills/beta/SKILL.md': skillFile('beta', 'Beta v2.') })

    expect(await r.sources.reset('upstream')).toMatchObject({ status: 'current', ahead: 0, behind: 0, commit: head })
  })

  it('records a failed fetch, keeps the skills linked and clears the error at the next good sync', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    await rm(r.upstream.bare, { recursive: true })

    const failed = await r.sources.sync('upstream')

    expect(failed.error).toMatch(/upstream\.git/)
    expect(failed).toMatchObject({ status: 'current', skills: [{ linked: true }, { linked: true }] })
    expect((await readdir(r.library)).sort()).toEqual(['alpha', 'beta'])
  })

  it('clones again when the user deleted the clone folder', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    await rm(join(r.root, 'upstream'), { recursive: true })
    expect(await rowOf(r)).toMatchObject({ status: 'missing', commit: null })

    const row = await r.sources.sync('upstream')

    expect(row).toMatchObject({ status: 'current', error: null, skills: [{ linked: true }, { linked: true }] })
  })

  it('syncs every source at startup', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    const head = await r.upstream.commit({ 'skills/alpha/SKILL.md': skillFile('alpha', 'Alpha v2.') })
    const restarted = r.make()

    await restarted.start(0)
    await restarted.idle()

    expect((await restarted.list())[0]).toMatchObject({ commit: head, status: 'current' })
  })

  it('syncs again every N hours and stops when it is told to', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    r.sources.schedule(2)
    const second = await r.upstream.commit({ 'skills/alpha/SKILL.md': skillFile('alpha', 'Alpha v2.') })

    await vi.advanceTimersByTimeAsync(2 * 3_600_000 - 1)
    await r.sources.idle()
    expect((await rowOf(r))?.commit).not.toBe(second)
    await vi.advanceTimersByTimeAsync(1)
    await r.sources.idle()
    expect((await rowOf(r))?.commit).toBe(second)

    const third = await r.upstream.commit({ 'skills/alpha/SKILL.md': skillFile('alpha', 'Alpha v3.') })
    await vi.advanceTimersByTimeAsync(2 * 3_600_000)
    await r.sources.idle()
    expect((await rowOf(r))?.commit).toBe(third)

    r.sources.schedule(0)
    await r.upstream.commit({ 'skills/alpha/SKILL.md': skillFile('alpha', 'Alpha v4.') })
    await vi.advanceTimersByTimeAsync(10 * 3_600_000)
    await r.sources.idle()
    expect((await rowOf(r))?.commit).toBe(third)
  })
})

describe('conflicts', () => {
  it('leaves a skill the user already has alone and shows the clash', async () => {
    const r = await rig()
    await writeText(join(r.library, 'alpha', 'SKILL.md'), skillFile('alpha', 'Mine.'))

    const row = await r.sources.add({ url: r.upstream.bare })

    expect(row.skills).toEqual([
      { name: 'alpha', linked: false, conflict: 'alpha is already a skill in your library' },
      { name: 'beta', linked: true, conflict: null },
    ])
    expect(await readFile(join(r.library, 'alpha', 'SKILL.md'), 'utf8')).toBe(skillFile('alpha', 'Mine.'))
    expect((await lstat(join(r.library, 'alpha'))).isSymbolicLink()).toBe(false)
  })

  it('leaves a skill the user adopted from another folder alone', async () => {
    const r = await rig()
    const elsewhere = join(r.dir, 'zcode', 'alpha')
    await writeText(join(elsewhere, 'SKILL.md'), skillFile('alpha', 'Mine.'))
    await symlink(await realpath(elsewhere), join(r.library, 'alpha'))

    const row = await r.sources.add({ url: r.upstream.bare })

    expect(row.skills[0]).toEqual({ name: 'alpha', linked: false, conflict: `alpha is already adopted from ${await realpath(elsewhere)}` })
    expect(await readlink(join(r.library, 'alpha'))).toBe(await realpath(elsewhere))
  })

  it('names the other source when two sources carry the same skill', async () => {
    const r = await rig()
    const second = await makeUpstream(join(r.dir, 'remote-two'), { 'skills/alpha/SKILL.md': skillFile('alpha', 'Other alpha.') })
    await r.sources.add({ url: r.upstream.bare })

    const row = await r.sources.add({ url: second.bare, name: 'second' })

    expect(row.skills).toEqual([{ name: 'alpha', linked: false, conflict: 'alpha also comes from the source upstream' }])
  })

  it('links the skill once the user removes the clash and the source syncs again', async () => {
    const r = await rig()
    await writeText(join(r.library, 'alpha', 'SKILL.md'), skillFile('alpha', 'Mine.'))
    await r.sources.add({ url: r.upstream.bare })
    await rm(join(r.library, 'alpha'), { recursive: true })

    const row = await r.sources.sync('upstream')

    expect(row.skills[0]).toEqual({ name: 'alpha', linked: true, conflict: null })
  })

  it('skips a folder whose name is not a skill name and a skill folder that is a link out of the repository', async () => {
    const r = await rig({ ...FILES, 'skills/Not_A_Name/SKILL.md': skillFile('x'), 'skills/notes/README.md': 'no skill here\n' })
    const clone = join(r.root, 'upstream')
    const outside = join(r.dir, 'outside-skill')
    await writeText(join(outside, 'SKILL.md'), skillFile('sneaky'))
    await r.sources.add({ url: r.upstream.bare })
    await symlink(outside, join(clone, 'skills', 'sneaky'))

    const row = await rowOf(r)

    expect(row?.skills.map((s) => s.name)).toEqual(['alpha', 'beta'])
    expect(row?.skipped).toEqual([
      { folder: 'Not_A_Name', why: 'the folder name is not a skill name (lowercase letters, digits and hyphens)' },
      { folder: 'sneaky', why: 'it points outside the repository' },
    ])
    expect((await readdir(r.library)).sort()).toEqual(['alpha', 'beta'])
  })

  it('says when the repository has no skills folder', async () => {
    const r = await rig({ 'README.md': 'nothing\n' })

    const row = await r.sources.add({ url: r.upstream.bare })

    expect(row).toMatchObject({ skills: [], error: 'The repository has no skills/ folder.' })
  })
})

describe('removing', () => {
  it('unlinks the skills and deletes the clone, and nothing else', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    const mine = join(r.dir, 'zcode', 'paper-writing')
    await writeText(join(mine, 'SKILL.md'), skillFile('paper-writing'))
    await symlink(await realpath(mine), join(r.library, 'paper-writing'))
    await writeText(join(r.library, 'own', 'SKILL.md'), skillFile('own'))
    await writeText(join(r.root, 'not-a-source', 'keep.txt'), 'keep')
    await writeText(join(r.dir, 'data', 'next-to-sources.txt'), 'keep')

    await r.sources.remove('upstream')

    expect((await readdir(r.library)).sort()).toEqual(['own', 'paper-writing'])
    expect((await readdir(r.root)).sort()).toEqual(['not-a-source'])
    expect(await readFile(join(r.root, 'not-a-source', 'keep.txt'), 'utf8')).toBe('keep')
    expect(await readFile(join(r.dir, 'data', 'next-to-sources.txt'), 'utf8')).toBe('keep')
    expect(await readFile(join(mine, 'SKILL.md'), 'utf8')).toBe(skillFile('paper-writing'))
    expect(await r.sources.list()).toEqual([])
    expect(JSON.parse(await readFile(join(r.dir, 'data', 'skill-review', 'sources.json'), 'utf8'))).toEqual([])
  })

  it('refuses a source that does not exist', async () => {
    const r = await rig()

    await expect(r.sources.remove('nope')).rejects.toThrow('no skill source nope')
    await expect(r.sources.sync('nope')).rejects.toThrow('no skill source nope')
  })
})

describe('pull only', () => {
  it('lets only pull-side git commands through, and never push or commit', () => {
    for (const args of [['push'], ['push', 'origin', 'HEAD'], ['commit', '-am', 'x'], ['pull'], ['merge', 'origin/main'], ['reset', '--mixed', 'HEAD'], ['checkout', 'main'], ['config', 'user.name', 'x'], ['clean', '-fdx'], ['fetch', 'origin', '+refs/*:refs/*'], ['remote', 'set-url', 'origin', 'x'], ['add', '-A'], ['tag', 'x'], []]) {
      expect(() => { assertPullOnly(args) }, args.join(' ')).toThrow('only ever pulled')
    }
    for (const args of [['fetch', '--quiet', 'origin'], ['merge', '--ff-only', 'origin/main'], ['reset', '--hard', 'origin/main'], ['clean', '-fd'], ['status', '--porcelain', '--untracked-files=no']]) {
      expect(() => { assertPullOnly(args) }, args.join(' ')).not.toThrow()
    }
  })

  it('runs only allowed subcommands through a whole lifecycle: add, sync, a fast-forward, a reset and a removal', async () => {
    const r = await rig()
    const log = join(r.dir, 'git-calls.log')
    const wrapper = join(r.dir, 'git-recorder.sh')
    await writeFile(wrapper, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec git "$@"\n`)
    await chmod(wrapper, 0o755)
    const recorded = r.make({ git: new Git({ binary: wrapper, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } }) })

    await recorded.add({ url: r.upstream.bare })
    await r.upstream.commit({ 'skills/alpha/SKILL.md': skillFile('alpha', 'Alpha v2.') })
    await recorded.sync('upstream')
    await writeFile(join(r.root, 'upstream', 'skills', 'alpha', 'SKILL.md'), 'edited\n')
    await recorded.sync('upstream')
    await recorded.reset('upstream')
    await recorded.remove('upstream')

    const calls = (await readFile(log, 'utf8')).trim().split('\n')
    const subcommands = new Set(calls.map((call) => call.split(' ').filter((part, i, all) => part !== '-c' && all[i - 1] !== '-c')[0]))
    expect([...subcommands].sort()).toEqual(['clone', 'config', 'fetch', 'merge', 'reset', 'rev-list', 'rev-parse', 'status', 'symbolic-ref', 'clean'].sort())
    expect(calls.filter((call) => call.startsWith('merge'))).toEqual(['merge --ff-only origin/main'])
  })

  it('gives the clone a push address that cannot work, so even the user typing git push there gets nowhere', async () => {
    const r = await rig()
    await r.sources.add({ url: r.upstream.bare })
    const clone = join(r.root, 'upstream')
    await writeFile(join(clone, 'skills', 'alpha', 'notes.md'), 'a local commit\n')
    await git(clone, '-c', 'user.name=me', '-c', 'user.email=me@example.test', 'commit', '--quiet', '-am', 'local')
    const before = await git(r.upstream.bare, 'rev-parse', 'main')

    await expect(git(clone, 'push', 'origin', 'HEAD:main')).rejects.toThrow()

    expect(await git(r.upstream.bare, 'rev-parse', 'main')).toBe(before)
  })
})

describe('requirements', () => {
  it('reads what the README, SKILL.md commands and frontmatter name, and shows which tools are missing on PATH', async () => {
    const r = await rig({
      'README.md': '# Pack\n\n## Requirements\n\n- Claude Code\n- Python 3 and [uv](https://docs.astral.sh/uv/).\n- A TeX distribution with `latexmk`\n\n## Usage\n\nUse curl to fetch things.\n',
      'skills/alpha/SKILL.md': '---\nname: alpha\ndescription: Alpha.\nrequires: [pandoc, jq]\n---\nRun `uv run --project <skill> scripts/a.py`.\n',
      'skills/beta/SKILL.md': '---\nname: beta\ndescription: Beta.\n---\nNo tools here, just a git word in prose.\n\n```sh\nffmpeg -i a.mp4 b.mp3\n```\n',
    })
    const bin = join(r.dir, 'bin')
    await mkdir(bin)
    for (const tool of ['uv', 'pandoc']) {
      await writeFile(join(bin, tool), '#!/bin/sh\n')
      await chmod(join(bin, tool), 0o755)
    }
    await writeFile(join(bin, 'jq'), 'not executable')
    const sources = r.make({ pathEnv: bin })

    const row = await sources.add({ url: r.upstream.bare })

    expect(row.requirements).toEqual([
      { tool: 'ffmpeg', found: false, path: null, needs: ['beta'] },
      { tool: 'jq', found: false, path: null, needs: ['alpha'] },
      { tool: 'latexmk', found: false, path: null, needs: ['alpha', 'beta'] },
      { tool: 'pandoc', found: true, path: join(bin, 'pandoc'), needs: ['alpha'] },
      { tool: 'python', found: false, path: null, needs: ['alpha', 'beta'] },
      { tool: 'uv', found: true, path: join(bin, 'uv'), needs: ['alpha', 'beta'] },
    ])
  })
})
