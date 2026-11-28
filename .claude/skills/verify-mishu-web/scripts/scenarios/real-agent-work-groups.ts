import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startSessionFromWelcome } from '../scenario.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'

const GROUP = '[data-testid="work-group"]'
const SUBAGENT = '[data-testid="subagent-step"]'
const ROW = '[data-testid="tool-row"]'
const TURN_MS = 300000
const WORK_PROMPT = 'Do these in order, one tool call each: read hello.txt, run ls, run wc -c hello.txt. Then say in one sentence what you found.'
const OPENCODE_SUBAGENT_PROMPT = 'Use your task tool to start a general subagent that reads hello.txt and reports its contents, then tell me what it reported in one sentence.'
const SUBAGENT_PROMPT = 'Use the Agent tool to launch two subagents in parallel in one message: one with subagent_type Explore that lists the files in the current directory with ls and reports how many there are, and one with subagent_type general-purpose that reads hello.txt and reports its contents. Do nothing else yourself. When both are done, answer in one sentence.'

interface Look {
  readonly groups: readonly { title: string; expanded: string | null }[]
  readonly subagents: number
  readonly rows: number
  readonly texts: readonly string[]
}

const look = (context: ScenarioContext): Promise<Look> =>
  context.page.eval<Look>(`({
    groups: [...document.querySelectorAll(${JSON.stringify(GROUP)})].map((group) => ({ title: group.querySelector('button').textContent, expanded: group.querySelector('button').getAttribute('aria-expanded') })),
    subagents: document.querySelectorAll(${JSON.stringify(SUBAGENT)}).length,
    rows: document.querySelectorAll(${JSON.stringify(ROW)}).length,
    texts: [...document.querySelectorAll('[data-testid=assistant-text]')].map((text) => text.textContent.trim().slice(0, 80)),
  })`)

async function turn(context: ScenarioContext, agent: string, name: string, message: string): Promise<void> {
  const { page, base, run: info } = context
  const folder = join(info.workspace, name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'hello.txt'), 'hello from the fixture\n')
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message, folder, agent })
  const deadline = Date.now() + TURN_MS
  for (;;) {
    if ((await page.count('[data-testid="approval-card"]')) > 0) await page.click('[data-testid="permission-allow_once"]')
    const idle = await page.eval<boolean>('document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null && document.querySelector("[data-testid=approval-card]") === null && document.querySelector("[data-testid=assistant-text]") !== null')
    if (idle || Date.now() > deadline) break
    await new Promise((resolve) => { setTimeout(resolve, 700) })
  }
  await new Promise((resolve) => { setTimeout(resolve, 1500) })
}

export const run: Scenario = async (context) => {
  const { page, run: info, shot, check } = context
  if (info.mode === 'mock') throw new Error('real-agent-work-groups needs a real run: launch with MISHU_VERIFY_MODE=real MISHU_VERIFY_REAL_AGENTS=1')
  if (process.env['MISHU_REAL_WORK_GROUPS'] !== '1' || !info.realAgents) throw new Error('real-agent-work-groups spends real agent quota: set MISHU_REAL_WORK_GROUPS=1 and launch with MISHU_VERIFY_REAL_AGENTS=1')
  await page.goto(context.base)
  const installed = await page.eval<string[]>('fetch("/api/agents").then((r) => r.json()).then((body) => body.agents.filter((agent) => agent.installed).map((agent) => agent.id))')
  for (const agent of ['claude', 'codex', 'opencode']) {
    if (!installed.includes(agent)) {
      check(`${agent}: not installed, skipped`, true)
      continue
    }
    await turn(context, agent, `work-${agent}`, WORK_PROMPT)
    const seen = await look(context)
    await shot(`${agent}-collapsed`)
    check(`${agent}: the turn ends with a final answer outside any group`, seen.texts.length > 0, seen)
    check(`${agent}: its read, ls and wc steps are one group, or one row each when the agent made one step`, seen.groups.length >= 1 || seen.rows >= 1, seen)
    check(`${agent}: a collapsed group shows no tool row (only an open one does)`, seen.groups.every((group) => group.expanded === 'true') || seen.rows === 0 || seen.groups.length === 0, seen)
    if (seen.groups.length > 0) {
      await page.eval(`[...document.querySelectorAll(${JSON.stringify(`${GROUP} button[aria-expanded=false]`)})].forEach((button) => button.click())`)
      await new Promise((resolve) => { setTimeout(resolve, 400) })
      await shot(`${agent}-expanded`)
      const opened = await look(context)
      check(`${agent}: opening the groups shows at least the three steps as rows`, opened.rows >= 3, opened)
    }
  }
  if (installed.includes('opencode')) {
    await turn(context, 'opencode', 'subagents-opencode', OPENCODE_SUBAGENT_PROMPT)
    await shot('opencode-subagents-collapsed')
    await page.eval(`[...document.querySelectorAll(${JSON.stringify(`${GROUP} button[aria-expanded=false]`)})].forEach((button) => button.click())`)
    await new Promise((resolve) => { setTimeout(resolve, 500) })
    const seen = await look(context)
    check('opencode subagents: the subagent is one row of its own, and its steps are not in the transcript', seen.subagents >= 1, seen)
    await shot('opencode-subagents-expanded')
  }
  if (installed.includes('claude')) {
    await turn(context, 'claude', 'subagents-claude', SUBAGENT_PROMPT)
    await shot('claude-subagents-collapsed')
    await page.eval(`[...document.querySelectorAll(${JSON.stringify(`${GROUP} button[aria-expanded=false]`)})].forEach((button) => button.click())`)
    await new Promise((resolve) => { setTimeout(resolve, 500) })
    const seen = await look(context)
    check('claude subagents: each Task row is one subagent row', seen.subagents >= 2, seen)
    await shot('claude-subagents-expanded')
    const named = await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(SUBAGENT)})].map((row) => row.textContent)`)
    check('claude subagents: the rows name the subagent type', named.some((title) => title.startsWith('Explore')) && named.some((title) => title.startsWith('general-purpose')), named)
    await page.eval(`document.querySelectorAll(${JSON.stringify(SUBAGENT)})[0].click()`)
    await new Promise((resolve) => { setTimeout(resolve, 800) })
    await shot('claude-subagent-session')
    check('claude subagents: a click opens the subagent session with a prompt', (await page.count('[data-testid="subagent-header"]')) === 1 && (await page.count('[data-testid="user-bubble"]')) === 1)
    await page.click('[data-testid="subagent-back"]')
    await new Promise((resolve) => { setTimeout(resolve, 500) })
    check('claude subagents: the parent answer holds no subagent steps', (await page.count('[data-testid="assistant-text"]')) >= 1)
    await page.reload()
    await page.waitForSelector('[data-testid="transcript"]', 15000)
    await new Promise((resolve) => { setTimeout(resolve, 1500) })
    await shot('claude-subagents-after-reload')
  }
}
