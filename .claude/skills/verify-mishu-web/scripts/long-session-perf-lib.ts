export const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? NaN
export const p95 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.ceil(values.length * 0.95) - 1)] ?? NaN
export const round = (n: number) => Math.round(n * 10) / 10


export interface Frame { t: number; top: number; height: number; client: number; rows: number; hash: string }
export interface Switched { frames: Frame[]; clickBlockedMs: number; commits: number; renders: number; commitMs: number; after: { dom: number; transcriptDom: number; rows: number } }

export function summariseSwitch(s: Switched, id: string) {
  const { frames } = s
  const key = (f: Frame) => `${String(f.top)},${String(f.height)},${String(f.rows)}`
  let settledAt = frames.length - 1
  while (settledAt > 0 && key(frames[settledAt - 1] as Frame) === key(frames[frames.length - 1] as Frame)) settledAt -= 1
  const target = frames.find((f) => f.hash.includes(id) && f.height > 0)
  const tops = new Set(frames.filter((f) => f.height > 0).map((f) => f.top))
  let gap = 0
  for (let i = 1; i < frames.length; i++) gap = Math.max(gap, (frames[i] as Frame).t - (frames[i - 1] as Frame).t)
  const last = frames[frames.length - 1] as Frame
  return {
    firstRowsMs: round(target?.t ?? NaN),
    settledMs: round((frames[settledAt] as Frame).t),
    clickBlockedMs: round(s.clickBlockedMs),
    distinctScrollTops: tops.size,
    firstScrollTop: target?.top ?? NaN,
    finalScrollTop: last.top,
    atEnd: Math.abs(last.top + last.client - last.height) <= 2,
    worstFrameGapMs: round(gap),
    commits: s.commits,
    commitMs: round(s.commitMs),
    rowsMounted: s.after.rows,
    transcriptDom: s.after.transcriptDom,
  }
}

