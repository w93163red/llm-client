import { isMac, placeholderFor, queueEnterLabel, sendKeyLabel } from './sendKey.ts'
import type { SendKeyMode } from './sendKey.ts'

export interface DeliveryCopy {
  readonly placeholder: string
  readonly hint: string
  readonly title: string
}

export function runningCopy(steerable: boolean, mode: SendKeyMode, mac: boolean = isMac()): DeliveryCopy {
  const key = sendKeyLabel(mode, mac)
  if (!steerable) {
    return {
      placeholder: placeholderFor('Queue a message for after this turn…', mode, mac),
      hint: 'Queues for after this turn.',
      title: `Queue for after this turn (${key})`,
    }
  }
  const queueKey = queueEnterLabel(mac)
  return {
    placeholder: placeholderFor('Send a message to the running agent now…', mode, mac),
    hint: `Sends now. ${queueKey} queues it.`,
    title: `Send now (${key}). ${queueKey} queues it for after this turn`,
  }
}
