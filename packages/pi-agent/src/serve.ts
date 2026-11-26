import { Readable, Writable } from 'node:stream'
import { ndJsonStream } from '@agentclientprotocol/sdk'
import { createPiAgent } from './agent.ts'
import type { PiHost } from './pi.ts'

// Speaks ACP on stdin and stdout until the client goes away. stdout belongs to the protocol, so anything Pi or an extension logs goes to stderr.
export function serve(host: PiHost): void {
  const toStderr = (...args: unknown[]): void => {
    console.error(...args)
  }
  console.log = toStderr
  console.info = toStderr
  console.debug = toStderr
  const { app, close } = createPiAgent({ host })
  const connection = app.connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)))
  const stop = async (): Promise<void> => {
    await close().catch((error: unknown) => {
      console.error('closing the Pi sessions failed:', error)
    })
    process.exit(0)
  }
  process.once('SIGTERM', () => void stop())
  void connection.closed.then(stop)
}
