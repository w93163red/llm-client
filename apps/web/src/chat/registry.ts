import { SessionChat } from './session-chat.ts'
import type { ChatApi } from './session-chat.ts'

const KEPT_UNUSED = 4

export class ChatRegistry {
  readonly #api: ChatApi
  readonly #chats = new Map<string, SessionChat>()

  constructor(api: ChatApi) {
    this.#api = api
  }

  get(sessionId: string): SessionChat {
    let chat = this.#chats.get(sessionId)
    if (chat === undefined) {
      chat = new SessionChat(this.#api, sessionId)
      this.#chats.set(sessionId, chat)
    }
    return chat
  }

  retain(sessionId: string): SessionChat {
    const chat = this.get(sessionId)
    chat.retain()
    return chat
  }

  release(chat: SessionChat): void {
    chat.release()
    if (chat.retained > 0 || this.#chats.get(chat.sessionId) !== chat) return
    this.#chats.delete(chat.sessionId)
    this.#chats.set(chat.sessionId, chat)
    const unused = [...this.#chats.values()].filter((candidate) => candidate.retained === 0)
    for (const stale of unused.slice(0, Math.max(0, unused.length - KEPT_UNUSED))) this.forget(stale.sessionId)
  }

  forget(sessionId: string): void {
    const chat = this.#chats.get(sessionId)
    if (chat === undefined) return
    this.#chats.delete(sessionId)
    chat.dispose()
  }
}

const registries = new WeakMap<ChatApi, ChatRegistry>()

export function chatRegistry(api: ChatApi): ChatRegistry {
  let registry = registries.get(api)
  if (registry === undefined) {
    registry = new ChatRegistry(api)
    registries.set(api, registry)
  }
  return registry
}

export function forgetSessionChat(api: ChatApi, sessionId: string): void {
  chatRegistry(api).forget(sessionId)
}
