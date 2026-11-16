import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { describeLoginEnv, mergeLoginEnv, parseProbeOutput, probeArgs, resolveLoginEnv } from '../src/login-env.ts'

const NODE = '/opt/mishu node/bin/node'
const MARK = 'abc123'
const FISH = ['/opt/homebrew/bin/fish', '/usr/local/bin/fish', '/usr/bin/fish'].find((path) => existsSync(path))

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mishu-login-env-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function script(name: string, body: string): Promise<string> {
  const path = join(dir, name)
  await writeFile(path, `#!/bin/sh\n${body}\n`)
  await chmod(path, 0o755)
  return path
}

describe('parseProbeOutput', () => {
  it('reads the JSON between the two markers and ignores a banner before and a farewell after', () => {
    const raw = `Welcome {not json}\nlast login\n${MARK}{"PATH":"/a:/b","FOO":"bar baz"}${MARK}\nlogout\n`
    expect(parseProbeOutput(raw, MARK)).toEqual({ PATH: '/a:/b', FOO: 'bar baz' })
  })

  it('keeps a value that holds a newline, an equals sign and braces', () => {
    const raw = `${MARK}${JSON.stringify({ MULTI: 'one\ntwo', EQ: 'a=b', BRACE: '{x}' })}${MARK}`
    expect(parseProbeOutput(raw, MARK)).toEqual({ MULTI: 'one\ntwo', EQ: 'a=b', BRACE: '{x}' })
  })

  it('gives up on a missing end marker, a missing start marker, broken JSON and a non-object', () => {
    expect(parseProbeOutput(`${MARK}{"A":"1"}`, MARK)).toBeUndefined()
    expect(parseProbeOutput('{"A":"1"}', MARK)).toBeUndefined()
    expect(parseProbeOutput(`${MARK}{"A":${MARK}`, MARK)).toBeUndefined()
    expect(parseProbeOutput(`${MARK}["A"]${MARK}`, MARK)).toBeUndefined()
  })

  it('drops a value that is not a string', () => {
    expect(parseProbeOutput(`${MARK}{"A":"1","B":2,"C":null}${MARK}`, MARK)).toEqual({ A: '1' })
  })
})

describe('probeArgs', () => {
  const program = `'${NODE}' -p '"${MARK}" + JSON.stringify(process.env) + "${MARK}"'`

  it('runs an interactive login shell for zsh, bash and fish', () => {
    for (const shell of ['/bin/zsh', '/bin/bash', '/opt/homebrew/bin/fish', '/bin/sh']) {
      expect(probeArgs(shell, NODE, MARK)).toEqual(['-i', '-l', '-c', program])
    }
  })

  it('uses the one-flag form that csh and tcsh need', () => {
    expect(probeArgs('/bin/tcsh', NODE, MARK)).toEqual(['-ic', program])
    expect(probeArgs('/bin/csh', NODE, MARK)).toEqual(['-ic', program])
  })

  it('puts a caret before the program for nushell so it runs the quoted path as a command', () => {
    expect(probeArgs('/opt/homebrew/bin/nu', NODE, MARK)).toEqual(['-i', '-l', '-c', `^${program}`])
  })

  it('refuses a node path with a single quote, which no shell here can quote the same way', () => {
    expect(probeArgs('/bin/zsh', "/it's/node", MARK)).toBeUndefined()
  })
})

describe('mergeLoginEnv', () => {
  const inherited = { PATH: '/usr/bin:/bin', HOME: '/scratch/home', MISHU_DATA_DIR: '/scratch/data', MISHU_DEV_FAKE_AGENT: '1', PWD: '/start', LANG: 'C' }
  const login = {
    PATH: '/nvm/bin:/opt/homebrew/bin:/usr/bin:/bin',
    HOME: '/Users/real',
    MISHU_DATA_DIR: '/rc/data',
    MISHU_FROM_RC: 'x',
    MISHU_RESOLVING_ENVIRONMENT: '1',
    DISABLE_AUTO_UPDATE: 'true',
    ZSH_TMUX_AUTOSTART: 'false',
    SHLVL: '2',
    PWD: '/somewhere',
    _: '/usr/bin/env',
    API_KEY: 'from-zshrc',
  }

  it('takes the login PATH and the variables an rc file set', () => {
    const merged = mergeLoginEnv(inherited, login, '/bin/zsh')
    expect(merged['PATH']).toBe('/nvm/bin:/opt/homebrew/bin:/usr/bin:/bin')
    expect(merged['API_KEY']).toBe('from-zshrc')
  })

  it('keeps Mishu\'s own variables and the scratch HOME the launcher chose', () => {
    const merged = mergeLoginEnv(inherited, login, '/bin/zsh')
    expect(merged['HOME']).toBe('/scratch/home')
    expect(merged['MISHU_DATA_DIR']).toBe('/scratch/data')
    expect(merged['MISHU_DEV_FAKE_AGENT']).toBe('1')
    expect(merged['MISHU_FROM_RC']).toBeUndefined()
  })

  it('drops what only the probe and the interactive shell put there', () => {
    const merged = mergeLoginEnv(inherited, login, '/bin/zsh')
    for (const key of ['MISHU_RESOLVING_ENVIRONMENT', 'DISABLE_AUTO_UPDATE', 'ZSH_TMUX_AUTOSTART', 'SHLVL', '_']) expect(merged[key]).toBeUndefined()
    expect(merged['PWD']).toBe('/start')
  })

  it('keeps a variable the login shell does not mention, and names the shell when SHELL is missing', () => {
    expect(mergeLoginEnv(inherited, login, '/bin/zsh')['LANG']).toBe('C')
    expect(mergeLoginEnv(inherited, login, '/bin/zsh')['SHELL']).toBe('/bin/zsh')
    expect(mergeLoginEnv(inherited, { ...login, SHELL: '/bin/bash' }, '/bin/zsh')['SHELL']).toBe('/bin/bash')
  })
})

describe('resolveLoginEnv with a real zsh', () => {
  it('reads PATH and variables from .zprofile and .zshrc and survives noise on stdout and stderr', async () => {
    const home = join(dir, 'home')
    await mkdir(home)
    await writeFile(join(home, '.zprofile'), 'echo "motd: welcome {back}"\nexport PATH="$HOME/fakebin:$PATH"\nexport FROM_PROFILE=profile-value\n')
    await writeFile(join(home, '.zshrc'), 'echo "rc says hi" >&2\necho "{\\"decoy\\": 1}"\nexport FROM_RC=rc-value\nprintf "no newline at the end"\n')

    const result = await resolveLoginEnv({ PATH: '/usr/bin:/bin', HOME: home, MISHU_DATA_DIR: '/keep' }, { shell: '/bin/zsh' })

    expect(result.failure).toBeUndefined()
    expect(result.shell).toBe('/bin/zsh')
    expect(result.env['PATH']?.split(':')[0]).toBe(join(home, 'fakebin'))
    expect(result.env['FROM_PROFILE']).toBe('profile-value')
    expect(result.env['FROM_RC']).toBe('rc-value')
    expect(result.env['HOME']).toBe(home)
    expect(result.env['MISHU_DATA_DIR']).toBe('/keep')
    expect(result.env['MISHU_RESOLVING_ENVIRONMENT']).toBeUndefined()
  })

  it('lets an rc file see that it runs for the probe', async () => {
    const home = join(dir, 'home')
    await mkdir(home)
    await writeFile(join(home, '.zshrc'), '[ -n "$MISHU_RESOLVING_ENVIRONMENT" ] && export SAW_PROBE=yes\n')

    const result = await resolveLoginEnv({ PATH: '/usr/bin:/bin', HOME: home }, { shell: '/bin/zsh' })

    expect(result.env['SAW_PROBE']).toBe('yes')
  })

  it('reads bash from .bash_profile', async () => {
    const home = join(dir, 'home')
    await mkdir(home)
    await writeFile(join(home, '.bash_profile'), 'export FROM_BASH_PROFILE=bash-value\n')

    const result = await resolveLoginEnv({ PATH: '/usr/bin:/bin', HOME: home }, { shell: '/bin/bash' })

    expect(result.shell).toBe('/bin/bash')
    expect(result.env['FROM_BASH_PROFILE']).toBe('bash-value')
  })

  it.skipIf(FISH === undefined)('reads fish, which keeps its variables in config.fish', async () => {
    const home = join(dir, 'home')
    await mkdir(join(home, '.config', 'fish'), { recursive: true })
    await mkdir(join(home, 'fishbin'))
    await writeFile(join(home, '.config', 'fish', 'config.fish'), 'echo "fish banner {x}"\nset -gx FROM_FISH fish-value\nfish_add_path -g $HOME/fishbin\n')

    const result = await resolveLoginEnv({ PATH: '/usr/bin:/bin', HOME: home }, { shell: FISH as string, fallbackShells: [] })

    expect(result.shell).toBe(FISH)
    expect(result.env['FROM_FISH']).toBe('fish-value')
    expect(result.env['PATH']?.split(':')).toContain(join(home, 'fishbin'))
  })

  it.skipIf(!existsSync('/bin/tcsh'))('reads tcsh, which takes -ic and no -l', async () => {
    const home = join(dir, 'home')
    await mkdir(home)
    await writeFile(join(home, '.tcshrc'), 'setenv FROM_TCSHRC tcsh-value\n')

    const result = await resolveLoginEnv({ PATH: '/usr/bin:/bin', HOME: home }, { shell: '/bin/tcsh' })

    expect(result.shell).toBe('/bin/tcsh')
    expect(result.env['FROM_TCSHRC']).toBe('tcsh-value')
  })
})

describe('which shell it asks', () => {
  it('asks the SHELL of the environment it was given', async () => {
    const result = await resolveLoginEnv({ PATH: '/usr/bin:/bin', HOME: dir, SHELL: '/bin/bash' }, { fallbackShells: [] })

    expect(result.shell).toBe('/bin/bash')
  })

  it('asks the shell of the account when the environment has no SHELL, as a Finder launch has none', async () => {
    const result = await resolveLoginEnv({ PATH: '/usr/bin:/bin', HOME: dir }, { fallbackShells: [] })

    expect(result.shell).toBe(userInfo().shell)
    expect(result.env['SHELL']).toBe(userInfo().shell)
  })
})

describe('resolveLoginEnv when the shell misbehaves', () => {
  const inherited = { PATH: '/usr/bin:/bin', HOME: '/h' }

  it('falls back to the inherited environment after the timeout and kills the shell and its children', async () => {
    const pidFile = join(dir, 'sleeper.pid')
    const shell = await script('hangs', `sleep 60 &\necho $! > '${pidFile}'\nwait`)

    const result = await withClock(async (clock) => {
      let settled = false
      const resolving = resolveLoginEnv(inherited, { shell, timeoutMs: 400, fallbackShells: [] })
      void resolving.then(() => { settled = true })
      await untilWritten(pidFile)
      await clock.advance(399)
      expect(settled).toBe(false)
      await clock.advance(1)
      return resolving
    })

    expect(result.failure).toBe('timeout')
    expect(result.shell).toBeUndefined()
    expect(result.env).toBe(inherited)
    expect(result.ms).toBe(400)
    const sleeper = Number((await readFile(pidFile, 'utf8')).trim())
    await expect.poll(() => alive(sleeper), { timeout: 3000 }).toBe(false)
  })

  it('spends one timeout across the shell and its fallbacks', async () => {
    const release = join(dir, 'fails.release')
    const startedFile = join(dir, 'slow.started')
    const fails = await script('fails', `while [ ! -e '${release}' ]; do sleep 0.05; done\nexit 2`)
    const slow = await script('slow', `echo up > '${startedFile}'\nsleep 60`)

    const result = await withClock(async (clock) => {
      let settled = false
      const resolving = resolveLoginEnv(inherited, { shell: fails, timeoutMs: 5000, fallbackShells: [slow] })
      void resolving.then(() => { settled = true })
      await clock.advance(300)
      await writeFile(release, '')
      await untilWritten(startedFile)
      await clock.advance(4699)
      expect(settled).toBe(false)
      await clock.advance(1)
      return resolving
    })

    expect(result.failure).toBe('timeout')
    expect(result.ms).toBe(5000)
  })

  it('uses the inherited environment when the shell prints no environment', async () => {
    const shell = await script('silent', 'echo "nothing useful"')

    const result = await resolveLoginEnv(inherited, { shell, fallbackShells: [] })

    expect(result.failure).toBe('no-environment')
    expect(result.env).toBe(inherited)
  })

  it('uses the inherited environment when the shell does not exist', async () => {
    const result = await resolveLoginEnv(inherited, { shell: join(dir, 'missing'), fallbackShells: [] })

    expect(result.failure).toBe('no-environment')
    expect(result.env).toBe(inherited)
  })

  it('keeps the environment when an rc file made the shell exit non-zero after the marker printed', async () => {
    const shell = await script('exits-nonzero', 'eval "$4"\nexit 7')

    const result = await resolveLoginEnv(inherited, { shell, fallbackShells: [] })

    expect(result.failure).toBeUndefined()
    expect(result.env['PATH']).toBe('/usr/bin:/bin')
    expect(result.shell).toBe(shell)
  })

  it('does not wait for a daemon that the rc file left holding the pipe open', async () => {
    const pidFile = join(dir, 'daemon.pid')
    const shell = await script('leaves-daemon', `eval "$4"\nsleep 8 &\necho $! > '${pidFile}'\nexit 0`)

    const started = Date.now()
    const result = await resolveLoginEnv(inherited, { shell, timeoutMs: 20_000, fallbackShells: [] })

    expect(result.failure).toBeUndefined()
    expect(Date.now() - started).toBeLessThan(3000)
    await expect.poll(() => existsSync(pidFile), { timeout: 3000 }).toBe(true)
    process.kill(Number((await readFile(pidFile, 'utf8')).trim()), 'SIGKILL')
  })

  it('tries the fallback shells when the user shell cannot run the probe, like a non-POSIX shell', async () => {
    const home = join(dir, 'home')
    await mkdir(home)
    await writeFile(join(home, '.bash_profile'), 'export FROM_FALLBACK=bash-value\n')
    const strange = await script('strange-shell', 'echo "unsupported syntax" >&2\nexit 2')

    const result = await resolveLoginEnv({ PATH: '/usr/bin:/bin', HOME: home }, { shell: strange, fallbackShells: [strange, '/bin/bash'] })

    expect(result.shell).toBe('/bin/bash')
    expect(result.env['FROM_FALLBACK']).toBe('bash-value')
  })
})

describe('describeLoginEnv', () => {
  it('says which shell answered, how long it took and how big the result is', () => {
    const line = describeLoginEnv({ env: { PATH: '/a:/b:/c', HOME: '/h' }, shell: '/bin/zsh', ms: 412 })
    expect(line).toBe('login shell environment: /bin/zsh in 412 ms (2 variables, 3 PATH folders)')
  })

  it('says why it fell back', () => {
    expect(describeLoginEnv({ env: {}, shell: undefined, ms: 10_001, failure: 'timeout' })).toBe(
      'login shell environment: unavailable after 10001 ms (timed out), using the environment Mishu started with',
    )
    expect(describeLoginEnv({ env: {}, shell: undefined, ms: 30, failure: 'no-environment' })).toBe(
      'login shell environment: unavailable after 30 ms (the shell printed no environment), using the environment Mishu started with',
    )
  })
})

const realSetTimeout = globalThis.setTimeout
const pause = (ms: number): Promise<void> => new Promise((resolve) => { realSetTimeout(resolve, ms) })

interface FakeClock {
  advance(ms: number): Promise<void>
}

async function withClock<T>(run: (clock: FakeClock) => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    return await run({ advance: async (ms) => { await vi.advanceTimersByTimeAsync(ms) } })
  } finally {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  }
}

async function untilWritten(path: string): Promise<void> {
  const read = (): Promise<string> =>
    readFile(path, 'utf8').catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
      throw error
    })
  while ((await read()).trim() === '') await pause(10)
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
