import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const state = process.env['MISHU_VERIFY_PICKER_STATE']
if (state === undefined) throw new Error('set MISHU_VERIFY_PICKER_STATE to a scratch directory for the pick counter')
const counter = join(state, 'steal-port-picker.count')
const picks = existsSync(counter) ? Number(readFileSync(counter, 'utf8')) : 0
writeFileSync(counter, String(picks + 1))

const ports = execFileSync(process.execPath, [join(import.meta.dirname, 'free-ports.ts'), process.argv[2] ?? '1'], { encoding: 'utf8' }).trim().split(' ')
const [stolen] = ports
if (stolen === undefined) throw new Error('free-ports.ts printed no port')
if (picks === 0) {
  const thief = `setTimeout(() => { for (const host of ['127.0.0.1', '0.0.0.0']) require('node:net').createServer().listen(${stolen}, host) }, 100); setTimeout(() => process.exit(0), 20000)`
  spawn(process.execPath, ['-e', thief], { detached: true, stdio: 'ignore' }).unref()
}
console.log(ports.join(' '))
