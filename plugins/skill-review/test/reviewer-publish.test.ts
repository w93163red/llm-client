import { chmod, mkdir, readFile, readlink, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { AgentsService } from '@mishu/acp-runtime'
import { afterEach, describe, expect, it } from 'vitest'
import { Reviewer } from '../src/reviewer.ts'
import { removeDir, startRig, waitFor, writeText } from './helpers.ts'
import type { Rig } from './helpers.ts'

const rigs: Rig[] = []
const reviewers: Reviewer[] = []
const locked: string[] = []

afterEach(async () => {
  for (const reviewer of reviewers.splice(0)) reviewer.close()
  for (const dir of locked.splice(0)) await chmod(dir, 0o755)
  for (const rig of rigs.splice(0)) {
    await rig.stop()
    await removeDir(rig.dir)
  }
})

async function setup(publishTo: (rig: Rig) => string[]) {
  const rig = await startRig()
  rigs.push(rig)
  const lib = join(rig.dir, 'own-library')
  await writeText(join(lib, 'alpha', 'SKILL.md'), '---\nname: alpha\n---\nbody\n')
  await writeText(join(lib, 'beta', 'SKILL.md'), '---\nname: beta\n---\nbody\n')
  return reviewerFor(rig, lib, publishTo(rig))
}

async function setupWithFileLibrary(publishTo: (rig: Rig) => string[]) {
  const rig = await startRig()
  rigs.push(rig)
  const lib = join(rig.dir, 'own-library')
  await writeText(lib, 'a file')
  return reviewerFor(rig, lib, publishTo(rig))
}

function reviewerFor(rig: Rig, lib: string, publishTo: string[]) {
  const agents = rig.host.service(AgentsService)
  if (!agents) throw new Error('no agents service')
  const problems: string[] = []
  const reviewer = new Reviewer({
    sessions: rig.sessions,
    agents,
    dir: join(rig.dir, 'own-reviewer'),
    settings: { ...rig.review.settings(), library: lib, publishTo },
    idleFallbackMs: 60_000,
    onProblem: (message) => problems.push(message),
  })
  reviewers.push(reviewer)
  return { rig, reviewer, problems }
}

describe('Reviewer publishing', () => {
  it('runs publishes that are asked for at the same time one after another, so no link is created twice', async () => {
    const { rig, reviewer, problems } = await setup((r) => [join(r.dir, 'one'), join(r.dir, 'two')])
    await reviewer.start()

    await Promise.all(Array.from({ length: 6 }, (_, i) => reviewer.update({ threshold: 2 + i })))

    expect(problems).toEqual([])
    for (const folder of ['one', 'two']) expect(await readlink(join(rig.dir, folder, 'alpha'))).toBe(join(rig.dir, 'own-library', 'alpha'))
  })

  it('reports a folder it cannot write to through the problem hook and keeps publishing to the next ask', async () => {
    const { rig, reviewer, problems } = await setup((r) => [join(r.dir, 'sealed', 'skills'), join(r.dir, 'open')])
    await mkdir(join(rig.dir, 'sealed'))
    await chmod(join(rig.dir, 'sealed'), 0o500)
    locked.push(join(rig.dir, 'sealed'))

    await reviewer.start()

    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(`could not link skills into ${join(rig.dir, 'sealed', 'skills')}`)
    expect(await readlink(join(rig.dir, 'open', 'alpha'))).toBe(join(rig.dir, 'own-library', 'alpha'))

    await chmod(join(rig.dir, 'sealed'), 0o755)
    await reviewer.update({ threshold: 3 })

    expect(problems).toHaveLength(1)
    expect(await readlink(join(rig.dir, 'sealed', 'skills', 'beta'))).toBe(join(rig.dir, 'own-library', 'beta'))
  })

  it('hands a failed settings write to the caller only, and keeps serving later publishes', async () => {
    const { rig, reviewer, problems } = await setup((r) => [join(r.dir, 'open')])
    await reviewer.start()
    await rm(join(rig.dir, 'own-reviewer'), { recursive: true, force: true })
    await writeText(join(rig.dir, 'own-reviewer'), 'a file')

    await expect(reviewer.update({ threshold: 4 })).rejects.toThrow()

    expect(problems).toEqual([])
    await rm(join(rig.dir, 'own-reviewer'))
    await writeText(join(rig.dir, 'own-library', 'gamma', 'SKILL.md'), '---\nname: gamma\n---\nbody\n')
    await reviewer.update({ threshold: 5 })

    expect(problems).toEqual([])
    expect(await readlink(join(rig.dir, 'open', 'gamma'))).toBe(join(rig.dir, 'own-library', 'gamma'))
  })

  it('hands a failed provenance write to the caller and keeps serving the next one', async () => {
    const { rig, reviewer, problems } = await setup((r) => [join(r.dir, 'open')])
    await reviewer.start()
    await rm(join(rig.dir, 'own-reviewer'), { recursive: true, force: true })
    await writeText(join(rig.dir, 'own-reviewer'), 'a file')

    await expect(reviewer.setAutoUpdate('alpha', true)).rejects.toThrow()
    await rm(join(rig.dir, 'own-reviewer'))

    expect(await reviewer.setAutoUpdate('alpha', true)).toMatchObject({ name: 'alpha', autoUpdate: true })
    expect(problems).toEqual([])
  })

  it('reports a review log it cannot write through the problem hook instead of crashing the review', async () => {
    const { rig, reviewer, problems } = await setup((r) => [join(r.dir, 'open')])
    await rig.review.update({ enabled: false })
    await mkdir(join(rig.dir, 'own-reviewer', 'log.json'), { recursive: true })
    await reviewer.start()
    await reviewer.update({ threshold: 2, enabled: true })
    const id = (await rig.sessions.create({ agent: 'fake', cwd: '/work' })).id

    await (await rig.sessions.prompt(id, 'tools 3')).done

    await waitFor(() => problems.length > 0, 'the log write problem')
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/could not write log.json: /)
  })

  it('writes provenance.json one write after another, so concurrent switches never collide on the temporary file', async () => {
    const { rig, reviewer } = await setup((r) => [join(r.dir, 'open')])
    await reviewer.start()

    await Promise.all(Array.from({ length: 8 }, (_, i) => reviewer.setAutoUpdate(i % 2 === 0 ? 'alpha' : 'beta', true)))

    expect(JSON.parse(await readFile(join(rig.dir, 'own-reviewer', 'provenance.json'), 'utf8'))).toMatchObject({ alpha: { autoUpdate: true }, beta: { autoUpdate: true } })
  })

  it('reports a library it cannot read through the problem hook instead of failing start', async () => {
    const { reviewer, problems } = await setupWithFileLibrary((r) => [join(r.dir, 'open')])

    await reviewer.start()

    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/could not read .*own-library: /)
  })
})

describe('Reviewer skill table', () => {
  it('lists an agent folder it cannot read apart from the folders a skill of yours blocks, without logging on a read', async () => {
    const { rig, reviewer, problems } = await setup((r) => [join(r.dir, 'sealed', 'skills'), join(r.dir, 'open')])
    await reviewer.start()
    await mkdir(join(rig.dir, 'sealed', 'skills'), { recursive: true })
    await chmod(join(rig.dir, 'sealed'), 0o000)
    locked.push(join(rig.dir, 'sealed'))
    problems.length = 0

    const rows = await reviewer.skills()
    await reviewer.skills()

    expect(rows.map((row) => [row.name, row.blockedIn, row.unreadableIn])).toEqual([
      ['alpha', [], [join(rig.dir, 'sealed', 'skills')]],
      ['beta', [], [join(rig.dir, 'sealed', 'skills')]],
    ])
    expect(problems).toEqual([])
  })
})
