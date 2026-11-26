import { resizePanes } from '../resize-scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = (context) => {
  if (context.run.mode === 'mock') throw new Error('real-resize-panes needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  return resizePanes(context, false, 'real-resize-panes')
}
