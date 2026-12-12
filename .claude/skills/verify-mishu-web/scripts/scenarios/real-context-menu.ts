import { AskAgentResponse, CommsMessagesResponse, CommsTeamsResponse, SessionsResponse } from '@mishu/protocol'
import { gate, sendInComposer, sleep, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const MENU = '[data-testid="context-menu"]'
const ITEM = (id: string) => `[data-testid="menu-item-${id}"]`
const TITLE = `menu-lead-${String(Date.now() % 1_000_000)}`
const row = (id: string) => `[data-testid="session-row"][data-session-id="${id}"]`

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-context-menu needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const step = { page, check }
  const get = async (path: string): Promise<unknown> => (await fetch(`${base}api${path}`)).json()
  const post = (path: string, body: unknown) => fetch(`${base}api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const api = {
    messages: async (id: string) => CommsMessagesResponse.parse(await get(`/comms/messages?session=${id}`)).messages,
    teams: async () => CommsTeamsResponse.parse(await get('/comms/teams')).teams,
    title: async (id: string) => SessionsResponse.parse(await get('/sessions')).sessions.find((session) => session.id === id)?.title,
    assignFrom: async (id: string, prompt: string) => AskAgentResponse.parse(await (await post(`/comms/sessions/${id}/assign`, { agent: 'fake', prompt })).json()).session.id,
    assignStatus: async (id: string, prompt: string) => (await post(`/comms/sessions/${id}/assign`, { agent: 'fake', prompt })).status,
  }
  const lead = await startFakeSession({ page, base, run: info, message: TITLE })

  await page.rightClick('[data-testid="assistant-text"]')
  await gate(step, 'a real right click on the assistant message opens the message menu', `document.querySelector('${ITEM('ask')}') !== null`)
  await page.click(ITEM('ask'))
  await gate(step, 'Ask another agent opens with the message quoted and an agent chosen', `document.querySelector('[data-testid="ask-prompt"]')?.value.includes('> echo: ${TITLE}') && document.querySelector('[data-testid="ask-agent"]').value !== ''`, 8000)
  await page.eval(`(() => { const select = document.querySelector('[data-testid="ask-agent"]'); const fake = [...select.options].find((o) => o.value === 'fake'); if (fake) { select.value = 'fake'; select.dispatchEvent(new Event('change', { bubbles: true })) } })()`)
  await page.eval(`(() => { const area = document.querySelector('[data-testid="ask-prompt"]'); area.focus(); area.setSelectionRange(0, area.value.length) })()`)
  await page.send('Input.insertText', { text: 'pong' })
  await shot('ask-dialog')
  await page.click('[data-testid="dialog-confirm"]')
  await gate(step, 'the Tasks tab opens with the new sub-session', `document.querySelector('[data-testid="task-row"]') !== null`, 15000)
  const kid = await page.eval<string>(`document.querySelector('[data-testid="task-row"]').dataset.sessionId`)
  const team = await api.teams()
  check('the server records an assign child of the open session', team.some((node) => node.id === lead.id && node.children.some((child) => child.id === kid && child.via === 'assign' && child.prompt === 'pong')), team)
  await gate(step, 'the answer arrives in the Messages tab without a reload', `document.querySelector('[data-testid="panel-tab-messages"]') !== null`, 15000)
  await page.click('[data-testid="panel-tab-messages"]')
  await gate(step, 'a delivered result message is listed', `document.querySelector('[data-testid="message-row"][data-state="delivered"]') !== null`, 30000)
  await shot('tasks-and-result')

  await page.click('[data-testid="panel-tab-tasks"]')
  await page.waitForSelector(`[data-testid="task-row"][data-session-id="${kid}"]`)
  await page.rightClick(`[data-testid="task-row"][data-session-id="${kid}"]`)
  await gate(step, 'the sub-session menu offers the parent and a message', `document.querySelector('${ITEM('open-parent')}') !== null && document.querySelector('${ITEM('message-session')}') !== null`)
  await page.click(ITEM('message-session'))
  await gate(step, 'the message dialog names the sender and the receiver', `document.querySelector('[data-testid="message-dialog"]')?.textContent.includes('Sent from "${TITLE}"') && document.querySelector('[data-testid="message-to"]').value === ${JSON.stringify(kid)}`)
  await page.type('[data-testid="message-text"]', 'hello from the menu')
  await page.click('[data-testid="dialog-confirm"]')
  await gate(step, 'the Messages tab lists the message', `[...document.querySelectorAll('[data-testid="message-row"]')].some((r) => r.textContent.includes('hello from the menu'))`, 10000)
  const delivered = async () => (await api.messages(kid)).find((m) => m.text === 'hello from the menu')
  for (let attempt = 0; attempt < 60 && (await delivered())?.state !== 'delivered'; attempt++) await sleep(500)
  const sent = await delivered()
  check('the server stored it from the lead to the sub-session, marked as the user, and delivered it', sent?.from === lead.id && sent.to === kid && sent.origin === 'user' && sent.state === 'delivered', sent)
  await shot('user-message')

  await page.goto(`${base}?theme=light#/sessions/${encodeURIComponent(kid)}`)
  await page.waitForSelector('[data-testid="user-bubble"]')
  await page.waitFor(`document.querySelector('[data-testid="assistant-text"]') !== null`, 15000)
  const deepest = await api.assignFrom(kid, 'pong')
  const refused = await api.assignStatus(deepest, 'pong')
  check('the server refuses a sub-session of a session at depth 2 with 409', refused === 409, refused)
  await page.goto(`${base}?theme=light#/sessions/${encodeURIComponent(deepest)}`)
  await page.waitForSelector('[data-testid="user-bubble"]')
  await page.rightClick('[data-testid="user-bubble"]')
  await gate(step, 'in a session two levels down Ask another agent is disabled with the reason', `document.querySelector('${ITEM('ask')}')?.getAttribute('aria-disabled') === 'true' && document.querySelector('${ITEM('ask')}').title.startsWith('Sub-sessions go two levels deep')`)
  await shot('depth-cap')
  await page.pressChord('Escape', 'Escape', 27, 0)

  await page.goto(`${base}?theme=light#/sessions/${encodeURIComponent(lead.id)}`)
  await page.waitForSelector(row(lead.id))
  await page.rightClick(`${row(lead.id)} button`)
  await page.waitForSelector(MENU)
  await page.click(ITEM('rename'))
  await page.waitForSelector('[data-testid="rename-input"]')
  await gate(step, 'the rename input has the focus', `document.activeElement === document.querySelector('[data-testid="rename-input"]')`)
  await page.send('Input.insertText', { text: 'Renamed in the real app' })
  await page.pressEnter()
  await gate(step, 'the row shows the new name', `document.querySelector('${row(lead.id)}')?.textContent.includes('Renamed in the real app')`, 8000)
  check('the server stores the new title', (await api.title(lead.id)) === 'Renamed in the real app')
  await page.reload()
  await gate(step, 'the new name survives a reload', `document.querySelector('${row(lead.id)}')?.textContent.includes('Renamed in the real app')`, 10000)

  await sendInComposer(page, 'slow')
  await page.waitFor(`document.querySelector('[data-testid="working-row"]') !== null`, 10000)
  await page.rightClick(`${row(lead.id)} button`)
  await page.waitForSelector(MENU)
  check('Stop is enabled while the turn runs', await page.eval<boolean>(`document.querySelector('${ITEM('stop')}').getAttribute('aria-disabled') === null`))
  await page.click(ITEM('stop'))
  await gate(step, 'the turn stops', `document.querySelector('[data-testid="working-row"]') === null`, 15000)
}
