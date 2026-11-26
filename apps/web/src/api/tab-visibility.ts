// A browser allows only 6 connections per host across all tabs.
export const HIDDEN_GRACE_MS = 10_000

export function releaseWhileHidden(release: () => void, resume: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let released = false

  const startGrace = () => {
    timer ??= setTimeout(() => {
      timer = undefined
      released = true
      release()
    }, HIDDEN_GRACE_MS)
  }
  const onChange = () => {
    if (document.visibilityState === 'hidden') {
      startGrace()
      return
    }
    clearTimeout(timer)
    timer = undefined
    if (!released) return
    released = false
    resume()
  }

  if (document.visibilityState === 'hidden') startGrace()
  document.addEventListener('visibilitychange', onChange)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onChange)
  }
}
