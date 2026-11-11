import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const counter = join(process.env['MISHU_VERIFY_PICKER_STATE'] ?? '.', 'steal-port-picker.count')
const picks = existsSync(counter) ? Number(readFileSync(counter, 'utf8')) : 0
writeFileSync(counter, String(picks + 1))

const ports = execFileSync(process.execPath, [join(import.meta.dirname, 'free-port.ts'), '2'], { encoding: 'utf8' }).trim().split(' ')
if (picks === 0) {
  const thief = `setTimeout(() => require('node:net').createServer().listen(${ports[0] ?? ''}, '0.0.0.0'), 100); setTimeout(() => process.exit(0), 20000)`
  spawn(process.execPath, ['-e', thief], { detached: true, stdio: 'ignore' }).unref()
}
console.log(ports.join(' '))
