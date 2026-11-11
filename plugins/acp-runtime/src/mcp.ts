import type { McpServer } from '@agentclientprotocol/sdk'
import type { AgentId, SessionId } from '@mishu/protocol'

export interface McpSessionInfo {
  readonly id: SessionId
  readonly agent: AgentId
  readonly parent?: SessionId
}

export type McpServerSource = (session: McpSessionInfo) => readonly McpServer[]

export class McpServerRegistry {
  readonly #sources = new Set<McpServerSource>()

  add(source: McpServerSource): () => void {
    this.#sources.add(source)
    return () => {
      this.#sources.delete(source)
    }
  }

  forSession(session: McpSessionInfo): McpServer[] {
    return [...this.#sources].flatMap((source) => source(session))
  }
}
