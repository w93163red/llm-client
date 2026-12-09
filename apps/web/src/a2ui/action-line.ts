import { describeAction, parseActionMessage } from '@mishu/protocol'
import type { ActionLine } from '@mishu/protocol'

export function actionLineOf(text: string): ActionLine | undefined {
  const action = parseActionMessage(text)
  return action === undefined ? undefined : describeAction(action)
}
