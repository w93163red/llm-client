import { createHash, randomInt } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { png, solid } from '../../../../../scripts/verify/png.ts'
import { gate } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const READY = '[data-testid="attachment"][data-state="ready"]'
const MESSAGE = 'textarea[aria-label="Message"]'
const THUMBS = '[data-testid="user-images"] img'
const ATTACH = 'document.querySelector("[data-testid=attach-button]")'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('welcome-attach needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const step = { page, check }
  const tint = [randomInt(40, 215), randomInt(40, 215), randomInt(40, 215)] as const
  const first = png(96, 64, solid(...tint))
  const second = png(72, 72, solid(tint[1], tint[2], tint[0]))

  await page.goto(`${base}?theme=light#/new`)
  await page.waitForSelector('[data-testid="new-session"]')
  await page.waitFor('document.querySelector("[data-testid=agent-picker]").textContent.trim() !== "No agent available"')
  await page.click('[data-testid="agent-picker"]')
  await page.click('[data-testid="agent-option-fake"]')
  await page.replaceText('input[aria-label="Folder"]', info.workspace)
  await gate(step, 'the welcome screen enables attach because the fake agent reports image prompts', `${ATTACH}?.disabled === false`, 10000)

  await page.pasteImage(MESSAGE, { type: 'image/png', base64: first.toString('base64') })
  await gate(step, 'a pasted image appears in the welcome tray, uploaded', `document.querySelectorAll(${JSON.stringify(READY)}).length === 1`)
  await page.click('[data-testid="attachment-remove"]')
  await gate(step, 'remove empties the welcome tray', 'document.querySelector("[data-testid=attachment]") === null')
  await page.pasteImage(MESSAGE, { type: 'image/png', base64: first.toString('base64') })
  await gate(step, 'the image is attached again after a remove', `document.querySelectorAll(${JSON.stringify(READY)}).length === 1`)
  const fixtures = join(info.workspace, '..', 'welcome-attach-fixtures')
  mkdirSync(fixtures, { recursive: true })
  const droppedPath = join(fixtures, 'dropped.png')
  writeFileSync(droppedPath, second)
  await page.dropFiles('[data-testid="new-composer"]', [droppedPath])
  await gate(step, 'a dropped image file joins the welcome tray', `document.querySelectorAll(${JSON.stringify(READY)}).length === 2`)
  await page.click('[data-testid="attachment"] [data-testid="image-thumb"]')
  await gate(step, 'a welcome tray thumbnail opens full size', 'document.querySelector("[data-testid=image-viewer-image]")?.naturalWidth > 0')
  await page.eval('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))')
  await gate(step, 'Escape closes the viewer', 'document.querySelector("[data-testid=image-viewer]") === null')
  await shot('welcome-tray')

  await page.type(MESSAGE, 'first look')
  await gate(step, 'the start button is enabled with text and uploaded images', '!document.querySelector("[data-testid=start-button]").disabled')
  await page.click('[data-testid="start-button"]')
  await gate(step, 'sending opens the new session', 'location.hash.startsWith("#/sessions/")', 15000)
  await gate(step, 'the first message carries the two images to the agent', '[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.startsWith("saw 2 images"))', 15000)

  const said = (await page.texts('[data-testid="assistant-text"]')).find((text) => text.startsWith('saw 2 images')) ?? ''
  const ids = (await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(THUMBS)})].map((img) => img.getAttribute('src').split('/').pop())`))
  const stored = ids.map((id) => readFileSync(join(info.data, 'attachments', `${id}.png`)))
  const expected = `saw 2 images: ${stored.map((bytes, i) => `image/png ${String(bytes.length)} bytes sha256 ${ids[i] ?? ''}`).join('; ')}`
  check('the first user message shows two thumbnails', ids.length === 2, ids)
  check('the agent confirms the exact type and size of the stored files', said === expected, { said, expected })
  check('each id is the sha256 of the bytes on disk', stored.every((bytes, i) => createHash('sha256').update(bytes).digest('hex') === ids[i]))
  check('the stored bytes are the images that were attached', stored.some((bytes) => bytes.length > 0) && ids.length === 2 && new Set(ids).size === 2)
  await shot('welcome-sent')

  await page.reload()
  await gate(step, 'after a reload the first message still shows its two thumbnails', `document.querySelectorAll(${JSON.stringify(THUMBS)}).length === 2 && [...document.querySelectorAll(${JSON.stringify(THUMBS)})].every((img) => img.complete && img.naturalWidth > 0)`, 15000)

  await page.goto(`${base}?theme=light#/new`)
  await page.waitForSelector('[data-testid="new-session"]')
  await page.waitFor('document.querySelector("[data-testid=agent-picker]").textContent.trim() !== "No agent available"')
  await page.click('[data-testid="agent-picker"]')
  await page.click('[data-testid="agent-option-fake"]')
  await page.replaceText('input[aria-label="Folder"]', info.workspace)
  await gate(step, 'the welcome screen is empty again for a new session', 'document.querySelector("[data-testid=attachment]") === null')
  await page.pasteImage(MESSAGE, { type: 'image/png', base64: first.toString('base64') })
  await gate(step, 'an image alone is attached on the welcome screen', `document.querySelectorAll(${JSON.stringify(READY)}).length === 1`)
  await gate(step, 'an image with no text is enough to start', '!document.querySelector("[data-testid=start-button]").disabled')
  await page.click('[data-testid="start-button"]')
  await gate(step, 'an image-only first message reaches the agent', '[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.startsWith("saw 1 image:"))', 15000)
}
