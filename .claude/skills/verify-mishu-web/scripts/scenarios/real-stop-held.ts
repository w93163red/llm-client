import { activeChildrenOf, directive, gate, inBothThemes, MESSAGE, sendInComposer, sleep, startFakeSession } from '../scenario.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'

const TITLE = `lead-held-${String(Date.now() % 1_000_000)}`
const HELD_ROW = '[data-testid="message-row"][data-state="held"]'
const ASSISTANT_TEXTS = 'document.querySelectorAll("[data-testid=assistant-text]")'
const bubbles = '[...document.querySelectorAll("[data-testid=user-bubble]")].map((b) => b.textContent).join("|")'
const stateOf = (text: string) => `[...document.querySelectorAll("[data-testid=message-row]")].filter((r) => r.textContent.includes(${JSON.stringify(text)})).map((r) => r.dataset.state).join("|")`

export const run: Scenario = async (context) => {
  const { page, base, run: info, check, shot } = context
  if (info.mode === 'mock') throw new Error('real-stop-held needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const lead = await startFakeSession({ page, base, run: info, message: TITLE })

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

  await agentMessageBehindSteer(context, lead.id, 'finish')
  await agentMessageBehindSteer(context, lead.id, 'stop')
}

async function agentMessageBehindSteer(context: ScenarioContext, leadId: string, ending: 'finish' | 'stop'): Promise<void> {
  const { page, base, check, shot } = context
  const label = `steer-${ending}`
  const known = new Set((await activeChildrenOf(page, TITLE)).map((c) => c.id))
  await page.goto(`${base}?theme=light#/sessions/${leadId}`)
  const returned = await page.eval<number>(`${ASSISTANT_TEXTS}.length`)
  await sendInComposer(page, directive('assign', { agent: 'fake', prompt: 'slow' }))
  await gate(context, `${label}: a new assigned child shows in Active and is busy`, `[...document.querySelectorAll('[data-testid="active-row"]')].some((r) => r.textContent.includes("from ${TITLE}") && !${JSON.stringify([...known])}.includes(r.dataset.sessionId))`, 20000)
  const child = (await activeChildrenOf(page, TITLE)).find((c) => !known.has(c.id))
  const childId = child?.id ?? ''
  check(`${label}: the new child is busy`, child?.group === 'running', child)
  const text = `agent ${ending}`
  await sendInComposer(page, directive('send_message', { to: childId, message: text }))
  await gate(context, `${label}: send_message was accepted for the busy child`, `${ASSISTANT_TEXTS}.length > ${String(returned)} && [...${ASSISTANT_TEXTS}].some((e) => e.textContent.startsWith("tool send_message returned: Message"))`, 20000)

  await page.goto(`${base}?theme=light#/sessions/${childId}`)
  await gate(context, `${label}: the child is open and running`, 'document.querySelector("[data-testid=stop-button]") !== null', 15000)
  await page.click('[data-testid="panel-tab-messages"]')
  await gate(context, `${label}: the agent message waits as queued`, `${stateOf(text)} === 'queued'`, 15000)

  const steer = `user steer ${ending}`
  await page.replaceText(MESSAGE, steer)
  await page.pressEnter()
  await gate(context, `${label}: a message the user sends to the busy child shows in its transcript at once`, `${bubbles}.includes(${JSON.stringify(steer)}) && [...${ASSISTANT_TEXTS}].some((e) => e.textContent.includes(${JSON.stringify(`steered: ${steer}`)}))`, 8000)
  check(`${label}: the child has no user queue block and the agent message is neither held nor delivered`, await page.eval<boolean>(`document.querySelector('[data-testid="queued-messages"]') === null && ${stateOf(text)} === 'queued'`))
  await sleep(1500)
  check(`${label}: 1.5 s later it is still queued, and the transcript has no message from the agent`, await page.eval<boolean>(`${stateOf(text)} === 'queued' && !${bubbles}.includes('Message from agent session')`))
  await shot(`${label}-waiting`)

  if (ending === 'finish') {
    await gate(context, `${label}: when the turn ends the agent message is delivered`, `${stateOf(text)} === 'delivered'`, 25000)
    await gate(context, `${label}: the child received it as a prompt from an agent`, `[...document.querySelectorAll("[data-testid=user-bubble]")].some((b) => b.textContent.startsWith("Message from agent session") && b.textContent.endsWith(${JSON.stringify(text)}))`, 20000)
    check(`${label}: the user's message comes before the agent's in the transcript`, await page.eval<boolean>(`${bubbles}.indexOf(${JSON.stringify(steer)}) < ${bubbles}.indexOf('Message from agent session')`))
    check(`${label}: the agent message was never held`, (await page.count(HELD_ROW)) === 0)
    return
  }

  await page.click('[data-testid="stop-button"]')
  await gate(context, `${label}: after Stop on the child the composer shows Send`, 'document.querySelector("[data-testid=send-button]") !== null && document.querySelector("[data-testid=stop-button]") === null', 2000)
  await gate(context, `${label}: the waiting message turns held`, `${stateOf(text)} === 'held'`, 5000)
  await shot(`${label}-held`)
  await sleep(3000)
  check(`${label}: 3 s after Stop it is still held and not sent`, await page.eval<boolean>(`${stateOf(text)} === 'held' && !${bubbles}.includes('Message from agent session')`))
  await sendInComposer(page, 'pong')
  await gate(context, `${label}: after the next user message the held message is delivered`, `${stateOf(text)} === 'delivered'`, 20000)
  check(`${label}: no held row is left`, (await page.count(HELD_ROW)) === 0)
}
