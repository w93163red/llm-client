import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface Options {
  url: string
  name: string
  sends: string[]
  resize: { cols: number; rows: number } | null
  expect: string | null
  seconds: number
}

function parse(argv: readonly string[]): Options {
  const [url, name, ...rest] = argv
  if (url === undefined || name === undefined) throw new Error('usage: terminal-ws.ts <ws-url> <name> [--send LINE]... [--resize COLSxROWS] [--expect TEXT] [--seconds N]')
  const options: Options = { url, name, sends: [], resize: null, expect: null, seconds: 8 }
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i]
    const value = rest[i + 1] ?? ''
    if (flag === '--send') options.sends.push(value)
    else if (flag === '--expect') options.expect = value
    else if (flag === '--seconds') options.seconds = Number(value)
    else if (flag === '--resize') {
      const [cols, rows] = value.split('x').map(Number)
      options.resize = { cols: cols ?? 0, rows: rows ?? 0 }
    } else throw new Error(`unknown flag ${flag ?? ''}`)
  }
  return options
}

const options = parse(process.argv.slice(2))
const evidence = process.env['MISHU_VERIFY_EVID']
if (evidence === undefined) throw new Error('MISHU_VERIFY_EVID is not set; source .scratch/verify-server/current.env')

const cookie = process.env['MISHU_VERIFY_COOKIE']
const socket = cookie === undefined ? new WebSocket(options.url) : new WebSocket(options.url, { headers: { cookie } })
socket.binaryType = 'arraybuffer'
const decoder = new TextDecoder()
let output = ''
let received = 0
let synced: { from: number; cursor: number } | null = null
let exit: unknown = null
const controls: unknown[] = []
let acted = false
let judgedFrom = 0

const flat = () => output.slice(judgedFrom).replaceAll(/[\r\n]/g, '')
const matched = () => options.expect === null || flat().includes(options.expect)

const finish = (code: number): void => {
  const endCursor = synced === null ? null : synced.cursor + received
  const summary = { synced, endCursor, matched: matched(), exit, controls: controls.length, bytes: received }
  writeFileSync(join(evidence, `ws-${options.name}.txt`), `${JSON.stringify(summary)}\n---\n${output}`)
  console.log(JSON.stringify(summary))
  process.exit(code)
}

const timer = setTimeout(() => { finish(matched() ? 0 : 1) }, options.seconds * 1000)

socket.addEventListener('error', () => {
  console.error(`could not open ${options.url}`)
  clearTimeout(timer)
  process.exit(2)
})

socket.addEventListener('message', (message) => {
  const data = message.data as string | ArrayBuffer
  if (typeof data === 'string') {
    const control = JSON.parse(data) as { type: string; from?: number; cursor?: number }
    controls.push(control)
    if (control.type === 'synced') {
      synced = { from: control.from ?? 0, cursor: control.cursor ?? 0 }
      if (!acted) {
        acted = true
        if (options.sends.length > 0 || options.resize !== null) judgedFrom = output.length
        if (options.resize !== null) socket.send(JSON.stringify({ type: 'resize', ...options.resize }))
        for (const line of options.sends) socket.send(new TextEncoder().encode(`${line}\r`))
        if (options.expect !== null && matched()) setTimeout(() => { finish(0) }, 200)
      }
    } else if (control.type === 'exit') exit = control
    return
  }
  const bytes = new Uint8Array(data)
  if (synced !== null) received += bytes.length
  output += decoder.decode(bytes, { stream: true })
  if (acted && options.expect !== null && matched()) {
    clearTimeout(timer)
    setTimeout(() => { finish(0) }, 200)
  }
})

socket.addEventListener('close', () => {
  clearTimeout(timer)
  finish(matched() ? 0 : 1)
})
