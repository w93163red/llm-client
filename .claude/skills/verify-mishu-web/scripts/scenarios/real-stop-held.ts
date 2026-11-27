import { activeChildrenOf, directive, gate, inBothThemes, sendInComposer, sleep, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const TITLE = `lead-held-${String(Date.now() % 1_000_000)}`
const HELD_ROW = '[data-testid="message-row"][data-state="held"]'

export const run: Scenario = async (context) => {
  const { page, base, run: info, check, shot } = context
  if (info.mode === 'mock') throw new Error('real-stop-held needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await startFakeSession({ page, base, run: info, message: TITLE })

  await sendInComposer(page, directive('assign', { agent: 'fake', prompt: 'slow' }))
  await gate(context, 'the assigned child shows in Active', `[...document.querySelectorAll('[data-testid="active-row"]')].some((r) => r.textContent.includes("from ${TITLE}"))`, 15000)
  const [child] = await activeChildrenOf(page, TITLE)
  const childId = child?.id ?? ''
  check('the assigned child is busy', child?.group === 'running', child)

  await sendInComposer(page, directive('send_message', { to: childId, message: 'second thing' }))
  await gate(context, 'send_message was accepted for the busy child', '[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.startsWith("tool send_message returned: Message"))', 20000)

  await page.goto(`${base}?theme=light#/sessions/${childId}`)
  await gate(context, 'the child is open and running', 'document.querySelector("[data-testid=stop-button]") !== null', 15000)
  await gate(context, 'the child has a Messages tab', 'document.querySelector("[data-testid=panel-tab-messages]") !== null', 15000)
  await page.click('[data-testid="panel-tab-messages"]')
  await gate(context, 'before Stop the message to the child is queued', 'document.querySelector("[data-testid=message-row][data-state=queued]") !== null', 15000)
  await shot('before-stop')

  await page.click('[data-testid="stop-button"]')
  await gate(context, 'after Stop on the child the composer shows Send', 'document.querySelector("[data-testid=send-button]") !== null && document.querySelector("[data-testid=stop-button]") === null', 2000)
  await gate(context, 'the waiting message turns held', `document.querySelector(${JSON.stringify(HELD_ROW)}) !== null`, 5000)
  const held = (await page.text(HELD_ROW)) ?? ''
  check('the held row says who was stopped and when it is sent', /Held because you stopped .+; sent after your next message to it/.test(held) && held.includes('second thing'), held)
  check('the held row names the receiver by its own title', held.includes('Held because you stopped Assignment: slow;'), held)
  await gate(context, 'the tab chip counts the held message as waiting', 'document.querySelector("[data-testid=panel-tab-messages]").textContent.endsWith("1")', 5000)
  check('the message is under Waiting, not Delivered', await page.eval<boolean>(`(() => { const row = document.querySelector(${JSON.stringify(HELD_ROW)}); return row !== null && !row.closest('[data-testid="messages-view"]').textContent.includes('Delivered second thing') })()`))
  await inBothThemes(context, 'held')

  await sleep(3000)
  const stillHeld = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=message-row]")].filter((r) => r.textContent.includes("second thing")).map((r) => r.dataset.state)')
  check('3 s after Stop the idle child still has not been sent the message', stillHeld.join('|') === 'held', stillHeld)
  check('the child transcript has no message from another agent yet', (await page.texts('[data-testid="user-bubble"]')).every((t) => !t.startsWith('Message from agent session')))

  await sendInComposer(page, 'pong')
  await gate(context, 'after the user message the held message turns delivered without a reload', '[...document.querySelectorAll("[data-testid=message-row]")].some((r) => r.textContent.includes("second thing") && r.dataset.state === "delivered")', 20000)
  check('no held row is left', (await page.count(HELD_ROW)) === 0)
  await gate(context, 'the child received it as a prompt that says it came from an agent', '[...document.querySelectorAll("[data-testid=user-bubble]")].some((b) => b.textContent.startsWith("Message from agent session") && b.textContent.endsWith("second thing"))', 20000)
  await shot('delivered-after-next-message')
}
