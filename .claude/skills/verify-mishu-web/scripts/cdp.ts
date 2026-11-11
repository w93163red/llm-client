import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

interface CdpReply {
  id: number
  result?: unknown
  error?: { message: string }
}

interface EvalResult {
  result: { value?: unknown }
  exceptionDetails?: { text: string; exception?: { description?: string } }
}

interface Box {
  x: number
  y: number
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => { resolve(port) })
    })
  })
}

async function pageSocketUrl(port: number): Promise<string> {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const targets = (await (await fetch(`http://127.0.0.1:${String(port)}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[]
      const page = targets.find((target) => target.type === 'page')
      if (page) return page.webSocketDebuggerUrl
    } catch {
      await sleep(250)
    }
  }
  throw new Error('Chrome did not expose a page target')
}

export class Page {
  readonly #socket: WebSocket
  #nextId = 1
  readonly #pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()

  constructor(socket: WebSocket) {
    this.#socket = socket
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as CdpReply
      const waiter = this.#pending.get(message.id)
      if (!waiter) return
      this.#pending.delete(message.id)
      if (message.error) waiter.reject(new Error(message.error.message))
      else waiter.resolve(message.result)
    })
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = this.#nextId++
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject })
      this.#socket.send(JSON.stringify({ id, method, params }))
    })
  }

  async eval<T = unknown>(expression: string): Promise<T> {
    const { result, exceptionDetails } = (await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })) as EvalResult
    if (exceptionDetails) throw new Error(`eval failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    return result.value as T
  }

  async goto(url: string): Promise<void> {
    await this.send('Page.navigate', { url })
    await this.waitFor('document.readyState === "complete"', 15000)
  }

  async reload(): Promise<void> {
    await this.eval('window.__beforeReload = true')
    await this.send('Page.reload')
    await this.waitFor('window.__beforeReload === undefined && document.readyState === "complete"', 15000)
  }

  async waitFor(expression: string, timeoutMs = 10000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      try {
        if (await this.eval(expression)) return
      } catch {
        await sleep(0)
      }
      if (Date.now() > deadline) throw new Error(`timed out waiting for: ${expression}`)
      await sleep(100)
    }
  }

  async waitForSelector(selector: string, timeoutMs?: number): Promise<void> {
    await this.waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`, timeoutMs)
  }

  count(selector: string): Promise<number> {
    return this.eval<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`)
  }

  text(selector: string): Promise<string | null> {
    return this.eval<string | null>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`)
  }

  texts(selector: string): Promise<string[]> {
    return this.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent)`)
  }

  async click(selector: string): Promise<void> {
    const box = await this.eval<Box | null>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)})
      if (!el) return null
      el.scrollIntoView({ block: 'center' })
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })()`)
    if (!box) throw new Error(`click: no element for ${selector}`)
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y })
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 })
  }

  async type(selector: string, text: string): Promise<void> {
    await this.click(selector)
    await this.send('Input.insertText', { text })
  }

  async replaceText(selector: string, text: string): Promise<void> {
    await this.click(selector)
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).select()`)
    await this.send('Input.insertText', { text })
  }

  async pressEnter(): Promise<void> {
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
  }

  async screenshot(path: string): Promise<void> {
    const { data } = (await this.send('Page.captureScreenshot', { format: 'png' })) as { data: string }
    writeFileSync(path, Buffer.from(data, 'base64'))
  }

  async emulateColorScheme(scheme: 'light' | 'dark'): Promise<void> {
    await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
  }

  close(): void {
    this.#socket.close()
  }
}

export interface Browser {
  page: Page
  stop: () => void
}

export async function launchChrome(options: { pidFile: string; width?: number; height?: number }): Promise<Browser> {
  const { width = 1440, height = 900 } = options
  const port = await freePort()
  const profile = mkdtempSync(join(tmpdir(), 'mishu-verify-chrome-'))
  // Navigating away parks the old document in the back/forward cache with its open EventSource streams; two sockets leaked per navigation until Chrome stopped answering fetch.
  const child = spawn(
    CHROME,
    ['--headless=new', `--remote-debugging-port=${String(port)}`, `--user-data-dir=${profile}`, `--window-size=${String(width)},${String(height)}`, '--hide-scrollbars', '--disable-features=BackForwardCache', 'about:blank'],
    { stdio: 'ignore' },
  )
  writeFileSync(options.pidFile, String(child.pid))
  const socket = new WebSocket(await pageSocketUrl(port))
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => { resolve() }, { once: true })
    socket.addEventListener('error', () => { reject(new Error('could not open the CDP socket')) }, { once: true })
  })
  const page = new Page(socket)
  await page.send('Page.enable')
  await page.send('Runtime.enable')
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  return {
    page,
    stop() {
      page.close()
      child.kill()
    },
  }
}
