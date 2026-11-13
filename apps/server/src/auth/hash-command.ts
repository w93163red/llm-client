import type { Readable, Writable } from 'node:stream'
import { hashPassword, MIN_PASSWORD_LENGTH } from './password.ts'

interface Terminal extends Readable {
  readonly isTTY?: boolean
  setRawMode?(mode: boolean): unknown
}

async function readAll(input: Readable): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of input) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '')
}

function readHidden(input: Terminal, output: Writable, prompt: string): Promise<string> {
  output.write(prompt)
  input.setRawMode?.(true)
  input.setEncoding('utf8')
  input.resume()
  return new Promise((resolve, reject) => {
    let text = ''
    const finish = (settle: () => void) => {
      input.off('data', onData)
      input.setRawMode?.(false)
      input.pause()
      output.write('\n')
      settle()
    }
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n' || char === '\u0004') {
          finish(() => { resolve(text) })
          return
        }
        if (char === '\u0003') {
          finish(() => { reject(new Error('cancelled')) })
          return
        }
        text = char === '\u007f' ? text.slice(0, -1) : text + char
      }
    }
    input.on('data', onData)
  })
}

export async function runHashPassword(input: Terminal, output: Writable): Promise<void> {
  let password: string
  if (input.isTTY === true) {
    password = await readHidden(input, output, 'Password: ')
    if (password !== (await readHidden(input, output, 'Repeat it: '))) throw new Error('The two passwords differ.')
  } else {
    password = await readAll(input)
  }
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`The password needs at least ${String(MIN_PASSWORD_LENGTH)} characters.`)
  output.write(`${await hashPassword(password)}\n`)
}
