import { fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall } from '@earendil-works/pi-ai'
import type { FauxProviderHandle, FauxResponseFactory } from '@earendil-works/pi-ai'
import { z } from 'zod'

// A scripted model for tests and the verification scripts, so a real Pi session runs with no login and no network. It reads the last user message:
//   call-tool <name> <json arguments>   one line per call; the calls run together
//   think <text>                        a thought, then the text
//   long                                a very long answer, to be stopped
// After tool results it answers `tool results:` with each one. Anything else is echoed.
const CALL = /^call-tool\s+(\S+)\s*(\{.*\})?\s*$/
const LONG_WORDS = 3000

const Args = z.record(z.string(), z.json())

function lastUserText(messages: Parameters<FauxResponseFactory>[0]['messages']): string {
  for (const message of messages.toReversed()) {
    if (message.role !== 'user') continue
    return typeof message.content === 'string' ? message.content : message.content.map((block) => (block.type === 'text' ? block.text : '')).join('')
  }
  return ''
}

function toolResults(messages: Parameters<FauxResponseFactory>[0]['messages']): string[] {
  const out: string[] = []
  for (const message of messages.toReversed()) {
    if (message.role === 'user') break
    if (message.role !== 'toolResult') continue
    const text = message.content.map((block) => (block.type === 'text' ? block.text : '')).join('')
    out.unshift(`${message.toolName}${message.isError ? ' failed' : ''}: ${text}`)
  }
  return out
}

const reply: FauxResponseFactory = (context) => {
  const results = toolResults(context.messages)
  if (results.length > 0) return fauxAssistantMessage(fauxText(`tool results:\n${results.join('\n')}`))
  const text = lastUserText(context.messages)
  const calls = text.split('\n').flatMap((line) => {
    const match = CALL.exec(line.trim())
    return match?.[1] === undefined ? [] : [fauxToolCall(match[1], Args.parse(JSON.parse(match[2] ?? '{}')))]
  })
  if (calls.length > 0) return fauxAssistantMessage(calls, { stopReason: 'toolUse' })
  if (text.startsWith('think ')) return fauxAssistantMessage([fauxThinking(`considering: ${text.slice(6)}`), fauxText(text.slice(6))])
  if (text.trim() === 'long') return fauxAssistantMessage(fauxText('word '.repeat(LONG_WORDS)))
  return fauxAssistantMessage(fauxText(text.toLowerCase().includes('pong') ? 'pong' : `echo: ${text}`))
}

export function scriptedProvider(): FauxProviderHandle {
  const faux = fauxProvider({
    tokensPerSecond: 150,
    models: [
      { id: 'scripted', name: 'Scripted', reasoning: true, input: ['text', 'image'] },
      { id: 'scripted-plain', name: 'Scripted without thinking', reasoning: false },
    ],
  })
  // The faux queue serves each response once, so every response queues the next.
  const next: FauxResponseFactory = (...args) => {
    faux.appendResponses([next])
    return reply(...args)
  }
  faux.setResponses([next])
  return faux
}
