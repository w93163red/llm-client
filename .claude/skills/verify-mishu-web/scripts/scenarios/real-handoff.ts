import { activeChildrenOf, directive, inBothThemes, parentRow, sendInComposer, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const TITLE = `lead-handoff-${String(Date.now() % 1_000_000)}`

export const run: Scenario = async (context) => {
  const { page, base, run: info, shot, check } = context
  if (info.mode === 'mock') throw new Error('real-handoff needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const parent = await startFakeSession({ page, base, run: info, message: TITLE })

  await sendInComposer(page, directive('handoff', { agent: 'fake', prompt: 'pong' }))
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent === "tool handoff returned: pong")', 20000)
  check('the handoff returned the child answer to the caller', true)

  await page.waitFor('document.querySelector("[data-testid=active-folded]")?.textContent === "1 finished, not opened yet"', 15000)
  check('the finished child is folded under its parent in the Active list, not a row of its own', (await page.count('[data-testid="active-row"][data-nested]')) === 0)
  await page.click('[data-testid="active-folded"]')
  await page.waitFor(`[...document.querySelectorAll('[data-testid="active-row"]')].some((r) => r.textContent.includes("from ${TITLE}"))`, 15000)
  const [child, ...others] = await activeChildrenOf(page, TITLE)
  check('the child is in the Active list with its "from" line', others.length === 0 && child?.text.includes(`Fake agent, from ${TITLE}`) === true, child)
  check('the child row is in the finished-not-opened group', child?.group === 'unseen', child)
  const childId = child?.id ?? ''

  check('the child is not nested in the sessions list', (await page.count(`[data-testid="session-row"][data-session-id="${childId}"]`)) === 0)
  check('the parent row shows a child chip with count 1', (await page.text(`${parentRow(parent.id)} [data-testid="child-chip"]`)) === '1')
  const tooltip = await page.eval<string>(`document.querySelector('${parentRow(parent.id)} [data-testid="child-chip"]').title`)
  check('the chip tooltip lists the states', tooltip === '1 subagents: 0 running, 1 done, 0 failed', tooltip)

  const row = await page.eval<{ href: string; text: string } | null>(`(() => {
    const a = document.querySelector('[data-testid="child-link"]')
    return a && { href: a.getAttribute('href'), text: a.closest('[data-testid="tool-row"]').textContent }
  })()`)
  check('the handoff tool row links to the child session', row?.href === `#/sessions/${childId}`, row)
  check('the row is titled by mode and agent', row?.text.includes('Handoff to Fake agent') === true, row)

  await page.waitForSelector('[data-testid="panel-tab-tasks"]')
  const tabs = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=side-panel] [role=tab]")].map((tab) => tab.getAttribute("aria-label"))')
  check('Tasks and Messages tabs appear once the team has two members, with the paper plugin\'s Run tab last', tabs.join('|') === 'Work|Review|Files|Preview|Tasks, 1|Messages|Run', tabs)
  await page.click('[data-testid="panel-tab-tasks"]')
  await page.waitForSelector('[data-testid="task-row"]')
  const task = (await page.text('[data-testid="task-row"]')) ?? ''
  check('Tasks lists the handoff with title, agent, caller and status', ['Handoff: pong', 'handoff', `Fake agent, from ${TITLE}`, 'done'].every((part) => task.includes(part)), task)
  check('Tasks shows the elapsed time of the finished task', /\d+s$/.test(task), task)

  await inBothThemes(context, 'tasks')
  await inBothThemes(context, 'active-list')

  await page.click(`[data-testid="active-row"][data-session-id="${childId}"]`)
  await page.waitFor(`location.hash === "#/sessions/${childId}"`)
  await page.waitFor('(document.querySelector("[data-testid=parent-link]")?.textContent ?? "") !== ""')
  const header = (await page.text('[data-testid="parent-link"]')) ?? ''
  check('clicking the Active row opens the child transcript, whose header says "from" the parent', header === `from ${TITLE}`, header)
  await page.waitFor('(document.querySelector("[data-testid=user-bubble]")?.textContent ?? "") !== ""')
  const bubble = (await page.text('[data-testid="user-bubble"]')) ?? ''
  check('the child transcript starts with the framed task', bubble.startsWith(`Task from agent session ${parent.id} (fake)`) && bubble.endsWith('pong'), bubble)
  await shot('child-transcript')

  await page.click('[data-testid="parent-link"]')
  await page.waitFor(`location.hash === "#/sessions/${parent.id}"`)
  check('the parent link goes back to the caller', true)
  await page.waitForSelector('[data-testid="child-link"]')
  await page.click('[data-testid="child-link"]')
  await page.waitFor(`location.hash === "#/sessions/${childId}"`)
  check('the tool row link opens the child', true)
}
