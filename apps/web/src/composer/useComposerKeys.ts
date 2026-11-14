import { useState } from 'react'
import type { CompositionEvent, FocusEvent, KeyboardEvent } from 'react'
import { CompositionTracker, decideKey } from './keys.ts'
import { useSendKey } from './sendKey.ts'
import type { SendKeyMode } from './sendKey.ts'

export interface ComposerKeys {
  readonly mode: SendKeyMode
  readonly props: {
    readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
    readonly onCompositionStart: () => void
    readonly onCompositionEnd: (event: CompositionEvent<HTMLTextAreaElement>) => void
    readonly onBlur: (event: FocusEvent<HTMLTextAreaElement>) => void
  }
}

// keyCode 229 is the one signal WebKit gives for a key an input method consumed. The DOM types call it deprecated, the engines still ship it.
function legacyKeyCode(event: KeyboardEvent['nativeEvent']): number {
  const code: unknown = Reflect.get(event, 'keyCode')
  return typeof code === 'number' ? code : 0
}

export function useComposerKeys(onSend: () => void): ComposerKeys {
  const mode = useSendKey()
  const [tracker] = useState(() => new CompositionTracker())
  return {
    mode,
    props: {
      onKeyDown: (event) => {
        const { nativeEvent } = event
        const action = decideKey({
          key: nativeEvent.key,
          keyCode: legacyKeyCode(nativeEvent),
          shiftKey: nativeEvent.shiftKey,
          ctrlKey: nativeEvent.ctrlKey,
          metaKey: nativeEvent.metaKey,
          altKey: nativeEvent.altKey,
          isComposing: nativeEvent.isComposing,
          defaultPrevented: nativeEvent.defaultPrevented,
          timeStamp: nativeEvent.timeStamp,
        }, mode, tracker)
        if (action === 'leave') return
        event.preventDefault()
        if (action === 'send') onSend()
      },
      onCompositionStart: () => { tracker.start() },
      onCompositionEnd: (event) => { tracker.end(event.nativeEvent.timeStamp) },
      onBlur: () => { tracker.reset() },
    },
  }
}
