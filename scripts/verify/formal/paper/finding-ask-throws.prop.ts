import { afterEach, expect, it, vi } from 'vitest'
import { boot, newWorld, paperOf, removeWorld, shutDown, startRun, waitFor } from '../../../../plugins/paper-pipeline/test/helpers.ts'
import type { Runtime, World } from '../../../../plugins/paper-pipeline/test/helpers.ts'

const worlds: World[] = []
const running: Runtime[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const runtime of running.splice(0)) await shutDown(runtime)
  for (const world of worlds.splice(0)) await removeWorld(world)
})

it('opens a gate when askAgent throws something that is not a SessionError', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const world = await newWorld()
  worlds.push(world)
  const runtime = await boot(world)
  running.push(runtime)
  runtime.comms.askAgent = () => Promise.reject(new Error('ENOSPC: no space left on device'))

  const run = await startRun(runtime)
  const view = await waitFor(() => paperOf(runtime).get(run.id), (v) => v.status === 'waiting', 'a gate on the run', 5_000)

  expect(view.gates.map((gate) => gate.kind)).toEqual(['problem'])
})
