import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PI_AGENT_ENTRY } from '@mishu/pi-agent'
import { AgentRegistry } from '../src/index.ts'
import { removeDir, tempDir } from './helpers.ts'

let dir = ''
beforeEach(async () => {
  dir = await tempDir('mishu-agents-')
})
afterEach(async () => {
  await removeDir(dir)
})

describe('AgentRegistry', () => {
  it('lists the five agents with their launch commands, and no fake agent by default', async () => {
    const registry = await AgentRegistry.open({ dataDir: dir, env: { PATH: '' } })
    const agents = registry.list()
    expect(agents.map((a) => [a.id, a.command, ...a.args])).toEqual([
      ['claude', 'npx', '-y', '@agentclientprotocol/claude-agent-acp@0.106.0'],
      ['codex', 'npx', '-y', '@agentclientprotocol/codex-acp@2.6.0'],
      ['opencode', 'opencode', 'acp'],
      ['dsh', 'dsh', '--profile', 'acp'],
      ['pi', process.execPath, PI_AGENT_ENTRY],
    ])
  })

  it('runs Pi as the in-repo ACP agent on the server\'s own Node, asks first through a session mode, and drops no variable', async () => {
    const registry = await AgentRegistry.open({ dataDir: dir, env: { PATH: '' } })

    expect(registry.get('pi')).toEqual({ id: 'pi', command: process.execPath, args: [PI_AGENT_ENTRY], envDropPatterns: [], strictMode: { via: 'session-mode', modeId: 'ask' } })
    expect(registry.isManaged('pi')).toBe(false)
    expect(registry.isInstalled('pi')).toBe(true)
  })

  it('launches Pi from MISHU_PI_AGENT_ENTRY when it is set', async () => {
    const registry = await AgentRegistry.open({ dataDir: dir, env: { MISHU_PI_AGENT_ENTRY: '/elsewhere/pi-agent.mjs' } })

    expect(registry.get('pi')).toMatchObject({ command: process.execPath, args: ['/elsewhere/pi-agent.mjs'] })
  })

  it('adds the fake agent when MISHU_DEV_FAKE_AGENT is 1', async () => {
    const registry = await AgentRegistry.open({ dataDir: dir, env: { MISHU_DEV_FAKE_AGENT: '1' } })
    const fake = registry.list().find((a) => a.id === 'fake')
    expect(fake).toMatchObject({ command: process.execPath, installed: true, env: { MISHU_FAKE_AGENT_STATE_DIR: join(dir, 'fake-agent') } })
  })

  it('launches the fake agent from MISHU_FAKE_AGENT_ENTRY when it is set, for the fake and the fake Codex slot', async () => {
    const registry = await AgentRegistry.open({ dataDir: dir, env: { MISHU_DEV_FAKE_AGENT: '1', MISHU_DEV_FAKE_CODEX: '1', MISHU_FAKE_AGENT_ENTRY: '/elsewhere/fake-agent.mjs' } })
    expect(registry.get('fake')).toMatchObject({ command: process.execPath, args: ['/elsewhere/fake-agent.mjs'] })
    expect(registry.get('codex')).toMatchObject({ command: process.execPath, args: ['/elsewhere/fake-agent.mjs'] })
  })

  it('reports not-installed when the binary is missing from PATH and installed when it is there', async () => {
    const bin = join(dir, 'bin')
    await mkdir(bin)
    await writeFile(join(bin, 'opencode'), '#!/bin/sh\n')
    await chmod(join(bin, 'opencode'), 0o755)
    await writeFile(join(bin, 'dsh'), '#!/bin/sh\n')
    const registry = await AgentRegistry.open({ dataDir: dir, env: { PATH: bin } })

    const installed = Object.fromEntries(registry.list().map((a) => [a.id, a.installed]))

    expect(installed).toEqual({ claude: false, codex: false, opencode: true, dsh: false, pi: true })
  })

  it('drops CLAUDECODE and CLAUDE_CODE_* from the Claude adapter environment and nothing else', async () => {
    const registry = await AgentRegistry.open({
      dataDir: dir,
      env: { PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SSE_PORT: '1', CLAUDE_CONFIG_DIR: '/c', HOME: '/h' },
    })
    const claude = registry.get('claude')
    const codex = registry.get('codex')
    if (!claude || !codex) throw new Error('registry is missing an entry')

    expect(registry.childEnv(claude)).toEqual({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/c', HOME: '/h' })
    expect(registry.childEnv(codex)).toEqual({ PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SSE_PORT: '1', CLAUDE_CONFIG_DIR: '/c', HOME: '/h' })
  })

  it('hands CODEX_PATH and CODEX_HOME to the Codex adapter so the installed CLI and its login can be used', async () => {
    const registry = await AgentRegistry.open({ dataDir: dir, env: { PATH: '/bin', CODEX_PATH: '/h/.local/bin/codex', CODEX_HOME: '/h/.codex' } })
    const codex = registry.get('codex')
    if (!codex) throw new Error('registry is missing codex')

    expect(registry.childEnv(codex)).toEqual({ PATH: '/bin', CODEX_PATH: '/h/.local/bin/codex', CODEX_HOME: '/h/.codex' })
  })

  it('treats a trailing * in envDropPatterns as a prefix and any other pattern as an exact name', async () => {
    const registry = await AgentRegistry.open({
      dataDir: dir,
      env: { CLAUDECODE: '1', CLAUDECODE_X: '2', CLAUDE_CODE: '3', CLAUDE_CODE_: '4', CLAUDE_CODE_A: '5' },
    })
    const claude = registry.get('claude')
    if (!claude) throw new Error('registry is missing claude')

    expect(claude.envDropPatterns).toEqual(['CLAUDECODE', 'CLAUDE_CODE_*', 'CLAUDE_SKILL_REVIEW'])
    expect(registry.childEnv(claude)).toEqual({ CLAUDECODE_X: '2', CLAUDE_CODE: '3' })
  })

  it('starts with no capabilities when the cache file is corrupt', async () => {
    await writeFile(join(dir, 'agent-capabilities.json'), '{not json')
    const registry = await AgentRegistry.open({ dataDir: dir, env: {} })
    expect(registry.list().map((a) => a.capabilities)).toEqual([undefined, undefined, undefined, undefined, undefined])
  })

  it('keeps capabilities from initialize across a restart', async () => {
    const first = await AgentRegistry.open({ dataDir: dir, env: {} })
    await first.recordCapabilities('opencode', { loadSession: true, mcpCapabilities: { http: true } })

    const second = await AgentRegistry.open({ dataDir: dir, env: {} })

    expect(second.get('opencode')?.capabilities).toEqual({ loadSession: true, mcpCapabilities: { http: true } })
    expect(second.get('codex')?.capabilities).toBeUndefined()
  })
})
