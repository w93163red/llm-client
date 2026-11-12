import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chooseConfig, closeSettings, openConfigSettings, sendInComposer, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario } from '../scenario.ts'

interface Option {
  id: string
  category?: string
  currentValue: string
  options: { value: string; name: string }[]
}
interface SessionConfig {
  id: string
  agentSessionId: string
  config: Record<string, string>
  configOptions: Option[]
}

const CHEAP = /mini|luna|haiku|flash|small|lite/i
const LOW_EFFORT = /^(low|minimal)$/
const TURN_MS = 240000

const sessionNow = (page: Page) =>
  page.eval<SessionConfig>('fetch("/api/sessions").then((r) => r.json()).then((b) => b.sessions.find((s) => location.hash.endsWith(s.id)))')

async function pick(page: Page, option: Option, value: string): Promise<void> {
  await chooseConfig(page, option.id, value)
  await page.waitFor(`document.querySelector('[data-testid="config-row-${option.id}"]').disabled === false`, 30000)
  await closeSettings(page)
}

function lastModelOf(agent: 'codex' | 'claude', agentSessionId: string): string | null {
  if (agent === 'codex') {
    const root = join(process.env['CODEX_HOME'] ?? join(homedir(), '.codex'), 'sessions')
    const file = (function find(dir: string): string | undefined {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) {
          const hit = find(path)
          if (hit !== undefined) return hit
        } else if (entry.name.startsWith('rollout-') && entry.name.endsWith(`${agentSessionId}.jsonl`)) return path
      }
      return undefined
    })(root)
    if (file === undefined) return null
    const models = readFileSync(file, 'utf8').split('\n').flatMap((line) => {
      try {
        const row = JSON.parse(line) as { type?: string; payload?: { model?: string } }
        return row.type === 'turn_context' && row.payload?.model !== undefined ? [row.payload.model] : []
      } catch {
        return []
      }
    })
    return models.at(-1) ?? null
  }
  const projects = join(homedir(), '.claude', 'projects')
  if (!existsSync(projects)) return null
  for (const dir of readdirSync(projects)) {
    const file = join(projects, dir, `${agentSessionId}.jsonl`)
    if (!existsSync(file)) continue
    const models = readFileSync(file, 'utf8').split('\n').flatMap((line) => {
      try {
        const row = JSON.parse(line) as { message?: { model?: string } }
        return row.message?.model !== undefined && row.message.model !== '<synthetic>' ? [row.message.model] : []
      } catch {
        return []
      }
    })
    return models.at(-1) ?? null
  }
  return null
}

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-config needs a real-server run: launch with MISHU_VERIFY_MODE=real')
  const agents = (['codex', 'claude'] as const).filter((agent) => process.env[agent === 'codex' ? 'MISHU_REAL_CODEX' : 'MISHU_REAL_CLAUDE'] === '1')
  if (agents.length === 0) throw new Error('real-config spends the user\'s agent quota (two turns per agent): set MISHU_REAL_CODEX=1 and/or MISHU_REAL_CLAUDE=1')

  if (!info.realAgents) throw new Error('this run has a scratch HOME, so the agents have no login: relaunch with MISHU_VERIFY_REAL_AGENTS=1')

  for (const agent of agents) {
    const folder = join(info.workspace, `real-config-${agent}`)
    mkdirSync(folder, { recursive: true })
    const answers = () => page.texts('[data-testid="assistant-text"]')
    if (process.env['MISHU_REAL_CONFIG_REUSE'] === '1') {
      await page.goto(`${base}?theme=light#/new`)
      const id = await page.eval<string | undefined>(`fetch("/api/sessions").then((r) => r.json()).then((b) => b.sessions.filter((s) => s.agent === ${JSON.stringify(agent)} && s.started).sort((a, c) => c.createdAt.localeCompare(a.createdAt))[0]?.id)`)
      if (id === undefined) throw new Error(`MISHU_REAL_CONFIG_REUSE=1 but there is no started ${agent} session to continue`)
      await page.eval(`location.hash = "#/sessions/${id}"`)
      await page.waitForSelector('[data-testid="composer"]')
    } else {
      await page.goto(`${base}?theme=light#/new`)
      await startSessionFromWelcome({ page, message: 'Reply with the single word pong.', folder, agent })
      await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.toLowerCase().includes("pong"))', TURN_MS)
      await page.waitFor('document.querySelector("[data-testid=working-row]") === null', TURN_MS)
    }
    const before = await sessionNow(page)
    const model = before.configOptions.find((o) => o.category === 'model')
    const effort = before.configOptions.find((o) => o.category === 'thought_level')
    if (model !== undefined) await openConfigSettings(page)
    check(`${agent}: the settings popover has a model row found by category`, model !== undefined && (await page.count(`[data-testid="config-row-${model.id}"][data-category="model"]`)) === 1, before.configOptions.map((o) => [o.id, o.category]))
    await closeSettings(page)
    if (model === undefined) continue
    console.log(`${agent}: options ${JSON.stringify(before.configOptions.map((o) => [o.id, o.category, o.currentValue]))}`)
    await shot(`${agent}-before`)

    const named = process.env[`MISHU_REAL_CONFIG_MODEL_${agent.toUpperCase()}`]
    const target = model.options.find((o) => o.value === named) ?? model.options.filter((o) => o.value !== model.currentValue).find((o) => CHEAP.test(`${o.value} ${o.name}`)) ?? model.options.find((o) => o.value !== model.currentValue)
    if (target === undefined) throw new Error(`${agent} offers only one model: ${JSON.stringify(model.options)}`)
    await pick(page, model, target.value)
    const lowEffort = effort?.options.find((o) => LOW_EFFORT.test(o.value))
    if (effort !== undefined && lowEffort !== undefined) await pick(page, (await sessionNow(page)).configOptions.find((o) => o.id === effort.id) ?? effort, lowEffort.value)
    const after = await sessionNow(page)
    check(`${agent}: the agent confirmed the model ${target.value}`, after.configOptions.find((o) => o.id === model.id)?.currentValue === target.value && after.config[model.id] === target.value, after.config)
    await openConfigSettings(page)
    check(`${agent}: the model row shows it, and the control names it`, (await page.text(`[data-testid="config-current-${model.id}"]`))?.trim() === target.name && ((await page.text('[data-testid="config-settings"]')) ?? '').includes(target.name), await page.text('[data-testid="config-settings"]'))
    await shot(`${agent}-popover`)
    await closeSettings(page)
    await shot(`${agent}-changed`)

    const before2 = (await answers()).length
    await sendInComposer(page, 'Which model are you running as? Answer with only the model id.')
    await page.waitFor(`document.querySelectorAll("[data-testid=assistant-text]").length > ${String(before2)} && document.querySelector("[data-testid=working-row]") === null`, TURN_MS)
    const reply = (await answers()).at(-1) ?? ''
    const used = lastModelOf(agent, after.agentSessionId)
    console.log(`${agent}: chose ${target.value}; the agent says ${JSON.stringify(reply)}; its own log says the last turn ran on ${String(used)}`)
    check(`${agent}: the second turn ran on the chosen model (agent log: ${String(used)}, agent said: ${reply.slice(0, 80)})`, used === target.value || (used !== null && target.value.includes(used)) || reply.toLowerCase().includes(target.value.toLowerCase()), { used, reply })
    await shot(`${agent}-after`)
  }
}
