import { join } from 'node:path'
import { launchChrome } from '../cdp.ts'
import type { Page } from '../cdp.ts'
import { eventLogOf, gate, inBothThemes, MESSAGE, pressQueueKey, sessionIdOf, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'

const TITLE = `queue-${String(Date.now() % 1_000_000)}`
const ROWS = '[data-testid="queued-message"]'
const BLOCK = '[data-testid="queued-messages"]'
const TEXTS = 'document.querySelectorAll("[data-testid=queued-text]")'
const queuedTexts = `[...${TEXTS}].map((e) => e.textContent).join("|")`
const bubbles = '[...document.querySelectorAll("[data-testid=user-bubble]")].map((b) => b.textContent).join("|")'
const replies = '[...document.querySelectorAll("[data-testid=assistant-text]")].map((b) => b.textContent).join("|")'
const RUNNING = 'document.querySelector("[data-testid=stop-button]") !== null'
const TURN_ENDED = 'document.querySelector("[data-testid=stop-button]") === null && document.querySelector("[data-testid=working-row]") === null'
const STEERED_HINT = /^Sends now\. (Option|Alt)\+Enter queues it\.$/
const STEERED_TITLE = /^Send now \(Enter\)\. (Option|Alt)\+Enter queues it for after this turn$/
const FITS = `(() => {
  const hint = document.querySelector("[data-testid=composer-delivery]")
  if (hint === null) return false
  const send = document.querySelector("[data-testid=send-button]").getBoundingClientRect()
  const agent = document.querySelector("[data-testid=composer-agent]").getBoundingClientRect()
  const box = hint.getBoundingClientRect()
  return hint.scrollWidth <= hint.clientWidth && box.height < 24 && box.left >= agent.right && box.right <= send.left
})()`

async function queue(page: Page, text: string): Promise<void> {
  await page.replaceText(MESSAGE, text)
  await page.waitFor('!document.querySelector("[data-testid=send-button]").disabled')
  await page.click('[data-testid="send-button"]')
}

const HINT_FACTS = `(() => {
  const hint = document.querySelector("[data-testid=composer-delivery]")
  if (hint === null) return null
  const box = hint.getBoundingClientRect()
  const send = document.querySelector("[data-testid=send-button]").getBoundingClientRect()
  const agent = document.querySelector("[data-testid=composer-agent]").getBoundingClientRect()
  return { oneLine: box.height < 24, inside: box.left >= agent.right && box.right <= send.left, width: Math.round(box.width), truncated: hint.scrollWidth > hint.clientWidth }
})()`

async function inNarrowWindow({ page, check, shot }: Pick<ScenarioContext, 'page' | 'check' | 'shot'>, label: string): Promise<void> {
  if ((await page.count('[aria-label="Close side panel"]')) > 0) await page.click('[aria-label="Close side panel"]')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 820, height: 700, deviceScaleFactor: 1, mobile: false })
  try {
    await sleep(300)
    const facts = await page.eval<{ oneLine: boolean; inside: boolean; width: number; truncated: boolean } | null>(HINT_FACTS)
    check(`${label}: in a 820 px window with the side panel closed the hint stays on one line between the agent chip and the send button and keeps room to read`, facts !== null && facts.oneLine && facts.inside && facts.width >= 60, facts)
    await shot(`${label}-narrow`)
  } finally {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    await page.click('[aria-label="Show side panel"]')
    await page.click(MESSAGE)
  }
}

async function startSlowTurn(context: ScenarioContext, label: string): Promise<void> {
  await context.page.replaceText(MESSAGE, 'slow')
  await context.page.click('[data-testid="send-button"]')
  await gate(context, label, RUNNING, 8000)
}

async function startSession(context: ScenarioContext, agent: string, message: string): Promise<string> {
  const { page, base, run: info } = context
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message, folder: info.workspace, agent })
  await page.waitFor(`document.querySelector("[data-testid=assistant-text]")?.textContent === ${JSON.stringify(`echo: ${message}`)}`, 15000)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  return sessionIdOf(page)
}

const deliveryOf = (page: Page) =>
  page.eval<{ hint: string | null; placeholder: string; title: string; delivery: string | null }>(`({
    hint: document.querySelector("[data-testid=composer-delivery]")?.textContent ?? null,
    placeholder: document.querySelector(${JSON.stringify(MESSAGE)}).placeholder,
    title: document.querySelector("[data-testid=send-button]").title,
    delivery: document.querySelector("[data-testid=send-button]").getAttribute("data-delivery"),
  })`)

async function useSecondDevice(context: ScenarioContext, id: string, body: (second: Page) => Promise<void>): Promise<void> {
  const second = await launchChrome({ pidFile: join(context.run.scratch, 'chrome-second-device.pid') })
  try {
    await second.page.goto(`${context.base}?theme=light#/sessions/${id}`)
    await body(second.page)
  } finally {
    second.stop()
  }
}

async function sendsNow(context: ScenarioContext): Promise<void> {
  const { page, check, shot } = context
  const id = await startSession(context, 'fake', `${TITLE}-now`)

  check('an idle composer shows no delivery hint and no data-delivery', (await deliveryOf(page)).hint === null && (await deliveryOf(page)).delivery === null)
  await startSlowTurn(context, 'the steerable session runs a slow turn and the composer offers Stop')

  await page.replaceText(MESSAGE, 'steer me')
  const copy = await deliveryOf(page)
  check('while a steerable agent works the hint says Sends now and names the queue key', STEERED_HINT.test(copy.hint ?? ''), copy)
  check('the placeholder says the message goes to the running agent now', copy.placeholder.startsWith('Send a message to the running agent now…'), copy)
  check('the send button title says Send now and names the queue key', STEERED_TITLE.test(copy.title), copy)
  check('the send button says data-delivery now', copy.delivery === 'now', copy)
  check('the hint fits in the composer bar between the agent chip and the send button', await page.eval<boolean>(FITS))
  await inBothThemes(context, 'steerable-composer')
  await inNarrowWindow(context, 'steerable-composer')

  const sentAt = Date.now()
  await page.pressEnter()
  await gate(context, 'Enter puts the user bubble in the transcript at once', `${bubbles}.includes('steer me')`, 2000)
  check('the bubble appeared within 2 s of the key', Date.now() - sentAt < 2500, Date.now() - sentAt)
  check('the queue block stays empty and the box is empty with no failure', await page.eval<boolean>(`document.querySelector(${JSON.stringify(BLOCK)}) === null && document.querySelector(${JSON.stringify(MESSAGE)}).value === '' && document.querySelector('[role=alert]') === null`))
  await gate(context, 'the agent answers steered: steer me while the turn is still running', `${replies}.includes('steered: steer me') && ${RUNNING}`, 5000)
  check('the reply is a message of its own below the user bubble', await page.eval<boolean>(`(() => {
    const bubble = [...document.querySelectorAll('[data-testid=user-bubble]')].find((b) => b.textContent.includes('steer me'))
    const reply = [...document.querySelectorAll('[data-testid=assistant-text]')].find((b) => b.textContent.includes('steered: steer me'))
    return (bubble.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  })()`))
  await shot('steered')

  await useSecondDevice(context, id, async (other) => {
    await gate({ page: other, check }, 'a second browser shows the steered message and the agent reply', `${bubbles}.includes('steer me') && ${replies}.includes('steered: steer me')`, 8000)
    await gate(context, 'the turn ends', TURN_ENDED, 20000)
    const log = await eventLogOf(page, id)
    const at = log.findIndex((e) => e.kind === 'user' && e.text === 'steer me')
    const after = log.slice(at + 1).filter((e) => e.kind === 'status')
    check('the log has one user event for the steered message', log.filter((e) => e.kind === 'user' && e.text === 'steer me').length === 1)
    check('after it the log shows one turn end and no new turn start', after.length === 1 && after[0]?.status?.state === 'idle' && after[0].status.stopReason === 'end_turn', after)

    await startSlowTurn(context, 'a second slow turn runs for Option+Enter')
    await page.replaceText(MESSAGE, 'queue me')
    await pressQueueKey(page)
    await gate(context, 'Option+Enter puts the message in the queue block', `${queuedTexts} === 'queue me'`, 5000)
    check('the queue block keeps its heading', ((await page.text(BLOCK)) ?? '').includes('Queued, sent in order after this turn (1)'))
    check('the queued message is not in the transcript and is not steered', await page.eval<boolean>(`!${bubbles}.includes('queue me')`))
    await gate({ page: other, check }, 'a second browser sees the queued message', `${queuedTexts} === 'queue me'`, 8000)
    await shot('queued-with-option-enter')

    await page.replaceText(MESSAGE, 'now again')
    await page.pressEnter()
    await gate(context, 'Enter with a message already queued still sends the new one at once', `${bubbles}.includes('now again') && ${replies}.includes('steered: now again')`, 5000)
    check('the older queued message is still queued behind it', (await page.eval<string>(queuedTexts)) === 'queue me' && (await page.eval<boolean>(`!${bubbles}.includes('queue me')`)))
    await sleep(1500)
    check('1.5 s later the queued message has still not been sent or steered', await page.eval<boolean>(`!${replies}.includes('steered: queue me') && ${RUNNING}`))

    await gate(context, 'when the turn ends the queued message is sent', `${queuedTexts} === '' && ${bubbles}.endsWith('queue me')`, 25000)
    check('it was sent after the steered one', await page.eval<boolean>(`${bubbles}.indexOf('now again') < ${bubbles}.indexOf('queue me')`))
    await gate(context, 'the agent answers the queued message as a turn of its own', `${replies}.includes('echo: queue me')`, 15000)
    await gate({ page: other, check }, 'a second browser shows the delivered message', `${bubbles}.includes('queue me') && ${queuedTexts} === ''`, 8000)
    await gate(context, 'that turn ends', TURN_ENDED, 15000)
  })

  await startSlowTurn(context, 'a third slow turn runs for the refused steer')
  await page.replaceText(MESSAGE, 'refuse-steer please')
  await page.pressEnter()
  await gate(context, 'a steer the agent refuses shows an error row that quotes the message', 'document.querySelector("[data-testid=error-row]")?.textContent.includes("refuse-steer please") === true', 5000)
  check('the refused message stays in the transcript and the turn goes on', await page.eval<boolean>(`${bubbles}.includes('refuse-steer please') && ${RUNNING}`))
  await shot('steer-refused')
  await gate(context, 'the turn ends', TURN_ENDED, 20000)
}

async function queuesForNonSteerable(context: ScenarioContext): Promise<void> {
  const { page, run: info, check, shot } = context
  const agents = await page.eval<{ id: string; installed: boolean }[]>('fetch("/api/agents").then((r) => r.json()).then((b) => b.agents)')
  if (!agents.some((a) => a.id === 'opencode' && a.installed)) throw new Error('the non-steerable half needs the fake OpenCode: launch with MISHU_DEV_FAKE_MODES=1')
  const id = await startSession(context, 'opencode', `${TITLE}-queue`)

  await startSlowTurn(context, 'the non-steerable session runs a slow turn and the composer offers Stop')
  await page.replaceText(MESSAGE, 'second thing')
  const copy = await deliveryOf(page)
  check('while a non-steerable agent works the hint says it queues', copy.hint === 'Queues for after this turn.', copy)
  check('the send button title says it queues', copy.title.startsWith('Queue for after this turn'), copy)
  check('the box placeholder says it queues', copy.placeholder.startsWith('Queue a message for after this turn…'), copy)
  check('the send button says data-delivery queue', copy.delivery === 'queue', copy)
  check('the hint fits in the composer bar between the agent chip and the send button', await page.eval<boolean>(FITS))
  await inBothThemes(context, 'non-steerable-composer')
  await inNarrowWindow(context, 'non-steerable-composer')
  await page.pressEnter()
  await gate(context, 'the message shows above the composer as queued', `${TEXTS}.length === 1`, 5000)
  check('the box is empty and no failure is shown', (await page.eval<boolean>(`document.querySelector(${JSON.stringify(MESSAGE)}).value === '' && document.querySelector('[role=alert]') === null`)))
  check('the queued text is the message', (await page.eval<string>(queuedTexts)) === 'second thing')
  check('it is not in the transcript yet', !(await page.eval<string>(bubbles)).includes('second thing'))
  check('Stop is offered again for the empty box', await page.eval<boolean>(RUNNING))

  await page.replaceText(MESSAGE, 'third thing')
  await pressQueueKey(page)
  await gate(context, 'a second message queues behind the first (Option+Enter queues here too)', `${queuedTexts} === 'second thing|third thing'`, 5000)
  check('the heading counts them', (await page.text(BLOCK))?.includes('(2)') === true)
  await inBothThemes(context, 'two-queued')

  await useSecondDevice(context, id, async (other) => {
    await gate({ page: other, check }, 'a second browser (another device) sees the same queue', `${queuedTexts} === 'second thing|third thing'`, 8000)

    await page.click(`${ROWS}:first-child [data-testid="queued-edit"]`).catch(async () => { await page.click('[data-testid="queued-edit"]') })
    await gate(context, 'Edit opens an editor with the text', 'document.querySelector("[data-testid=queued-edit-input]")?.value === "second thing"', 3000)
    await page.replaceText('[data-testid="queued-edit-input"]', 'second thing, changed')
    await shot('editing')
    await page.click('[data-testid="queued-save"]')
    await gate(context, 'Save closes the editor and shows the new text', `document.querySelector("[data-testid=queued-edit-input]") === null && ${queuedTexts} === 'second thing, changed|third thing'`, 5000)
    await gate({ page: other, check }, 'the second browser shows the changed text', `${queuedTexts} === 'second thing, changed|third thing'`, 8000)

    await page.eval('document.querySelectorAll("[data-testid=queued-remove]")[1].click()')
    await gate(context, 'Remove takes the third message out', `${queuedTexts} === 'second thing, changed'`, 5000)
    await gate({ page: other, check }, 'the second browser no longer shows it', `${queuedTexts} === 'second thing, changed'`, 8000)
    await other.screenshot(join(info.scratch, 'second-device.png'))

    await gate(context, 'the turn ends and the queued message is sent', `${queuedTexts} === '' && ${bubbles}.includes('second thing, changed')`, 20000)
    check('the removed message was never sent', !(await page.eval<string>(bubbles)).includes('third thing'))
    await gate({ page: other, check }, 'the second browser shows it in its transcript too', `${bubbles}.includes('second thing, changed')`, 8000)
    await gate(context, 'the second turn answers', TURN_ENDED, 15000)
    await shot('delivered')
  })

  await startSlowTurn(context, 'another turn runs')
  await queue(page, 'after the reload')
  await gate(context, 'it is queued', `${queuedTexts} === 'after the reload'`, 5000)
  await page.reload()
  await gate(context, 'after a reload the queue is still there', `${queuedTexts} === 'after the reload'`, 8000)
  await shot('after-reload')
  await gate(context, 'and it is sent after the turn', `${queuedTexts} === '' && ${bubbles}.endsWith('after the reload')`, 20000)

  await startSlowTurn(context, 'a turn runs for the Stop case')
  await queue(page, 'sent after stop')
  await gate(context, 'the message is queued', `${queuedTexts} === 'sent after stop'`, 5000)
  await page.click('[data-testid="stop-button"]')
  await gate(context, 'after Stop the queue shows as paused with Resume queue', `document.querySelector(${JSON.stringify(BLOCK)})?.dataset.paused === "true" && document.querySelector("[data-testid=queued-resume]") !== null`, 8000)
  check('the heading says nothing is sent until the user resumes', ((await page.text(BLOCK)) ?? '').includes('Queue paused after Stop (1). Nothing is sent until you resume it.'))
  check('Edit and Remove are still offered', (await page.count('[data-testid="queued-edit"]')) === 1 && (await page.count('[data-testid="queued-remove"]')) === 1)
  check('the composer shows Send, not Stop', await page.eval<boolean>('document.querySelector("[data-testid=stop-button]") === null'))
  await inBothThemes(context, 'paused')
  await sleep(3500)
  check('3.5 s after Stop the queued message has not been sent and the session is idle', await page.eval<boolean>(`!${bubbles}.endsWith('sent after stop') && document.querySelector("[data-testid=working-row]") === null && ${queuedTexts} === 'sent after stop'`))
  await page.click('[data-testid="queued-resume"]')
  await gate(context, 'Resume queue sends the queued message', `${bubbles}.endsWith('sent after stop')`, 15000)
  await gate(context, 'the queue is empty and not paused afterwards', `${queuedTexts} === '' && document.querySelector("[data-testid=queued-resume]") === null`, 15000)
  await shot('resumed')

  await startSlowTurn(context, 'a turn runs for the typed-after-Stop case')
  await queue(page, 'older queued')
  await gate(context, 'the older message is queued', `${queuedTexts} === 'older queued'`, 5000)
  await page.click('[data-testid="stop-button"]')
  await gate(context, 'the queue is paused again', `document.querySelector(${JSON.stringify(BLOCK)})?.dataset.paused === "true"`, 8000)
  await page.replaceText(MESSAGE, 'typed after stop')
  await page.click('[data-testid="send-button"]')
  await gate(context, 'a message typed while the queue is paused is sent at once', `${bubbles}.endsWith('typed after stop')`, 15000)
  await gate(context, 'the turn of the typed message ends', TURN_ENDED, 15000)
  check('the older message is still queued and the queue is still paused', await page.eval<boolean>(`${queuedTexts} === 'older queued' && document.querySelector(${JSON.stringify(BLOCK)}).dataset.paused === "true"`))
  await page.click('[data-testid="queued-remove"]')
  await gate(context, 'removing the last queued message clears the pause', `document.querySelector(${JSON.stringify(BLOCK)}) === null`, 8000)

  await startSlowTurn(context, 'a turn runs for the failure case')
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

export const run: Scenario = async (context) => {
  if (context.run.mode === 'mock') throw new Error('real-send-queue needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await sendsNow(context)
  await queuesForNonSteerable(context)
}
