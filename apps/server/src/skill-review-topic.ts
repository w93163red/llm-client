import { watch } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import type { FSWatcher } from 'node:fs'
import { messageOf } from '@mishu/protocol'
import type { PluginManager } from '@mishu/plugin-host'
import { SkillReviewKey } from '@mishu/skill-review'
import type { AgentSkillFolders, ReviewLogEntry, ReviewSettings, SkillReviewService, SkillRow, SkillSnapshot, SourceRow } from '@mishu/skill-review'
import type { AppTopic } from './app-events.ts'

export interface SkillReviewFrame {
  readonly settings: ReviewSettings
  readonly agentFolders: readonly AgentSkillFolders[]
  readonly log: readonly ReviewLogEntry[]
  readonly skills: readonly SkillRow[]
  readonly snapshots: readonly SkillSnapshot[]
  readonly sources: readonly SourceRow[]
}

const LIBRARY_QUIET_MS = 150

export class SkillReviewTopic implements AppTopic {
  readonly #manager: PluginManager
  readonly #stopFollowingPlugins: () => void
  readonly #report: (message: string) => void
  readonly #listeners = new Set<() => void>()
  #frame: string | null = null
  #current: SkillReviewFrame | null = null
  #service: SkillReviewService | undefined
  #unsubscribe: (() => void) | undefined
  #unsubscribeSources: (() => void) | undefined
  #watcher: FSWatcher | undefined
  #watched: string | undefined
  #quiet: NodeJS.Timeout | undefined
  #inflight: Promise<void> | undefined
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
    if (this.#inflight) {
      this.#again = true
      return this.#inflight
    }
    this.#inflight = this.#run().finally(() => { this.#inflight = undefined })
    return this.#inflight
  }

  close(): void {
    this.#closed = true
    this.#stopFollowingPlugins()
    this.#unsubscribe?.()
    this.#unsubscribeSources?.()
    this.#watcher?.close()
    clearTimeout(this.#quiet)
    this.#listeners.clear()
  }

  async #run(): Promise<void> {
    do {
      await this.#refresh()
    } while (this.#takeAgain() && !this.#closed)
  }

  #takeAgain(): boolean {
    const again = this.#again
    this.#again = false
    return again
  }

  async #refresh(): Promise<void> {
    const service = this.#manager.host.service(SkillReviewKey)
    this.#follow(service)
    let next: SkillReviewFrame | null = null
    if (service) {
      try {
        const settings = service.settings()
        next = { settings, agentFolders: service.agentFolders(), log: service.log(), skills: await service.skills(), snapshots: await service.snapshots(), sources: await service.sources() }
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
    this.#unsubscribeSources?.()
    this.#service = service
    this.#unsubscribe = service?.subscribe(() => { void this.poke() })
    this.#unsubscribeSources = service?.subscribeSources(() => { void this.poke() })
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
