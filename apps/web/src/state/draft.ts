const drafts = new Map<string, string>()

export function setDraft(sessionId: string, text: string): void {
  if (text === '') drafts.delete(sessionId)
  else drafts.set(sessionId, text)
}

export function peekDraft(sessionId: string): string | undefined {
  return drafts.get(sessionId)
}

export function takeDraft(sessionId: string): string | undefined {
  const text = drafts.get(sessionId)
  drafts.delete(sessionId)
  return text
}
