import { settingsClose } from '../settings-close.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = (context) => settingsClose(context, true)
