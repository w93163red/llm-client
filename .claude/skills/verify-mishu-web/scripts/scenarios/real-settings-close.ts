import { settingsClose } from '../settings-close.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = (context) => {
  if (context.run.mode === 'mock') throw new Error('real-settings-close needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  return settingsClose(context, false)
}
