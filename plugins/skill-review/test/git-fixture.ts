import { execFile } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

// A test run from inside a git command (`git rebase --exec`, a hook) inherits GIT_DIR and GIT_WORK_TREE, which make every git call below act on that repository and push to its real remote.
export function fixtureEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('GIT_'))),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_AUTHOR_NAME: 'Upstream',
    GIT_AUTHOR_EMAIL: 'upstream@example.test',
    GIT_COMMITTER_NAME: 'Upstream',
    GIT_COMMITTER_EMAIL: 'upstream@example.test',
  }
}

export async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await exec('git', args, { cwd, env: fixtureEnv() })).stdout.trim()
}

export interface Upstream {
  readonly bare: string
  commit(files: Readonly<Record<string, string | null>>, message?: string): Promise<string>
}

export async function makeUpstream(root: string, files: Readonly<Record<string, string>>): Promise<Upstream> {
  const bare = join(root, 'upstream.git')
  const work = join(root, 'upstream-work')
  await mkdir(root, { recursive: true })
  await git(root, 'init', '--bare', '--initial-branch=main', bare)
  await git(root, 'clone', '--quiet', bare, work)
  const upstream: Upstream = {
    bare,
    async commit(changes, message = 'change') {
      for (const [path, content] of Object.entries(changes)) {
        if (content === null) await rm(join(work, path), { recursive: true, force: true })
        else {
          await mkdir(dirname(join(work, path)), { recursive: true })
          await writeFile(join(work, path), content)
        }
      }
      await git(work, 'add', '-A')
      await git(work, 'commit', '--quiet', '-m', message)
      await git(work, 'push', '--quiet', 'origin', 'HEAD:main')
      return git(work, 'rev-parse', 'HEAD')
    },
  }
  await upstream.commit(files, 'first')
  return upstream
}

export const skillFile = (name: string, body = 'Do the thing.'): string => `---\nname: ${name}\ndescription: ${name} skill.\n---\n${body}\n`
