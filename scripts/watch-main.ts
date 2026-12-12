import { execFile, fork, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const POLL_MS = 2000
const START_MS = 60_000

interface Release {
  readonly revision: string
  readonly dir: string
}

interface Running {
  readonly child: ChildProcess
  readonly exited: Promise<number | null>
  readonly port: number
}

function command(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    let failure: Error | undefined
    child.once('error', (error) => { failure = error })
    child.once('close', (code, signal) => {
      if (failure) reject(failure)
      else if (code === 0) resolve()
      else reject(new Error(`${child.spawnfile} exited with ${String(signal ?? code)}`))
    })
  })
}

async function stage(repo: string, releases: string, revision: string, signal: AbortSignal): Promise<Release> {
  const dir = await mkdtemp(join(releases, 'mishu-release-'))
  const archive = `${dir}.tar`
  try {
    try {
      await command(spawn('git', ['archive', '--format=tar', `--output=${archive}`, revision], { cwd: repo, stdio: 'inherit', signal }))
      await command(spawn('tar', ['-xf', archive], { cwd: dir, stdio: 'inherit', signal }))
    } finally {
      await rm(archive, { force: true })
    }
    await command(spawn('bun', ['install', '--frozen-lockfile'], { cwd: dir, stdio: 'inherit', signal }))
    await command(spawn('bun', ['run', '--cwd', 'apps/web', 'build'], {
      cwd: dir, stdio: 'inherit', signal, env: { ...process.env, VITE_MISHU_SOURCE_REVISION: revision },
    }))
    return { revision, dir }
  } catch (error) {
    await remove({ revision, dir })
    throw error
  }
}

const remove = ({ dir }: Release) => rm(dir, { recursive: true, force: true })

function response<T>(child: ChildProcess, accept: (message: unknown) => T | undefined, timeout: number | undefined, request?: { text: string; signal: AbortSignal }): Promise<T> {
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer)
      child.off('message', onMessage)
      child.off('exit', onExit)
      child.off('disconnect', onExit)
      child.off('error', fail)
      request?.signal.removeEventListener('abort', onAbort)
    }
    const fail = (error: Error) => { done(); reject(error) }
    const onExit = () => { fail(new Error('Mishu exited before answering its supervisor')) }
    const onAbort = () => { fail(new Error('The supervisor is stopping')) }
    const onMessage = (message: unknown) => {
      const value = accept(message)
      if (value === undefined) return
      done()
      resolve(value)
    }
    const timer = timeout === undefined ? undefined : setTimeout(() => { fail(new Error('Mishu did not answer its supervisor')) }, timeout)
    child.on('message', onMessage)
    child.once('exit', onExit)
    child.once('disconnect', onExit)
    child.once('error', fail)
    if (request?.signal.aborted) onAbort()
    else if (request) {
      request.signal.addEventListener('abort', onAbort, { once: true })
      child.send(request.text, (error) => { if (error) fail(error) })
    }
  })
}

async function launch(release: Release, env: NodeJS.ProcessEnv): Promise<Running> {
  const child = fork(join(release.dir, 'apps/server/src/main.ts'), [], {
    cwd: release.dir,
    env: { ...env, MISHU_WEB_DIR: join(release.dir, 'apps/web/dist'), MISHU_MANAGED_REVISION: release.revision },
  })
  const exited = new Promise<number | null>((resolve) => {
    child.once('error', (error) => { console.error(error.message); resolve(null) })
    child.once('exit', resolve)
  })
  try {
    const port = await response(child, (message) =>
      typeof message === 'object' && message !== null && 'type' in message && message.type === 'ready'
        && 'port' in message && typeof message.port === 'number' ? message.port : undefined, START_MS)
    return { child, exited, port }
  } catch (error) {
    child.kill('SIGTERM')
    await exited
    throw error
  }
}

async function watch(signal: AbortSignal): Promise<void> {
  const git = async (args: readonly string[]) => (await exec('git', args, { signal })).stdout.trim()
  const repo = await git(['rev-parse', '--show-toplevel'])
  const main = () => git(['-C', repo, 'rev-parse', '--verify', 'refs/heads/main'])
  const env = { ...process.env }
  const dataDir = resolve(env['MISHU_DATA_DIR'] || join(homedir(), '.mishu'))
  env['MISHU_DATA_DIR'] = dataDir
  const releases = join(dataDir, 'source-releases')
  await mkdir(releases, { recursive: true })
  let current = await stage(repo, releases, await main(), signal)
  let running: Running | undefined
  let next: Release | undefined
  let failed: string | undefined
  try {
    running = await launch(current, env)
    env['MISHU_PORT'] = String(running.port)
    for (;;) {
      await delay(POLL_MS, undefined, { signal })
      if (running.child.exitCode !== null || running.child.signalCode !== null) throw new Error('Mishu server exited')
      const revision = await main()
      if (next && next.revision !== revision) {
        await remove(next)
        next = undefined
      }
      if (revision === current.revision || revision === failed) continue
      try {
        if (!next) {
          console.log(`Building main at ${revision.slice(0, 12)}`)
          next = await stage(repo, releases, revision, signal)
          console.log('Update built. Waiting for Mishu to finish its current work.')
        }
        if (next.revision !== await main()) continue
        const ready = await response(running.child, (message) => message === 'update-ready' ? true : message === 'update-busy' ? false : undefined, undefined, { text: 'prepare-update', signal })
        if (!ready) continue
        if (await running.exited !== 0) throw new Error('Mishu could not close cleanly')
        const previous = current
        running = await launch(next, env)
        current = next
        next = undefined
        await remove(previous)
      } catch (error) {
        signal.throwIfAborted()
        console.error(String(error))
        failed = revision
        if (next) {
          await remove(next)
          next = undefined
        }
        if (running.child.exitCode !== null || running.child.signalCode !== null) {
          console.error('Restoring the previous release.')
          running = await launch(current, env)
        }
      }
    }
  } finally {
    if (running) {
      running.child.kill('SIGTERM')
      await running.exited
    }
    await remove(current)
    if (next) await remove(next)
  }
}

const stop = new AbortController()
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { stop.abort() })
await watch(stop.signal).catch((error: unknown) => {
  if (stop.signal.aborted) return
  console.error(String(error))
  process.exitCode = 1
})
