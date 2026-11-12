import { createHash, randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gradient, png, size, solid } from '../../../../../scripts/verify/png.ts'
import { sendInComposer, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const TRAY = '[data-testid="attachment"]'
const READY = '[data-testid="attachment"][data-state="ready"]'
const THUMBS = '[data-testid="user-images"] img'
const MESSAGE = 'textarea[aria-label="Message"]'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('attachments needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const fixtures = join(info.workspace, '..', 'attachments-fixtures')
  mkdirSync(fixtures, { recursive: true })
  const tint = [randomInt(40, 215), randomInt(40, 215), randomInt(40, 215)] as const
  const pasted = png(96, 64, solid(...tint))
  const dropped = png(80, 80, solid(tint[2], tint[0], tint[1]))
  const large = png(3136, 2000, gradient)
  const droppedPath = join(fixtures, 'dropped.png')
  const largePath = join(fixtures, 'large.png')
  writeFileSync(droppedPath, dropped)
  writeFileSync(largePath, large)
  const attachments = join(info.data, 'attachments')

  const session = await startFakeSession({ page, base, run: info, message: 'hello' })
  await page.waitFor('document.querySelector("[data-testid=attach-button]")?.disabled === false', 10000)
  check('the attach control is enabled because the agent reports image prompts', true)

  await page.pasteImage(MESSAGE, { type: 'image/png', base64: pasted.toString('base64') })
  await page.waitForSelector(READY, 10000)
  check('a pasted image appears in the tray, uploaded', (await page.count(TRAY)) === 1)
  await page.dropFiles('[data-testid="composer"]', [droppedPath])
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(READY)}).length === 2`, 10000)
  check('a dropped image file appears in the tray, uploaded', (await page.count(TRAY)) === 2)
  await shot('tray')

  await page.click('[data-testid="attachment-remove"]')
  check('remove takes one image out of the tray', (await page.count(TRAY)) === 1)
  await page.pasteImage(MESSAGE, { type: 'image/png', base64: pasted.toString('base64') })
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(READY)}).length === 2`, 10000)

  await page.click('[data-testid="attachment"] [data-testid="image-thumb"]')
  await page.waitForSelector('[data-testid="image-viewer-image"]')
  check('a tray thumbnail opens full size', (await page.eval<number>('document.querySelector("[data-testid=image-viewer-image]").naturalWidth')) > 0)
  await page.eval('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))')
  await page.waitFor('document.querySelector("[data-testid=image-viewer]") === null')

  await sendInComposer(page, 'what are these')
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.startsWith("saw 2 images"))', 15000)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  const said = (await page.texts('[data-testid="assistant-text"]')).find((text) => text.startsWith('saw 2 images')) ?? ''
  const sources = await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(THUMBS)})].map((img) => img.getAttribute('src'))`)
  const ids = sources.map((src) => src.split('/').pop() ?? '')
  const stored = ids.map((id) => readFileSync(join(attachments, `${id}.png`)))
  const expected = `saw 2 images: ${stored.map((bytes, i) => `image/png ${String(bytes.length)} bytes sha256 ${ids[i] ?? ''}`).join('; ')}`
  check('the user message shows two thumbnails', ids.length === 2, sources)
  check('the thumbnails loaded from the server', (await page.eval<boolean>(`[...document.querySelectorAll(${JSON.stringify(THUMBS)})].every((img) => img.naturalWidth > 0)`)))
  check('the agent confirms the exact mime type and byte count of the stored files', said === expected, { said, expected })
  check('each id is the sha256 of the bytes on disk', stored.every((bytes, i) => createHash('sha256').update(bytes).digest('hex') === ids[i]))
  await shot('sent')

  await page.click(`${THUMBS.replace(' img', '')} [data-testid="image-thumb"]`)
  await page.waitForSelector('[data-testid="image-viewer-image"]')
  check('a sent thumbnail opens full size', (await page.eval<number>('document.querySelector("[data-testid=image-viewer-image]").naturalWidth')) > 0)
  await page.eval('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))')

  const eventsFile = join(info.data, 'sessions', `${session.id}.events.jsonl`)
  await page.reload()
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(THUMBS)}).length === 2`, 15000)
  check('after a reload the thumbnails are still shown and load', await page.eval<boolean>(`[...document.querySelectorAll(${JSON.stringify(THUMBS)})].every((img) => img.complete && img.naturalWidth > 0)`))
  const log = readFileSync(eventsFile, 'utf8')
  check('the event log holds no data: URL and no base64 of the image', !log.includes('data:') && !log.includes(pasted.toString('base64').slice(0, 60)))
  const withImages = log.split('\n').filter((line) => line.includes('"kind":"user"') && !line.includes('"images":[]'))
  check('the user event carries references only', withImages.length === 1 && withImages.every((line) => line.includes('"mimeType":"image/png"') && !line.includes('"data"')), withImages.length)

  await page.pasteImage(MESSAGE, { type: 'image/png', base64: large.toString('base64') })
  await page.waitFor('document.querySelector("[data-testid=attachment][data-state=ready]") !== null', 30000)
  await page.waitFor('document.querySelector("[data-testid=send-button]")?.disabled === false', 30000)
  await sendInComposer(page, 'and this one')
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.startsWith("saw 1 image:"))', 15000)
  const bigId = (await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(THUMBS)})].map((img) => img.getAttribute('src'))`)).at(-1)?.split('/').pop() ?? ''
  const bigStored = readFileSync(join(attachments, `${bigId}.png`))
  const dimensions = size(bigStored)
  check('a 3136 x 2000 image is resized in the browser to a long edge of 1568', dimensions.width === 1568 && dimensions.height === 1000, dimensions)
  check('the resized image is under 3.75 MB', bigStored.length <= 3_750_000 && bigStored.length < large.length, bigStored.length)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null')

  await page.pasteImage(MESSAGE, { type: 'image/png', base64: pasted.toString('base64') })
  await page.waitForSelector(READY, 10000)
  await page.replaceText(MESSAGE, 'rejectimages please')
  await page.click('[data-testid="send-button"]')
  await page.waitFor('[...document.querySelectorAll("[role=alert]")].some((e) => e.textContent.startsWith("Not sent:"))', 15000)
  const alert = (await page.texts('[role="alert"]')).find((text) => text.startsWith('Not sent:')) ?? ''
  check('an agent that rejects the image gives a composer error with its reason', alert.includes('The current model does not support image input'), alert)
  check('the draft text is back in the composer', (await page.eval<string>(`document.querySelector(${JSON.stringify(MESSAGE)}).value`)) === 'rejectimages please')
  check('the attachment is back in the tray', (await page.count(READY)) === 1)
  await shot('rejected')
  await page.replaceText(MESSAGE, 'ok now')
  await page.click('[data-testid="send-button"]')
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].filter((e) => e.textContent.startsWith("saw 1 image:")).length === 2', 15000)
  check('the kept draft sends once the text no longer asks for a rejection', (await page.count(TRAY)) === 0)

  const before = readdirSync(attachments).filter((name) => ids.some((id) => name.startsWith(id)) || name.startsWith(bigId))
  const response = await fetch(`${base}api/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' })
  check('deleting the session answers 200', response.status === 200, response.status)
  const left = [...ids, bigId].filter((id) => existsSync(join(attachments, `${id}.png`)))
  check('the image files that only this session used are gone', before.length === 3 && left.length === 0, { before, left })
  check('the session files are gone', !existsSync(eventsFile) && !existsSync(join(info.data, 'sessions', `${session.id}.json`)))
  await page.reload()
  await page.waitFor('document.body.textContent.includes("Session not found")', 15000)
  check('the session no longer appears in the list', (await page.count(`[data-testid="session-row"][data-session-id="${session.id}"]`)) === 0)
}
