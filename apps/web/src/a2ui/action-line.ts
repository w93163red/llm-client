import { describeAction, parseActionMessage } from '@mishu/protocol'
import type { ActionLine, ActionSummary } from '@mishu/protocol'

export function actionLineOf(text: string, summary?: ActionSummary): ActionLine | undefined {
  const action = parseActionMessage(text)
  return action === undefined ? undefined : describeAction(action, summary)
}
