import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { reserveFreePort } from '../../../../scripts/verify/ports.ts'

const EVAL_STALL_MS = 3000

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

interface CdpReply {
  id?: number
  method?: string
  params?: unknown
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
  readonly events: { method: string; params: unknown }[] = []
  readonly #handlers = new Map<string, (params: unknown) => void>()

  constructor(socket: WebSocket) {
    this.#socket = socket
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as CdpReply
      if (message.id === undefined) {
        this.events.push({ method: message.method ?? '', params: message.params })
        this.#handlers.get(message.method ?? '')?.(message.params)
        return
      }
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

  onEvent(method: string, handler: (params: unknown) => void): void {
    this.#handlers.set(method, handler)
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

  async goBack(): Promise<void> {
    const { currentIndex, entries } = (await this.send('Page.getNavigationHistory')) as { currentIndex: number; entries: { id: number }[] }
    const previous = entries[currentIndex - 1]
    if (previous === undefined) throw new Error('goBack: there is no previous history entry')
    await this.send('Page.navigateToHistoryEntry', { entryId: previous.id })
  }

  async waitFor(expression: string, timeoutMs = 10000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      try {
        const settled = await Promise.race([this.eval(expression), sleep(EVAL_STALL_MS).then(() => false)])
        if (settled) return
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

  waitNotHidden(selector: string): Promise<void> {
    return this.waitFor(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el === null || getComputedStyle(el).visibility !== 'hidden' })()`, 5000)
  }

  waitStill(selector: string): Promise<void> {
    return this.eval<void>(`new Promise((resolve) => {
      const el = document.querySelector(${JSON.stringify(selector)})
      let last = ''
      let still = 0
      const give = setTimeout(resolve, 1500)
      const tick = () => {
        const r = el?.getBoundingClientRect()
        const now = r === undefined ? '' : [r.x, r.y, r.width, r.height].join()
        still = now === last ? still + 1 : 0
        last = now
        if (still >= 3) { clearTimeout(give); resolve(undefined) } else requestAnimationFrame(tick)
      }
      tick()
    })`)
  }

  async click(selector: string): Promise<void> {
    await this.waitNotHidden(selector)
    await this.waitStill(selector)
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

  async wheel(selector: string, deltaY: number): Promise<void> {
    const box = await this.eval<Box | null>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)})
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })()`)
    if (!box) throw new Error(`wheel: no element for ${selector}`)
    await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY })
  }

  async rightClickAt(x: number, y: number): Promise<void> {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', buttons: 2, clickCount: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', buttons: 0, clickCount: 1 })
  }

  async rightClick(selector: string, within?: { dx: number; dy: number }): Promise<void> {
    const box = await this.eval<{ x: number; y: number } | null>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)})
      if (!el) return null
      el.scrollIntoView({ block: 'center' })
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })()`)
    if (!box) throw new Error(`rightClick: no element for ${selector}`)
    await this.rightClickAt(box.x + (within?.dx ?? 0), box.y + (within?.dy ?? 0))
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

  async pasteImage(selector: string, image: { type: string; base64: string }): Promise<void> {
    await this.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: await this.eval<string>('location.origin') })
    await this.eval(`(async () => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(image.base64)}), (c) => c.charCodeAt(0))
      await navigator.clipboard.write([new ClipboardItem({ ${JSON.stringify(image.type)}: new Blob([bytes], { type: ${JSON.stringify(image.type)} }) })])
      document.querySelector(${JSON.stringify(selector)}).focus()
    })()`)
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 4, commands: ['paste'] })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 4 })
  }

  async dropFiles(selector: string, paths: readonly string[]): Promise<void> {
    const box = await this.eval<Box | null>(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect()
      return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null
    })()`)
    if (!box) throw new Error(`dropFiles: no element for ${selector}`)
    const data = { items: [], files: paths, dragOperationsMask: 1 }
    for (const type of ['dragEnter', 'dragOver', 'drop']) await this.send('Input.dispatchDragEvent', { type, x: box.x, y: box.y, data })
  }

  async setInputFiles(selector: string, paths: readonly string[]): Promise<void> {
    const { root } = (await this.send('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } }
    const { nodeId } = (await this.send('DOM.querySelector', { nodeId: root.nodeId, selector })) as { nodeId: number }
    if (nodeId === 0) throw new Error(`setInputFiles: no element for ${selector}`)
    await this.send('DOM.setFileInputFiles', { nodeId, files: paths })
  }

  async pressEnter(): Promise<void> {
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
  }

  async pressChord(key: string, code: string, windowsVirtualKeyCode: number, modifiers: number): Promise<void> {
    const event = { key, code, windowsVirtualKeyCode, modifiers }
    await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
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

export interface ChromeOptions {
  width?: number
  height?: number
  backForwardCache?: boolean
}

export async function launchChrome(options: ChromeOptions & { pidFile: string }): Promise<Browser> {
  const { width = 1440, height = 900, backForwardCache = false } = options
  const port = await reserveFreePort()
  const profile = mkdtempSync(join(tmpdir(), 'mishu-verify-chrome-'))
  const child = spawn(
    CHROME,
    ['--headless=new', `--remote-debugging-port=${String(port)}`, `--user-data-dir=${profile}`, `--window-size=${String(width)},${String(height)}`, '--hide-scrollbars', ...(backForwardCache ? [] : ['--disable-features=BackForwardCache']), 'about:blank'],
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
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  return {
    page,
    stop() {
      page.close()
      child.kill()
    },
  }
}
