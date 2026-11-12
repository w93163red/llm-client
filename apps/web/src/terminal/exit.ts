import type { TerminalExit } from '@mishu/protocol'

export function describeExit(exit: TerminalExit, style: 'long' | 'short'): string {
  if (style === 'short') return exit.signal ?? `exit ${exit.code === null ? '?' : String(exit.code)}`
  if (exit.signal !== null) return `Process ended by ${exit.signal}`
  return `Process exited with code ${exit.code === null ? 'unknown' : String(exit.code)}`
}
