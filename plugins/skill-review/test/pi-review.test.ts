import { readFile, readlink } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeDir, startRig, waitFor } from './helpers.ts'
import type { Rig } from './helpers.ts'

const FAUX = fileURLToPath(new URL('../../../packages/pi-agent/src/faux-main.ts', import.meta.url))
const SKILL = 'frobnicate'

const rigs: Rig[] = []

afterEach(async () => {
  for (const rig of rigs.splice(0)) {
    await rig.stop()
    await removeDir(rig.dir)
  }
})

async function piRig(fork: boolean): Promise<Rig> {
  const rig = await startRig({ fork, env: { MISHU_PI_AGENT_ENTRY: FAUX, PI_OFFLINE: '1' } })
  rigs.push(rig)
  const body = `---\\nname: ${SKILL}\\ndescription: How to frobnicate widgets\\n---\\n\\nFrobnicate with care.\\n`
  await rig.review.update({ threshold: 2, waitUntilIdle: false, style: fork ? 'fork' : 'inline', prompt: `Review {toolCalls} calls.\ncall-tool write {"path":"${rig.library}/${SKILL}/SKILL.md","content":"${body}"}` })
  return rig
}

async function say(rig: Rig, id: string, text: string): Promise<void> {
  const turn = await rig.sessions.prompt(id, text)
  await turn.done
}

const commandsOf = (rig: Rig, id: string): string[] => rig.sessions.events(id).flatMap((event) => (event.kind === 'commands' ? event.commands.map((command) => command.name) : []))

const lastReply = (rig: Rig, id: string): string => {
  const reply = rig.sessions.events(id).findLast((event) => event.kind === 'assistant')
  return reply?.kind === 'assistant' ? reply.text : ''
}

describe.each([false, true])('a Pi session reviewed with fork %s', (fork) => {
  it('saves a skill at the threshold, publishes it into the Pi agent folder, and a new Pi session lists it', async () => {
    const rig = await piRig(fork)
    const work = rig.dir
    const first = (await rig.sessions.create({ agent: 'pi', cwd: work })).id

    await say(rig, first, `call-tool read {"path":"${work}/a"}`)
    await say(rig, first, `call-tool read {"path":"${work}/b"}`)
    await waitFor(() => rig.review.log().length === 1, 'the review')

    expect(rig.review.log()[0]).toMatchObject({ agent: 'pi', style: fork ? 'fork' : 'inline', outcome: { kind: 'saved', skills: [SKILL] } })
    expect(await readFile(join(rig.library, SKILL, 'SKILL.md'), 'utf8')).toContain('Frobnicate with care.')
    expect(await readlink(join(rig.piSkills, SKILL))).toBe(join(rig.library, SKILL))

    const second = (await rig.sessions.create({ agent: 'pi', cwd: work })).id
    expect(commandsOf(rig, second)).toContain(`skill:${SKILL}`)
  })

  it('lets the session that was reviewed use the skill on its next message, with no restart', async () => {
    const rig = await piRig(fork)
    const first = (await rig.sessions.create({ agent: 'pi', cwd: rig.dir })).id
    await say(rig, first, `call-tool read {"path":"${rig.dir}/a"}`)
    await say(rig, first, `call-tool read {"path":"${rig.dir}/b"}`)
    await waitFor(() => rig.review.log().length === 1, 'the review')
    await waitFor(() => rig.sessions.get(first)?.status === 'idle', 'idle')

    await say(rig, first, `/skill:${SKILL} now`)

    expect(lastReply(rig, first)).toContain('Frobnicate with care.')
    expect(commandsOf(rig, first)).toContain(`skill:${SKILL}`)
  })
})
