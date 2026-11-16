import { spawn } from 'node:child_process'
import { it } from 'vitest'

it('starts a child and forgets it', () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  console.log(`LEAKED_PID=${String(child.pid)}`)
})
