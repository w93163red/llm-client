import { useEffect, useRef } from 'react'

const REQUEST = 'mishu:open-model-picker'

export function requestModelPicker(): void {
  window.dispatchEvent(new Event(REQUEST))
}

export function useModelPickerRequest(enabled: boolean, onRequest: () => void): void {
  const latest = useRef(onRequest)
  useEffect(() => {
    latest.current = onRequest
  })
  useEffect(() => {
    if (!enabled) return undefined
    const handle = () => { latest.current() }
    window.addEventListener(REQUEST, handle)
    return () => { window.removeEventListener(REQUEST, handle) }
  }, [enabled])
}
