import { fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall } from '@earendil-works/pi-ai'
import type { FauxProviderHandle, FauxResponseFactory } from '@earendil-works/pi-ai'
import { z } from 'zod'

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

function remembered(messages: Parameters<FauxResponseFactory>[0]['messages']): string {
  const lines = messages.slice(0, -1).flatMap((message) => {
    if (message.role === 'assistant' || message.role === 'system') return []
    const text = typeof message.content === 'string' ? message.content : message.content.map((block) => (block.type === 'text' ? block.text : '')).join('')
    return [message.role === 'toolResult' ? `${message.toolName}: ${text}` : text]
  })
  return `remembered:\n${lines.join('\n')}`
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
  if (text.trim() === 'recall') return fauxAssistantMessage(fauxText(remembered(context.messages)))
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
  const replyAndRequeue: FauxResponseFactory = (...args) => {
    faux.appendResponses([replyAndRequeue])
    return reply(...args)
  }
  faux.setResponses([replyAndRequeue])
  return faux
}
