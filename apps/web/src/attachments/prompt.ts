import type { PromptFile } from '@mishu/protocol'

export interface PromptAttachments {
  readonly images: readonly string[]
  readonly files: readonly PromptFile[]
  readonly mentions: readonly string[]
}

export const NO_ATTACHMENTS: PromptAttachments = { images: [], files: [], mentions: [] }
