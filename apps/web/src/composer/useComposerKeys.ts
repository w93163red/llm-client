import { useState } from 'react'
import type { CompositionEvent, FocusEvent, KeyboardEvent } from 'react'
import type { PromptDelivery } from '@mishu/protocol'
import { CompositionTracker, decideKey, decideMenuKey } from './keys.ts'
import { useSendKey } from './sendKey.ts'
import type { SendKeyMode } from './sendKey.ts'

export interface MenuKeys {
  readonly open: boolean
  readonly act: (action: 'previous' | 'next' | 'pick' | 'close') => void
}

export interface ComposerKeys {
  readonly mode: SendKeyMode
  readonly props: {
    readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
    readonly onCompositionStart: () => void
    readonly onCompositionEnd: (event: CompositionEvent<HTMLTextAreaElement>) => void
    readonly onBlur: (event: FocusEvent<HTMLTextAreaElement>) => void
  }
}

function deprecatedKeyCode(event: KeyboardEvent['nativeEvent']): number {
  const code: unknown = Reflect.get(event, 'keyCode')
  return typeof code === 'number' ? code : 0
}

export function useComposerKeys(onSend: (deliver: PromptDelivery) => void, menu?: MenuKeys): ComposerKeys {
  const mode = useSendKey()
  const [tracker] = useState(() => new CompositionTracker())
  return {
    mode,
    props: {
      onKeyDown: (event) => {
        const { nativeEvent } = event
        const facts = {
          key: nativeEvent.key,
          keyCode: deprecatedKeyCode(nativeEvent),
          shiftKey: nativeEvent.shiftKey,
          ctrlKey: nativeEvent.ctrlKey,
          metaKey: nativeEvent.metaKey,
          altKey: nativeEvent.altKey,
          isComposing: nativeEvent.isComposing,
          defaultPrevented: nativeEvent.defaultPrevented,
          timeStamp: nativeEvent.timeStamp,
        }
        if (menu?.open === true) {
          const choice = decideMenuKey(facts, tracker)
          if (choice !== 'leave') {
            event.preventDefault()
            event.stopPropagation()
            if (choice !== 'swallow') menu.act(choice)
            return
          }
        }
        const action = decideKey(facts, mode, tracker)
        if (action === 'leave') return
        event.preventDefault()
        if (action === 'send') onSend('now')
        else if (action === 'queue') onSend('queue')
      },
      onCompositionStart: () => { tracker.start() },
      onCompositionEnd: (event) => { tracker.end(event.nativeEvent.timeStamp) },
      onBlur: () => { tracker.reset() },
    },
  }
}
