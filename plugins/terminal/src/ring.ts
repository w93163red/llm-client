export const RING_CAPACITY = 2 * 1024 * 1024

const CONTINUATION_BYTE = 0b1000_0000
const CONTINUATION_MASK = 0b1100_0000

export interface Replay {
  readonly from: number
  readonly chunks: readonly Buffer[]
}

export class Ring {
  readonly #capacity: number
  #chunks: Buffer[] = []
  #size = 0
  #start = 0

  constructor(capacity: number = RING_CAPACITY) {
    this.#capacity = capacity
  }

  get cursor(): number {
    return this.#start + this.#size
  }

  append(chunk: Buffer): void {
    if (chunk.length === 0) return
    this.#chunks.push(chunk)
    this.#size += chunk.length
    let excess = this.#size - this.#capacity
    while (excess > 0) {
      const first = this.#chunks[0]
      if (first === undefined) break
      const drop = Math.min(excess, first.length)
      if (drop === first.length) this.#chunks.shift()
      else this.#chunks[0] = first.subarray(drop)
      this.#size -= drop
      this.#start += drop
      excess -= drop
    }
  }

  replayFrom(cursor: number | undefined): Replay {
    const requested = cursor ?? 0
    const wanted = Math.min(Math.max(requested, this.#start), this.cursor)
    let skip = wanted - this.#start
    const chunks: Buffer[] = []
    for (const chunk of this.#chunks) {
      if (skip >= chunk.length) {
        skip -= chunk.length
        continue
      }
      chunks.push(skip === 0 ? chunk : chunk.subarray(skip))
      skip = 0
    }
    return requested < this.#start ? this.#trimToCharacterStart({ from: wanted, chunks }) : { from: wanted, chunks }
  }

  #trimToCharacterStart(replay: Replay): Replay {
    let from = replay.from
    const chunks = [...replay.chunks]
    while (chunks[0] !== undefined) {
      const head: Buffer = chunks[0]
      let i = 0
      while (i < head.length && ((head[i] ?? 0) & CONTINUATION_MASK) === CONTINUATION_BYTE) i++
      from += i
      if (i < head.length) {
        chunks[0] = head.subarray(i)
        break
      }
      chunks.shift()
    }
    return { from, chunks }
  }
}
