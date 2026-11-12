import { gate, sessionIdOf, startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const ERROR_ROW = '[data-testid="error-row"]'
const NOTICE_ROW = '[data-testid="notice-row"]'
const PICK_MODEL = '[data-testid="error-pick-model"]'
const MODEL_MENU = '[data-testid="config-menu-model"]'
const REQUESTED = 'Requested 18451'

const occurrences = (page: Parameters<Scenario>[0]['page']): Promise<number> =>
  page.eval<number>(`document.querySelector('[data-testid="transcript"]').textContent.split(${JSON.stringify(REQUESTED)}).length - 1`)

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('codex-rate-limit needs a real-server run: launch with MISHU_DEV_FAKE_CODEX=1 MISHU_VERIFY_MODE=real')
  await page.goto(`${base}?theme=light#/new`)
  const codexIsFake = await page.eval<boolean>('fetch("/api/agents").then((r) => r.json()).then((b) => b.agents.find((a) => a.id === "codex")?.env?.MISHU_FAKE_PROFILE === "codex")')
  if (!codexIsFake) throw new Error('codex-rate-limit needs the fake Codex profile: launch with MISHU_DEV_FAKE_CODEX=1')

  await startSessionFromWelcome({ page, message: 'ratelimit', folder: info.workspace, agent: 'codex' })
  await gate({ page, check }, 'the failure reaches the transcript', `document.querySelector(${JSON.stringify(ERROR_ROW)}) !== null`, 15000)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null', 15000)
  await shot('rate-limit-light')

  check('exactly one error row', (await page.count(ERROR_ROW)) === 1)
  check('the limit appears once in the whole transcript', (await occurrences(page)) === 1, await occurrences(page))
  check('the agent text is not repeated as an assistant message', (await page.count('[data-testid="assistant-text"]')) === 0)
  check('the transport warning is its own notice', (await page.texts(NOTICE_ROW)).join('|') === 'Falling back from WebSockets to HTTPS transport.', await page.texts(NOTICE_ROW))
  check('the error text does not carry the warning', !((await page.text(ERROR_ROW)) ?? '').includes('Falling back'))
  check('the error offers to choose another model', (await page.count(PICK_MODEL)) === 1)

  await page.click(PICK_MODEL)
  await gate({ page, check }, 'Choose another model opens the model picker', `document.querySelector(${JSON.stringify(MODEL_MENU)}) !== null`)
  await shot('model-picker-open')
  await page.pressChord('Escape', 'Escape', 27, 0)
  await page.pressChord('Escape', 'Escape', 27, 0)
  await gate({ page, check }, 'Escape closes the picker', 'document.querySelector("[data-testid=config-popover]") === null')

  const id = await sessionIdOf(page)
  await page.reload()
  await page.waitForSelector(ERROR_ROW, 15000)
  check('a reload replays the same single error row', (await page.count(ERROR_ROW)) === 1 && (await occurrences(page)) === 1 && (await page.count(NOTICE_ROW)) === 1)
  await page.goto(`${base}?theme=dark#/sessions/${id}`)
  await page.waitForSelector(ERROR_ROW, 15000)
  await shot('rate-limit-dark')
}
