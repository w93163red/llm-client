import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { SessionsResponse, TerminalsResponse } from '@mishu/protocol'
import { alive, gate, SESSION_ID, sendInComposer, sessionIdOf, sleep, startFakeSession, startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const DELETE_REASON = 'Stop the session before deleting it'
const row = (id: string) => `[data-testid="session-row"][data-session-id="${id}"]`

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('delete-session needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const step = { page, check }
  const api = (path: string, init?: RequestInit) => fetch(`${base}api${path}`, init)
  const listed = async () => SessionsResponse.parse(await (await api('/sessions')).json()).sessions
  const untilStatus = async (id: string, status: string) => {
    for (let attempt = 0; attempt < 80; attempt++) {
      if ((await listed()).find((session) => session.id === id)?.status === status) return
      await sleep(500)
    }
    throw new Error(`session ${id} never became ${status}`)
  }
  const headerDelete = 'main header [data-testid="delete-session"]'

  for (const other of await listed()) {
    await api(`/sessions/${other.id}/cancel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    for (let attempt = 0; attempt < 30; attempt++) {
      if ((await api(`/sessions/${other.id}`, { method: 'DELETE' })).status === 200) break
      await sleep(500)
    }
  }
  check('the run starts with no sessions', (await listed()).length === 0)

  const keep = await startFakeSession({ page, base, run: info, message: 'keep me' })
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'slow', folder: info.workspace, agent: 'fake' })
  const busy = await sessionIdOf(page)
  await gate(step, 'a running session shows its delete control disabled, with the reason', `document.querySelector(${JSON.stringify(headerDelete)})?.disabled === true && document.querySelector(${JSON.stringify(headerDelete)}).dataset.reason === ${JSON.stringify(DELETE_REASON)}`)
  check('the row control is disabled for the same reason', await page.eval<boolean>(`(() => { const b = document.querySelector(${JSON.stringify(`${row(busy)} [data-testid="delete-session"]`)}); return b?.disabled === true && b.dataset.reason === ${JSON.stringify(DELETE_REASON)} && b.parentElement.tabIndex === 0 })()`))
  await shot('running-disabled')
  await page.eval(`document.querySelector(${JSON.stringify(headerDelete)}).click()`)
  check('pressing a disabled control opens no dialog', (await page.count('[data-testid="delete-dialog"]')) === 0)

  await page.goto(`${base}?theme=light#/sessions/${encodeURIComponent(keep.id)}`)
  await gate(step, 'an idle session shows an enabled delete control in the header', `document.querySelector(${JSON.stringify(headerDelete)})?.disabled === false`, 10000)
  await page.click(headerDelete)
  await gate(step, 'the confirm dialog names the session', `document.querySelector("[data-testid=delete-dialog]")?.textContent.includes('Delete "keep me"?')`)
  await shot('confirm')
  await gate(step, 'it is an alert dialog and Cancel has the focus', `document.querySelector("[data-testid=delete-dialog]").getAttribute("role") === "alertdialog" && document.activeElement === document.querySelector("[data-testid=delete-cancel]")`)
  await page.pressChord('Escape', 'Escape', 27, 0)
  await gate(step, 'Escape closes the dialog and focus goes back to the delete control', `document.querySelector("[data-testid=delete-dialog]") === null && document.activeElement === document.querySelector(${JSON.stringify(headerDelete)})`)
  await page.click(headerDelete)
  await page.waitForSelector('[data-testid="delete-dialog"]')
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 20, y: 20 })
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 20, y: 20, button: 'left', clickCount: 1 })
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 20, y: 20, button: 'left', clickCount: 1 })
  await gate(step, 'a click outside closes the dialog and focus goes back to the delete control', `document.querySelector("[data-testid=delete-dialog]") === null && document.activeElement === document.querySelector(${JSON.stringify(headerDelete)})`)
  check('Escape and a click outside delete nothing', (await listed()).some((session) => session.id === keep.id))
  await page.click(headerDelete)
  await page.waitForSelector('[data-testid="delete-dialog"]')
  await page.click('[data-testid="delete-cancel"]')
  await gate(step, 'cancel closes the dialog', 'document.querySelector("[data-testid=delete-dialog]") === null')
  check('cancel deletes nothing', (await listed()).some((session) => session.id === keep.id))

  await page.click(headerDelete)
  await page.waitForSelector('[data-testid="delete-dialog"]')
  await api(`/sessions/${keep.id}/prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'slow' }) })
  await untilStatus(keep.id, 'running')
  await page.click('[data-testid="delete-confirm"]')
  await gate(step, 'a refusal from the server shows in the dialog', `document.querySelector("[data-testid=delete-error]")?.textContent === 'stop the session before deleting it'`)
  check('the refused session is still in the list and on disk', (await page.count(row(keep.id))) === 1 && (await listed()).some((session) => session.id === keep.id))
  await shot('refused')
  await page.click('[data-testid="delete-cancel"]')
  await untilStatus(keep.id, 'idle')
  await gate(step, 'the control is enabled again once the session stops running', `document.querySelector(${JSON.stringify(headerDelete)})?.disabled === false`, 10000)

  await page.click(headerDelete)
  await page.waitForSelector('[data-testid="delete-dialog"]')
  await page.click('[data-testid="delete-confirm"]')
  await gate(step, 'deleting the open session moves to the other session', `${SESSION_ID} === ${JSON.stringify(busy)}`, 10000)
  await gate(step, 'the deleted session leaves the list', `document.querySelector(${JSON.stringify(row(keep.id))}) === null`)
  check('the session files are gone from the data dir', !existsSync(join(info.data, 'sessions', `${keep.id}.json`)) && !existsSync(join(info.data, 'sessions', `${keep.id}.events.jsonl`)))
  check('the server no longer lists it', !(await listed()).some((session) => session.id === keep.id))
  await shot('moved')

  await untilStatus(busy, 'idle')
  await gate(step, 'the other session finishes and becomes deletable', `document.querySelector(${JSON.stringify(headerDelete)})?.disabled === false`, 10000)
  await sendInComposer(page, 'echo once more')
  await gate(step, 'a reply arrives', '[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent === "echo: echo once more")', 15000)
  await page.click('[data-testid="rail-terminal"]')
  await page.waitForSelector('[data-testid="terminal-panel"]')
  await gate(step, 'the terminal panel opens a shell', 'document.querySelector("[data-testid=terminal-view][data-link=live]") !== null', 15000)
  const [shell] = TerminalsResponse.parse(await (await api(`/sessions/${busy}/terminals`)).json()).terminals
  await untilStatus(busy, 'idle')
  await gate(step, 'the control is enabled again after the last reply', `document.querySelector(${JSON.stringify(headerDelete)})?.disabled === false`, 10000)
  await page.click(headerDelete)
  await page.waitForSelector('[data-testid="delete-dialog"]')
  await page.click('[data-testid="delete-confirm"]')
  await gate(step, 'deleting the last session shows the welcome screen', 'document.querySelector("[data-testid=new-session]") !== null && location.hash === "#/new"', 10000)
  check('no session is left on the server', (await listed()).length === 0)
  check('the shell of the deleted session is dead', shell !== undefined && !alive(shell.pid), shell?.pid)
  await shot('welcome')
}
