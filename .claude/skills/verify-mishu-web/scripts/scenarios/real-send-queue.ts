import { join } from 'node:path'
import { launchChrome } from '../cdp.ts'
import { gate, inBothThemes, MESSAGE, sessionIdOf, sleep, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const TITLE = `queue-${String(Date.now() % 1_000_000)}`
const ROWS = '[data-testid="queued-message"]'
const TEXTS = 'document.querySelectorAll("[data-testid=queued-text]")'
const queuedTexts = `[...${TEXTS}].map((e) => e.textContent).join("|")`
const bubbles = '[...document.querySelectorAll("[data-testid=user-bubble]")].map((b) => b.textContent).join("|")'
const RUNNING = 'document.querySelector("[data-testid=stop-button]") !== null'

async function queue(page: Parameters<Scenario>[0]['page'], text: string): Promise<void> {
  await page.replaceText(MESSAGE, text)
  await page.waitFor('!document.querySelector("[data-testid=send-button]").disabled')
  await page.click('[data-testid="send-button"]')
}

export const run: Scenario = async (context) => {
  const { page, base, run: info, check, shot } = context
  if (info.mode === 'mock') throw new Error('real-send-queue needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await startFakeSession({ page, base, run: info, message: TITLE })
  const id = await sessionIdOf(page)

  await page.replaceText(MESSAGE, 'slow')
  await page.click('[data-testid="send-button"]')
  await gate(context, 'the first turn runs and the composer offers Stop', RUNNING, 8000)

  await page.replaceText(MESSAGE, 'second thing')
  check('while the turn runs the composer says it queues', (await page.eval<string>('document.querySelector("[data-testid=send-button]").title')).startsWith('Queue for after this turn'))
  check('the box placeholder says it queues', (await page.eval<string>(`document.querySelector(${JSON.stringify(MESSAGE)}).placeholder`)).startsWith('Queue a message'))
  await page.click('[data-testid="send-button"]')
  await gate(context, 'the message shows above the composer as queued', `${TEXTS}.length === 1`, 5000)
  check('the box is empty and no failure is shown', (await page.eval<boolean>(`document.querySelector(${JSON.stringify(MESSAGE)}).value === '' && document.querySelector('[role=alert]') === null`)))
  check('the queued text is the message', (await page.eval<string>(queuedTexts)) === 'second thing')
  check('it is not in the transcript yet', !(await page.eval<string>(bubbles)).includes('second thing'))
  check('Stop is offered again for the empty box', await page.eval<boolean>(RUNNING))

  await queue(page, 'third thing')
  await gate(context, 'a second message queues behind the first', `${queuedTexts} === 'second thing|third thing'`, 5000)
  check('the heading counts them', (await page.text('[data-testid="queued-messages"]'))?.includes('(2)') === true)
  await inBothThemes(context, 'two-queued')

  const second = await launchChrome({ pidFile: join(info.scratch, 'chrome-second-device.pid') })
  try {
    await second.page.goto(`${base}?theme=light#/sessions/${id}`)
    await gate({ page: second.page, check }, 'a second browser (another device) sees the same queue', `${queuedTexts} === 'second thing|third thing'`, 8000)

    await page.click(`${ROWS}:first-child [data-testid="queued-edit"]`).catch(async () => { await page.click('[data-testid="queued-edit"]') })
    await gate(context, 'Edit opens an editor with the text', 'document.querySelector("[data-testid=queued-edit-input]")?.value === "second thing"', 3000)
    await page.replaceText('[data-testid="queued-edit-input"]', 'second thing, changed')
    await shot('editing')
    await page.click('[data-testid="queued-save"]')
    await gate(context, 'Save closes the editor and shows the new text', `document.querySelector("[data-testid=queued-edit-input]") === null && ${queuedTexts} === 'second thing, changed|third thing'`, 5000)
    await gate({ page: second.page, check }, 'the second browser shows the changed text', `${queuedTexts} === 'second thing, changed|third thing'`, 8000)

    await page.eval('document.querySelectorAll("[data-testid=queued-remove]")[1].click()')
    await gate(context, 'Remove takes the third message out', `${queuedTexts} === 'second thing, changed'`, 5000)
    await gate({ page: second.page, check }, 'the second browser no longer shows it', `${queuedTexts} === 'second thing, changed'`, 8000)
    await second.page.screenshot(join(info.scratch, 'second-device.png'))

    await gate(context, 'the turn ends and the queued message is sent', `${queuedTexts} === '' && ${bubbles}.includes('second thing, changed')`, 20000)
    check('the removed message was never sent', !(await page.eval<string>(bubbles)).includes('third thing'))
    await gate({ page: second.page, check }, 'the second browser shows it in its transcript too', `${bubbles}.includes('second thing, changed')`, 8000)
    await gate(context, 'the second turn answers', 'document.querySelector("[data-testid=stop-button]") === null && document.querySelector("[data-testid=working-row]") === null', 15000)
    await shot('delivered')
  } finally {
    second.stop()
  }

  await page.replaceText(MESSAGE, 'slow')
  await page.click('[data-testid="send-button"]')
  await gate(context, 'another turn runs', RUNNING, 8000)
  await queue(page, 'after the reload')
  await gate(context, 'it is queued', `${queuedTexts} === 'after the reload'`, 5000)
  await page.reload()
  await gate(context, 'after a reload the queue is still there', `${queuedTexts} === 'after the reload'`, 8000)
  await shot('after-reload')
  await gate(context, 'and it is sent after the turn', `${queuedTexts} === '' && ${bubbles}.endsWith('after the reload')`, 20000)

  await page.replaceText(MESSAGE, 'slow')
  await page.click('[data-testid="send-button"]')
  await gate(context, 'a turn runs for the Stop case', RUNNING, 8000)
  await queue(page, 'sent after stop')
  await gate(context, 'the message is queued', `${queuedTexts} === 'sent after stop'`, 5000)
  await page.click('[data-testid="stop-button"]')
  await gate(context, 'after Stop the queue shows as paused with Resume queue', 'document.querySelector("[data-testid=queued-messages]")?.dataset.paused === "true" && document.querySelector("[data-testid=queued-resume]") !== null', 8000)
  check('the heading says nothing is sent until the user resumes', ((await page.text('[data-testid="queued-messages"]')) ?? '').includes('Queue paused after Stop (1). Nothing is sent until you resume it.'))
  check('Edit and Remove are still offered', (await page.count('[data-testid="queued-edit"]')) === 1 && (await page.count('[data-testid="queued-remove"]')) === 1)
  check('the composer shows Send, not Stop', await page.eval<boolean>('document.querySelector("[data-testid=stop-button]") === null'))
  await inBothThemes(context, 'paused')
  await sleep(3500)
  check('3.5 s after Stop the queued message has not been sent and the session is idle', await page.eval<boolean>(`!${bubbles}.endsWith('sent after stop') && document.querySelector("[data-testid=working-row]") === null && ${queuedTexts} === 'sent after stop'`))
  await page.click('[data-testid="queued-resume"]')
  await gate(context, 'Resume queue sends the queued message', `${bubbles}.endsWith('sent after stop')`, 15000)
  await gate(context, 'the queue is empty and not paused afterwards', `${queuedTexts} === '' && document.querySelector("[data-testid=queued-resume]") === null`, 15000)
  await shot('resumed')

  await page.replaceText(MESSAGE, 'slow')
  await page.click('[data-testid="send-button"]')
  await gate(context, 'a turn runs for the typed-after-Stop case', RUNNING, 8000)
  await queue(page, 'older queued')
  await gate(context, 'the older message is queued', `${queuedTexts} === 'older queued'`, 5000)
  await page.click('[data-testid="stop-button"]')
  await gate(context, 'the queue is paused again', 'document.querySelector("[data-testid=queued-messages]")?.dataset.paused === "true"', 8000)
  await page.replaceText(MESSAGE, 'typed after stop')
  await page.click('[data-testid="send-button"]')
  await gate(context, 'a message typed while the queue is paused is sent at once', `${bubbles}.endsWith('typed after stop')`, 15000)
  await gate(context, 'the turn of the typed message ends', 'document.querySelector("[data-testid=stop-button]") === null && document.querySelector("[data-testid=working-row]") === null', 15000)
  check('the older message is still queued and the queue is still paused', await page.eval<boolean>(`${queuedTexts} === 'older queued' && document.querySelector("[data-testid=queued-messages]").dataset.paused === "true"`))
  await page.click('[data-testid="queued-remove"]')
  await gate(context, 'removing the last queued message clears the pause', `document.querySelector("[data-testid=queued-messages]") === null`, 8000)

  await page.replaceText(MESSAGE, 'slow')
  await page.click('[data-testid="send-button"]')
  await gate(context, 'a turn runs for the failure case', RUNNING, 8000)
  await page.eval(`(() => {
    const real = window.fetch
    window.fetch = (input, init) => {
      if (String(input).endsWith('/prompt') && init?.method === 'POST') {
        return Promise.resolve(new Response(JSON.stringify({ error: { code: 'conflict', message: 'the agent has not yet finished stopping the previous turn; try again in a moment' } }), { status: 409, headers: { 'content-type': 'application/json' } }))
      }
      return real(input, init)
    }
  })()`)
  await queue(page, 'will fail')
  await gate(context, 'a failed send shows the server reason', 'document.querySelector("[role=alert]")?.textContent === "Not sent: the agent has not yet finished stopping the previous turn; try again in a moment. Your text is back in the box."', 5000)
  check('the text is back in the box', await page.eval<boolean>(`document.querySelector(${JSON.stringify(MESSAGE)}).value === 'will fail'`))
  await shot('failure-reason')
  await page.reload()
  await sleep(100)
}
