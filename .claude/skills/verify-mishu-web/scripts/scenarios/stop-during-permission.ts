import { startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario } from '../scenario.ts'

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

const statusOf = (page: Page, id: string) =>
  page.eval<string>(`fetch("/api/sessions").then((r) => r.json()).then((body) => body.sessions.find((s) => s.id === ${JSON.stringify(id)}).status)`)

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('stop-during-permission needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const open = async (message: string): Promise<string> => {
    await page.goto(`${base}?theme=light#/new`)
    await startSessionFromWelcome({ page, message, folder: info.workspace, agent: 'fake' })
    return page.eval<string>('decodeURIComponent(location.hash.slice("#/sessions/".length))')
  }

  const asked = await open('ask now wait')
  await page.waitForSelector('[data-testid="approval-card"]', 15000)
  check('the card replaces the composer, so Stop has to live on the card', (await page.count('[data-testid="composer"]')) === 0)
  await shot('card')
  await page.click('[data-testid="approval-stop"]')
  await page.waitFor('document.querySelector("[data-testid=approval-card]") === null', 15000)
  await page.waitForSelector('[data-testid="composer"]')
  check('Stop removes the card and the composer returns', (await page.count('[data-testid="approval-card"]')) === 0 && (await page.count('[data-testid="composer"]')) === 1)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  check('the working row and the Stop button are gone', (await page.count('[data-testid="working-row"]')) + (await page.count('[data-testid="stop-button"]')) === 0)
  const askedStatus = await statusOf(page, asked)
  check('the session is idle on the server', askedStatus === 'idle', askedStatus)
  await shot('stopped')
  await page.reload()
  await page.waitForSelector('[data-testid="user-bubble"]', 15000)
  await page.waitForSelector('[data-testid="composer"]')
  check('after a reload no card is open and the session is idle', (await page.count('[data-testid="approval-card"]')) === 0 && (await page.count('[data-testid="working-row"]')) === 0)

  const late = await open('ask after-stop wait')
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent === "waiting for stop")', 15000)
  check('before Stop no card is open', (await page.count('[data-testid="approval-card"]')) === 0)
  await page.click('[data-testid="stop-button"]')
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null', 15000)
  await sleep(1500)
  check('a request that arrives after Stop never shows a card', (await page.count('[data-testid="approval-card"]')) === 0)
  const lateStatus = await statusOf(page, late)
  check('the composer is back and the session is idle', (await page.count('[data-testid="composer"]')) === 1 && lateStatus === 'idle', lateStatus)
  await page.reload()
  await page.waitForSelector('[data-testid="user-bubble"]', 15000)
  await page.waitForSelector('[data-testid="composer"]')
  check('after a reload no card is left open', (await page.count('[data-testid="approval-card"]')) === 0)
  await shot('late-request')
}
