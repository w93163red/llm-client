import { afterEach, expect, it, vi } from 'vitest'
import { boot, newWorld, paperOf, removeWorld, shutDown, startRun } from '../../../../plugins/paper-pipeline/test/helpers.ts'
import type { Runtime, World } from '../../../../plugins/paper-pipeline/test/helpers.ts'

const worlds: World[] = []
const running: Runtime[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const runtime of running.splice(0)) await shutDown(runtime)
  for (const world of worlds.splice(0)) await removeWorld(world)
})

// Finding 3 at d1c6556: #spawn rethrows what is not a SessionError and #ensure does not catch it; #drain only logged it, so
// the run showed `working` with no gate. #drain now opens a `problem` gate.
it('opens a gate when askAgent throws something that is not a SessionError', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const world = await newWorld()
  worlds.push(world)
  const runtime = await boot(world)
  running.push(runtime)
  runtime.comms.askAgent = () => Promise.reject(new Error('ENOSPC: no space left on device'))

  const run = await startRun(runtime)
  await new Promise((resolve) => setTimeout(resolve, 1500))

  expect(paperOf(runtime).get(run.id).status).toBe('waiting')
})
