import { NO_ATTACHMENTS, SessionError } from '@mishu/acp-runtime'
import type { SessionService, Submission } from '@mishu/acp-runtime'
import { formatActionMessage, messageKeyOf } from '@mishu/protocol'
import type { A2uiAction, ActionSummary, UiMessage, UiPlacement } from '@mishu/protocol'
import { checkCall, liveSurfaces } from './check.ts'

export const MAX_CONTEXT_BYTES = 64 * 1024

export interface Shown {
  readonly ok: boolean
  readonly text: string
}

export interface UiOptions {
  readonly sessions: SessionService
}

const accepted = (surfaces: readonly string[]): Shown => ({
  ok: true,
  text: `Shown to the user: ${surfaces.join(', ')}. Do not wait for it. If the user acts on it, the action arrives later as a user message that starts a turn.`,
})

export class Ui {
  readonly #sessions: SessionService

  constructor({ sessions }: UiOptions) {
    this.#sessions = sessions
  }

  show(sessionId: string, messages: readonly UiMessage[], placement?: UiPlacement): Shown {
    const session = this.#sessions.get(sessionId)
    if (session === undefined) return { ok: false, text: `unknown session ${sessionId}` }
    if (session.runningSince === undefined) return { ok: false, text: `session ${sessionId} is not running a turn, so show_ui is refused` }
    const checked = checkCall(liveSurfaces(this.#sessions.events(sessionId)), messages)
    if (!checked.ok) return checked
    this.#sessions.recordUi(sessionId, checked.surfaces.map((batch) => (
      placement !== undefined && batch.messages.some((message) => messageKeyOf(message) === 'createSurface') ? { ...batch, placement } : batch
    )))
    return accepted(checked.surfaces.map(({ surfaceId }) => surfaceId))
  }

  async act(sessionId: string, action: A2uiAction, summary?: ActionSummary): Promise<Submission> {
    if (this.#sessions.get(sessionId) === undefined) throw new SessionError('not-found', `no session ${sessionId}`)
    if (!liveSurfaces(this.#sessions.events(sessionId)).has(action.surfaceId)) {
      throw new SessionError('conflict', `the surface "${action.surfaceId}" is no longer shown in this session`)
    }
    if (Buffer.byteLength(JSON.stringify(action.context)) > MAX_CONTEXT_BYTES) throw new SessionError('bad-request', 'the action context is larger than 64 KiB')
    return await this.#sessions.submit(sessionId, formatActionMessage(action), NO_ATTACHMENTS, 'queue', 'a2ui', summary)
  }
}
