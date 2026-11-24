import { SLOTS } from '@mishu/protocol'
import type { PluginName, SlotName, SlotPayload } from '@mishu/protocol'

export interface SlotContribution<S extends SlotName = SlotName> {
  readonly slot: S
  readonly plugin: PluginName
  readonly id: string
  readonly order: number
  readonly payload: SlotPayload<S>
}

export interface SlotView {
  list<S extends SlotName>(slot: S): readonly SlotContribution<S>[]
  readonly revision: number
  subscribe(listener: () => void): () => void
}

export class SlotRegistry implements SlotView {
  #entries: SlotContribution[] = []
  #revision = 0
  readonly #listeners = new Set<() => void>()
  readonly #report: (error: unknown) => void

  constructor(report: (error: unknown) => void) {
    this.#report = report
  }

  get revision(): number {
    return this.#revision
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  #changed(): void {
    this.#revision += 1
    for (const listener of this.#listeners) {
      try {
        listener()
      } catch (error) {
        this.#report(error)
      }
    }
  }

  add<S extends SlotName>(contribution: SlotContribution<S>): () => void {
    const { slot, plugin, id, payload } = contribution
    const parsed = SLOTS[slot].safeParse(payload)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      throw new TypeError(`${plugin}: invalid ${slot} payload for "${id}": ${issue?.message ?? 'invalid'}`)
    }
    if (this.#entries.some((e) => e.slot === slot && e.plugin === plugin && e.id === id)) {
      throw new Error(`${plugin}: ${slot} already has an entry "${id}"`)
    }
    this.#entries.push(contribution)
    this.#changed()
    return () => {
      if (!this.#entries.includes(contribution)) return
      this.#entries = this.#entries.filter((e) => e !== contribution)
      this.#changed()
    }
  }

  list<S extends SlotName>(slot: S): readonly SlotContribution<S>[] {
    return this.#entries
      .filter((e): e is SlotContribution<S> => e.slot === slot)
      .sort((a, b) => a.order - b.order || a.plugin.localeCompare(b.plugin) || a.id.localeCompare(b.id))
  }
}
