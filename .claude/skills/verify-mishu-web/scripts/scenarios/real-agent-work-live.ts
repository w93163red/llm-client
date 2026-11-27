import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sendInComposer, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'

const TURN_MS = 420000
const TAB = '[data-testid="panel-tab-agents"]'
const SUBAGENT = '[data-testid="subagent-row"]'
const TASK = '[data-testid="task-item"]'
const CLAUDE_PROMPT = 'First create a task list with your task tool (TaskCreate, or TodoWrite when that is what you have) holding exactly three tasks: read hello.txt, count the files here, write a one-line summary. Then, in one message, start two subagents with the Agent tool: a general-purpose one with run_in_background true that reads hello.txt and reports it, and an Explore one that runs ls and reports how many files there are. Mark each task done as you finish it. When everything is done answer in one sentence.'
const CODEX_PROMPT = 'Start a subagent named read_hello that reads hello.txt and reports its contents, wait for it, then answer in one sentence. If you have an update_plan tool, first make a three step plan and keep it updated.'
const CHEAP = /sonnet|haiku|mini|luna|flash/i

interface Option { id: string; category?: string; currentValue: string; options: { value: string; name: string }[] }

const optionsOf = (page: Page) => page.eval<{ id: string; configOptions: Option[] }>('fetch("/api/sessions").then((r) => r.json()).then((b) => b.sessions.find((s) => location.hash.endsWith(s.id)))')

async function watchWork(page: Page, seen: string[]): Promise<void> {
  if ((await page.count(`${TAB}[aria-selected=false]`)) > 0) await page.click(TAB)
  const state = await page.eval<string>(`JSON.stringify({ tab: document.querySelector(${JSON.stringify(TAB)})?.textContent ?? null, strip: document.querySelector('[data-testid=work-strip]')?.textContent ?? null, subagents: [...document.querySelectorAll(${JSON.stringify(SUBAGENT)})].map((row) => row.dataset.state + (row.dataset.background === 'true' ? '+bg' : '')), tasks: [...document.querySelectorAll(${JSON.stringify(TASK)})].map((item) => item.dataset.status) })`)
  if (seen.at(-1) !== state) seen.push(state)
}

async function live(context: ScenarioContext, agent: 'claude' | 'codex', prompt: string): Promise<void> {
  const { page, base, run, shot, check } = context
  const folder = join(run.workspace, `agent-work-${agent}`)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'hello.txt'), 'hello from the fixture\n')
  mkdirSync(join(folder, '.claude'), { recursive: true })
  writeFileSync(join(folder, '.claude', 'settings.json'), JSON.stringify({ env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' } }))
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'Reply with the single word pong.', folder, agent })
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.toLowerCase().includes("pong")) && document.querySelector("[data-testid=working-row]") === null', TURN_MS)
  const session = await optionsOf(page)
  const model = session.configOptions.find((option) => option.category === 'model')
  const cheap = model?.options.find((option) => CHEAP.test(`${option.value} ${option.name}`))
  if (agent === 'claude' && model !== undefined && cheap !== undefined && model.currentValue !== cheap.value) {
    const status = await page.eval<number>(`fetch("/api/sessions/${session.id}/config", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ configId: ${JSON.stringify(model.id)}, value: ${JSON.stringify(cheap.value)} }) }).then((r) => r.status)`)
    console.log(`${agent}: model ${model.currentValue} -> ${cheap.value}, config route answered ${String(status)}`)
  }
  const seen: string[] = []
  await sendInComposer(page, prompt)
  const deadline = Date.now() + TURN_MS
  for (;;) {
    if ((await page.count('[data-testid="approval-card"]')) > 0) await page.click('[data-testid="permission-allow_once"]')
    await watchWork(page, seen)
    const done = await page.eval<boolean>('document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null && document.querySelector("[data-testid=approval-card]") === null')
    if (done || Date.now() > deadline) break
    await sleep(500)
  }
  let quietSince = Date.now()
  let count = seen.length
  while (Date.now() - quietSince < 25000 && Date.now() < deadline) {
    await sleep(700)
    await watchWork(page, seen)
    if (seen.length !== count) {
      count = seen.length
      quietSince = Date.now()
    }
  }
  writeFileSync(join(run.workspace, '..', `${agent}-work-states.json`), JSON.stringify(seen.map((line) => JSON.parse(line) as unknown), null, 1))
  console.log(`${agent}: work states over time ${seen.join('\n  ')}`)
  const hasTab = (await page.count(TAB)) > 0
  if (agent === 'claude') {
    check('claude: the Work tab appears', hasTab)
    if (hasTab) await page.click(TAB)
    await sleep(500)
    const tasks = await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(TASK)})].map((item) => item.dataset.status + ':' + item.textContent)`)
    const rows = await page.eval<{ state: string; background: string; text: string }[]>(`[...document.querySelectorAll(${JSON.stringify(SUBAGENT)})].map((row) => ({ state: row.dataset.state, background: row.dataset.background, text: row.textContent }))`)
    console.log(`claude: tasks ${JSON.stringify(tasks)}\nclaude: subagents ${JSON.stringify(rows)}`)
    check('claude: the task list has the items the agent made', tasks.length >= 3, tasks)
    check('claude: two subagents are listed, one in the background, none still running after the turn', rows.length >= 2 && rows.some((row) => row.background === 'true') && rows.every((row) => row.state !== 'running'), rows)
    check('claude: the Work view told the running states during the turn', seen.some((line) => line.includes('"running"')), seen.length)
  } else {
    console.log(`codex: Work tab shown: ${String(hasTab)}`)
    if (hasTab) await page.click(TAB)
    await sleep(500)
    const rows = await page.eval<{ state: string; text: string }[]>(`[...document.querySelectorAll(${JSON.stringify(SUBAGENT)})].map((row) => ({ state: row.dataset.state, text: row.textContent }))`)
    console.log(`codex: subagents ${JSON.stringify(rows)}`)
    check('codex: a Start and Complete subagent pair shows as one finished subagent, or the agent sent none (see the log)', rows.every((row) => row.state === 'done'), rows)
  }
  await shot(`${agent}-work`)
  await page.reload()
  await page.waitForSelector('[data-testid="transcript"]', 15000)
  await sleep(1500)
  if (hasTab) {
    await page.click(TAB)
    await sleep(400)
    check(`${agent}: after a reload the Work view replays`, (await page.count(SUBAGENT)) + (await page.count(TASK)) > 0)
    await shot(`${agent}-work-after-reload`)
  }
}

export const run: Scenario = async (context) => {
  const { run: info, page } = context
  if (info.mode === 'mock') throw new Error('real-agent-work-live needs a real run: launch with MISHU_VERIFY_MODE=real MISHU_VERIFY_REAL_AGENTS=1')
  if (process.env['MISHU_REAL_AGENT_WORK'] !== '1' || !info.realAgents) throw new Error('real-agent-work-live spends real agent quota: set MISHU_REAL_AGENT_WORK=1 and launch with MISHU_VERIFY_REAL_AGENTS=1')
  await page.goto(context.base)
  const installed = await page.eval<string[]>('fetch("/api/agents").then((r) => r.json()).then((body) => body.agents.filter((agent) => agent.installed).map((agent) => agent.id))')
  const only = process.env['MISHU_REAL_AGENT_WORK_ONLY']
  if (installed.includes('claude') && (only === undefined || only === 'claude')) await live(context, 'claude', CLAUDE_PROMPT)
  if (installed.includes('codex') && (only === undefined || only === 'codex')) await live(context, 'codex', CODEX_PROMPT)
}
