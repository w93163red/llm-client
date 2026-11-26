import { envs, exercise, makeRig, prepareSession } from './resize-panes.ts'
import type { Env } from './resize-panes.ts'
import { peekEnv, writePeekPaper } from './resize-peek.ts'
import { PANES } from './resize-lib.ts'
import type { PaneId } from './resize-lib.ts'
import { visuals } from './resize-visual.ts'
import { dprChecks, titlebarChecks, windowChecks } from './resize-windows.ts'
import type { ScenarioContext } from './scenario.ts'

export async function resizePanes(ctx: ScenarioContext, mocked: boolean, name: string): Promise<void> {
  const rig = makeRig(ctx, mocked, name)
  if (!mocked) rig.paper = writePeekPaper(rig)
  await prepareSession(rig)
  const env = envs(rig)
  const panes: { id: PaneId; env: Env }[] = [
    { id: 'sidebar', env: env.sidebar },
    { id: 'panel', env: env.panel },
    { id: 'active', env: env.active },
    { id: 'terminal', env: env.terminal },
    { id: 'settingsNav', env: env.settingsNav },
  ]
  if (!mocked) {
    panes.push({ id: 'paperRuns', env: env.paperRuns })
    if (rig.paper !== undefined) panes.push({ id: 'peek', env: peekEnv(rig, rig.paper) })
  }
  const only = process.env['RESIZE_ONLY']?.split(',')
  const wanted = (id: string) => only === undefined || only.includes(id)
  const chosen = panes.filter((pane) => wanted(pane.id))
  for (const pane of chosen) await exercise(rig, PANES[pane.id], pane.env)
  if (wanted('windows')) await windowChecks(rig)
  if (wanted('dpr')) await dprChecks(rig)
  if (wanted('titlebar')) await titlebarChecks(rig)
  if (wanted('visual')) await visuals(rig, chosen.map((pane) => ({ def: PANES[pane.id], env: pane.env })))
}
