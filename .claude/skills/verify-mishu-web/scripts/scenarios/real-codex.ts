import { mkdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const SHELL_COMMAND_PROMPT = readFileSync(join(import.meta.dirname, '..', '..', '..', 'verify-mishu-server', 'scripts', 'codex-shell-command-prompt.txt'), 'utf8').trim()

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-codex needs a real-server run: launch with MISHU_VERIFY_MODE=real')
  const fake = process.env['MISHU_CODEX_TARGET'] === 'fake'
  if (!fake && process.env['MISHU_REAL_CODEX'] !== '1') {
    throw new Error('real-codex spends the user\'s Codex quota: set MISHU_REAL_CODEX=1, or MISHU_CODEX_TARGET=fake with MISHU_DEV_FAKE_CODEX=1 at launch')
  }
  if (!fake && !info.realAgents) throw new Error('this run has a scratch HOME, so Codex has no login: relaunch with MISHU_VERIFY_REAL_AGENTS=1')
  const turnMs = fake ? 20000 : 240000
  const folder = (name: string) => {
    const dir = join(info.workspace, name)
    mkdirSync(dir, { recursive: true })
    return dir
  }
  const idle = () => page.waitFor('document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=approval-card]") === null', turnMs)

  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'reply with the single word pong', folder: folder('pong'), agent: 'codex' })
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.toLowerCase().includes("pong"))', turnMs)
  await idle()
  check('Codex answered pong in the chat', ((await page.text('[data-testid="assistant-text"]')) ?? '').toLowerCase().includes('pong'))
  check('the header names Codex', ((await page.text('[data-testid="agent-chip"]')) ?? '').includes('Codex'))
  await shot('pong')

  const strictRun = async (name: string, answer: 'allow_once' | 'reject_once') => {
    await page.goto(`${base}?theme=light#/new`)
    await startSessionFromWelcome({ page, message: SHELL_COMMAND_PROMPT, folder: folder(name), agent: 'codex', strict: true })
    await page.waitForSelector('[data-testid="approval-card"]', turnMs)
    check(`${name}: the approval card appeared in strict mode`, true)
    check(`${name}: the card offers ${answer}`, (await page.count(`[data-testid="permission-${answer}"]`)) === 1)
    await shot(`${name}-card`)
    for (let round = 0; round < 4; round++) {
      await page.click(`[data-testid="permission-${answer}"]`)
      await idle().catch(() => undefined)
      if ((await page.count('[data-testid="approval-card"]')) === 0 && (await page.count('[data-testid="working-row"]')) === 0) break
    }
    await idle()
    await shot(`${name}-after`)
    return join(info.workspace, name, 'notes.txt')
  }

  const allowed = await strictRun('allow', 'allow_once')
  check('allow: notes.txt holds hello world', existsSync(allowed) && readFileSync(allowed, 'utf8').includes('hello world'))
  const openGroups = () => page.eval('[...document.querySelectorAll("[data-testid=work-group] button[aria-expanded=false]")].forEach((button) => button.click())')
  await openGroups()
  const allowStatuses = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=tool-row]")].map((e) => e.dataset.status)')
  check('allow: no tool row is left running', allowStatuses.length > 0 && allowStatuses.every((s) => s === 'completed' || s === 'failed'), allowStatuses)
  check('allow: the edit row finished completed', allowStatuses.includes('completed'), allowStatuses)

  const rejected = await strictRun('reject', 'reject_once')
  check('reject: notes.txt was not written', !existsSync(rejected))
  await openGroups()
  const rejectStatuses = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=tool-row]")].map((e) => e.dataset.status)')
  check('reject: no tool row is stuck running', rejectStatuses.every((s) => s === 'completed' || s === 'failed'), rejectStatuses)
  check('reject: the edit row ended failed', rejectStatuses.includes('failed'), rejectStatuses)
  check('reject: the composer is back', (await page.count('[data-testid="composer"]')) === 1)
}
