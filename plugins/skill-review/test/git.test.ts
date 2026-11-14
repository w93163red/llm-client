import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Git } from '../src/git.ts'
import { git, makeUpstream } from './git-fixture.ts'
import { removeDir, tempDir } from './helpers.ts'

const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) await removeDir(dir)
})

async function setup() {
  const dir = await tempDir()
  dirs.push(dir)
  const upstream = await makeUpstream(join(dir, 'remote'), { 'skills/a/SKILL.md': 'x\n' })
  const clone = join(dir, 'clone')
  await git(dir, 'clone', '--quiet', upstream.bare, clone)
  const log = join(dir, 'env.log')
  const wrapper = join(dir, 'git-env.sh')
  await writeFile(wrapper, `#!/bin/sh\nprintf 'prompt=%s|ssh=%s|askpass=%s|sshbin=%s\\n' "$GIT_TERMINAL_PROMPT" "$GIT_SSH_COMMAND" "$GIT_ASKPASS" "$GIT_SSH" >> '${log}'\nexec git "$@"\n`)
  await chmod(wrapper, 0o755)
  const seen = async (env: NodeJS.ProcessEnv): Promise<string> => {
    const runner = new Git({ binary: wrapper, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_SSH_COMMAND: undefined, GIT_SSH: undefined, GIT_ASKPASS: undefined, ...env } })
    await runner.run(clone, ['status', '--porcelain', '--untracked-files=no'])
    return (await readFile(log, 'utf8')).trim().split('\n').at(-1) ?? ''
  }
  return { dir, clone, seen }
}

describe('how git is run for a source', () => {
  it('turns every prompt off and has ssh refuse to ask', async () => {
    const { seen } = await setup()

    expect(await seen({ GIT_ASKPASS: '/usr/bin/ask-with-a-window' })).toBe('prompt=0|ssh=ssh -o BatchMode=yes|askpass=|sshbin=')
  })

  it('keeps the ssh command the user already set, in the environment or in git config, and adds BatchMode to it', async () => {
    const { dir, seen } = await setup()
    expect(await seen({ GIT_SSH_COMMAND: 'ssh -i /home/me/.ssh/work' })).toBe('prompt=0|ssh=ssh -i /home/me/.ssh/work -o BatchMode=yes|askpass=|sshbin=')

    const config = join(dir, 'gitconfig')
    await writeFile(config, '[core]\n\tsshCommand = ssh -F /home/me/ssh_config\n')
    expect(await seen({ GIT_CONFIG_GLOBAL: config })).toBe('prompt=0|ssh=ssh -F /home/me/ssh_config -o BatchMode=yes|askpass=|sshbin=')
  })

  it('leaves a GIT_SSH program of the user alone', async () => {
    const { seen } = await setup()

    expect(await seen({ GIT_SSH: '/opt/ssh-wrapper' })).toBe('prompt=0|ssh=|askpass=|sshbin=/opt/ssh-wrapper')
  })

  it('stops a command that takes too long and says so', async () => {
    const dir = await tempDir()
    dirs.push(dir)
    const slow = join(dir, 'slow-git.sh')
    await writeFile(slow, '#!/bin/sh\nexec sleep 5\n')
    await chmod(slow, 0o755)
    await mkdir(join(dir, 'x'))

    await expect(new Git({ binary: slow, timeoutMs: 150, env: { ...process.env, GIT_SSH_COMMAND: 'ssh' } }).run(join(dir, 'x'), ['fetch', '--quiet', 'origin'])).rejects.toThrow('git fetch took longer than 150 ms and was stopped')
  })

  it('says so when git is not installed, and carries the message git printed when it fails', async () => {
    const { clone } = await setup()
    const dir = await tempDir()
    dirs.push(dir)

    await expect(new Git({ binary: join(dir, 'no-git'), env: { ...process.env, GIT_SSH_COMMAND: 'ssh' } }).run(clone, ['status', '--porcelain', '--untracked-files=no'])).rejects.toThrow('no-git is not installed or not on PATH')
    await expect(new Git({ env: { ...process.env, GIT_SSH_COMMAND: 'ssh' } }).run(dir, ['status', '--porcelain', '--untracked-files=no'])).rejects.toThrow('not a git repository')
  })
})
