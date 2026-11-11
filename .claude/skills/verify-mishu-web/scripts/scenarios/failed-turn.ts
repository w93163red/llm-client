import { sendInComposer, startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const ERROR_ROW = '[data-testid="error-row"]'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const real = info.mode !== 'mock'
  const followUp = 'pong'
  await page.goto(real ? `${base}?theme=light#/new` : `${base}?mock=1&theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'please fail', ...(real ? { folder: info.workspace, agent: 'fake' } : {}) })
  await page.waitForSelector(ERROR_ROW, 15000)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null')
  const error = (await page.text(ERROR_ROW)) ?? ''
  check('the error is shown to the user', error.startsWith('Turn failed. ') && error.length > 'Turn failed. '.length, error)
  check('the failure names the cause the agent gave', !real || error === 'Turn failed. Internal error: scripted failure', error)
  check('the working row is gone', (await page.count('[data-testid="working-row"]')) === 0)
  check('the Stop button is gone', (await page.count('[data-testid="stop-button"]')) === 0)
  check('the composer is back', (await page.count('[data-testid="composer"]')) === 1 && (await page.count('[data-testid="approval-card"]')) === 0)
  const id = await page.eval<string>('decodeURIComponent(location.hash.slice("#/sessions/".length))')
  const failedDot = `[data-testid="session-row"][data-session-id="${id}"] [role="img"][aria-label="Failed"]`
  await page.waitForSelector(failedDot, 10000)
  check('the session row carries the Failed marker', true)
  await shot('failed')

  if (real) {
    await page.reload()
    await page.waitForSelector(ERROR_ROW, 15000)
    check('a reload replays the failure, labelled, once', (await page.count(ERROR_ROW)) === 1 && ((await page.text(ERROR_ROW)) ?? '') === error)
    check('a reload shows no working row and no Stop button', (await page.count('[data-testid="working-row"]')) + (await page.count('[data-testid="stop-button"]')) === 0)
  }

  await sendInComposer(page, followUp)
  const reply = real ? followUp : `You asked: "${followUp}".`
  await page.waitFor(`[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.includes(${JSON.stringify(reply)}))`, 15000)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  check('a new prompt after the failure runs normally', (await page.count('[data-testid="user-bubble"]')) === 2)
  check('the new reply arrived with no new error', (await page.count(ERROR_ROW)) === 1)
  await page.waitFor(`document.querySelector(${JSON.stringify(failedDot)}) === null`, 10000)
  check('the Failed marker is gone once the session recovered', true)
  await shot('recovered')
}
