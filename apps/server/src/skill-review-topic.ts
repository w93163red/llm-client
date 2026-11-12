import { watch } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import type { FSWatcher } from 'node:fs'
import { messageOf } from '@mishu/protocol'
import type { PluginManager } from '@mishu/plugin-host'
import { SkillReviewKey } from '@mishu/skill-review'
import type { ReviewLogEntry, ReviewSettings, SkillReviewService, SkillRow } from '@mishu/skill-review'
import type { AppTopic } from './app-events.ts'

export interface SkillReviewFrame {
  readonly settings: ReviewSettings
  readonly log: readonly ReviewLogEntry[]
  readonly skills: readonly SkillRow[]
}

const LIBRARY_QUIET_MS = 150

/**
 * The page needs the settings, the review log and the skill table together, and
 * the skill table is read from disk, so the frame is computed on a change and
 * `snapshot` hands out the last result. A change is a review ending, an
 * auto-update request (`poke`), a settings change (the plugin republishes its
 * settings slot, which notifies the plugin manager), the plugin appearing or
 * going away, or a file changing in the skill library.
 */
export class SkillReviewTopic implements AppTopic {
  readonly #manager: PluginManager
  readonly #stopFollowingPlugins: () => void
  readonly #report: (message: string) => void
  readonly #listeners = new Set<() => void>()
  #frame: string | null = null
  #current: SkillReviewFrame | null = null
  #service: SkillReviewService | undefined
  #unsubscribe: (() => void) | undefined
  #watcher: FSWatcher | undefined
  #watched: string | undefined
  #quiet: NodeJS.Timeout | undefined
  #running = false
  #again = false
  #closed = false

  constructor(manager: PluginManager, report: (message: string) => void = (message) => { console.error(message) }) {
    this.#manager = manager
    this.#report = report
    this.#stopFollowingPlugins = manager.subscribe(() => { void this.poke() })
  }

  snapshot(): SkillReviewFrame | null {
    return this.#current
  }

  subscribe(changed: () => void): () => void {
    this.#listeners.add(changed)
    return () => { this.#listeners.delete(changed) }
  }

  poke(): Promise<void> {
    if (this.#running) {
      this.#again = true
      return Promise.resolve()
    }
    this.#running = true
    return this.#refresh().finally(() => {
      this.#running = false
      if (this.#again && !this.#closed) {
        this.#again = false
        void this.poke()
      }
    })
  }

  close(): void {
    this.#closed = true
    this.#stopFollowingPlugins()
    this.#unsubscribe?.()
    this.#watcher?.close()
    clearTimeout(this.#quiet)
    this.#listeners.clear()
  }

  async #refresh(): Promise<void> {
    const service = this.#manager.host.service(SkillReviewKey)
    this.#follow(service)
    let next: SkillReviewFrame | null = null
    if (service) {
      try {
        const settings = service.settings()
        next = { settings, log: service.log(), skills: await service.skills() }
        await this.#watchLibrary(settings.library)
      } catch (error) {
        this.#report(`skill-review frame: ${messageOf(error)}`)
        return
      }
    }
    const text = JSON.stringify(next)
    if (text === this.#frame || this.#closed) return
    this.#frame = text
    this.#current = next
    for (const listener of this.#listeners) listener()
  }

  #follow(service: SkillReviewService | undefined): void {
    if (service === this.#service) return
    this.#unsubscribe?.()
    this.#service = service
    this.#unsubscribe = service?.subscribe(() => { void this.poke() })
    if (!service) this.#unwatch()
  }

  async #watchLibrary(library: string): Promise<void> {
    if (this.#watched === library) return
    this.#unwatch()
    this.#watched = library
    try {
      await mkdir(library, { recursive: true })
      this.#watcher = watch(library, { recursive: true }, () => {
        clearTimeout(this.#quiet)
        this.#quiet = setTimeout(() => { void this.poke() }, LIBRARY_QUIET_MS)
      })
      this.#watcher.on('error', () => { this.#watcher?.close() })
    } catch (error) {
      this.#report(`skill-review: cannot watch ${library}: ${messageOf(error)}`)
    }
  }

  #unwatch(): void {
    this.#watcher?.close()
    this.#watcher = undefined
    this.#watched = undefined
  }
}
