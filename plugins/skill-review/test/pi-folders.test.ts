import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentHomes, loadSettings, publishFolders, skillFoldersByAgent } from '../src/settings.ts'
import { removeDir, startRig, tempDir, writeText } from './helpers.ts'

const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) await removeDir(dir)
})

async function scratch(): Promise<string> {
  const dir = await tempDir()
  dirs.push(dir)
  return dir
}

describe('where skills are published for Pi', () => {
  it('puts the Pi agent folder at ~/.pi/agent/skills unless PI_CODING_AGENT_DIR moves it, the way CLAUDE_CONFIG_DIR moves Claude', () => {
    expect(agentHomes({ HOME: '/h' }).piAgentDir).toBe('/h/.pi/agent')
    expect(agentHomes({ HOME: '/h', PI_CODING_AGENT_DIR: '/elsewhere/pi' }).piAgentDir).toBe('/elsewhere/pi')
    expect(agentHomes({ HOME: '/h', PI_CODING_AGENT_DIR: '' }).piAgentDir).toBe('/h/.pi/agent')
    expect(publishFolders(agentHomes({ HOME: '/h', PI_CODING_AGENT_DIR: '/elsewhere/pi' }))).toEqual(['/h/.claude/skills', '/h/.agents/skills', '/elsewhere/pi/skills'])
  })

  it('lists the folders each agent reads, Pi from its agent folder and the shared one', () => {
    const rows = skillFoldersByAgent(agentHomes({ HOME: '/h', CLAUDE_CONFIG_DIR: '/c', PI_CODING_AGENT_DIR: '/p' }))
    expect(rows).toEqual([
      { agent: 'claude', label: 'Claude Code', reads: ['/c/skills'] },
      { agent: 'codex', label: 'Codex', reads: ['/h/.agents/skills'] },
      { agent: 'opencode', label: 'OpenCode', reads: ['/h/.agents/skills'] },
      { agent: 'pi', label: 'Pi', reads: ['/p/skills', '/h/.agents/skills'] },
    ])
  })

  it('moves stored settings that still hold the two old default folders to the new defaults, and leaves a list the user changed alone', async () => {
    const dir = await scratch()
    const homes = agentHomes({ HOME: join(dir, 'home') })
    const file = join(dir, 'settings.json')
    await writeText(file, JSON.stringify({ threshold: 9, publishTo: [join(dir, 'home', '.claude', 'skills'), join(dir, 'home', '.agents', 'skills')] }))
    const migrated = await loadSettings(file, dir, homes)
    expect(migrated.publishTo).toEqual(publishFolders(homes))
    expect(migrated.threshold).toBe(9)

    await writeText(file, JSON.stringify({ publishTo: [join(dir, 'home', '.claude', 'skills')] }))
    expect((await loadSettings(file, dir, homes)).publishTo).toEqual([join(dir, 'home', '.claude', 'skills')])
    await writeText(file, JSON.stringify({ publishTo: [] }))
    expect((await loadSettings(file, dir, homes)).publishTo).toEqual([])
  })

  it('reports the per-agent folders from the service, for the settings screen', async () => {
    const rig = await startRig()
    try {
      const pi = rig.review.agentFolders().find((row) => row.agent === 'pi')
      expect(pi?.reads).toEqual([rig.piSkills, rig.agentsSkills])
    } finally {
      await rig.stop()
      await removeDir(rig.dir)
    }
  })
})
