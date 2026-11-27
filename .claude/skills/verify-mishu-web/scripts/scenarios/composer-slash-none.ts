import { clearField, gotoFresh, MENU, measureShell, snapEveryView, startFreshFakeSession } from '../composer.ts'
import { gate, MESSAGE, pickWelcomeAgent } from '../scenario.ts'
import type { RunInfo, Scenario } from '../scenario.ts'

export const skip = (info: RunInfo): string | undefined => {
  if (info.mode === 'mock') return 'needs a real server whose fake agent announces no commands'
  return info.fakeCommands === true ? 'the real server was launched with MISHU_FAKE_COMMANDS=1; launch it without' : undefined
}

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const step = { page, check }
  const session = await startFreshFakeSession({ page, base, run: info, message: 'hello' })
  const shell = await measureShell(page)

  await page.type(MESSAGE, '/')
  await page.waitFor('true', 600)
  check('a session whose agent announced no commands opens no menu on a slash', (await page.count(MENU)) === 0)
  await snapEveryView({ page, shot, check }, 'slash-none-session', { shell })
  check('the text typed is still in the box', (await page.eval<string>(`document.querySelector(${JSON.stringify(MESSAGE)}).value`)) === '/')

  await gotoFresh(page, `${base}?theme=light#/new`)
  await pickWelcomeAgent(page, { agent: 'fake', folder: info.workspace })
  const announced = (await (await fetch(`${base}api/agents/fake/commands`)).json()) as { commands: unknown[] }
  check('the server holds no commands for the agent even though a session of it ran', announced.commands.length === 0 && session.id !== '', announced)
  await page.type(MESSAGE, '/')
  await page.waitFor('true', 600)
  check('the welcome composer opens no menu for an agent that announced no commands', (await page.count(MENU)) === 0)
  await snapEveryView({ page, shot, check }, 'slash-none-welcome', { shell })
  await gate(step, 'the welcome composer still accepts the text', `document.querySelector(${JSON.stringify(MESSAGE)}).value === '/'`)
  await clearField(page, MESSAGE)
}
