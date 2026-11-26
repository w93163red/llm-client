export const HIDDEN_GRACE_MS = 10_000

// A hidden tab keeps its streams for a grace period, then drops them: a browser allows only 6 connections per host across all tabs.
// `release` runs once the tab has stayed hidden for the grace period. `resume` runs when it shows again after a release.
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
