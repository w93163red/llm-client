import { resizePanes } from '../resize-scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = (context) => resizePanes(context, true, 'resize-panes')
