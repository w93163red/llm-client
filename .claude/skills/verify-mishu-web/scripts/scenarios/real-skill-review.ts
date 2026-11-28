import { lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentSkillFolders, outside } from '../../../../../scripts/verify/isolation.ts'
import { entryCount } from '../plugins.ts'
import { sendInComposer, startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const THRESHOLD = 'input[aria-label="Tool calls before a review"]'
const SEQUENCE =
  '[...document.querySelectorAll(\'[data-testid="user-bubble"], [data-testid="review-marker"], [data-testid="review-row"]\')].map((e) => e.textContent)'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-skill-review needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const serverSettings = () => page.eval<{ settings: { threshold: number; library: string; publishTo: string[] } }>('fetch("/api/skill-review/settings").then((r) => r.json())')
  const settingsOf = (publishTo: readonly string[]) => JSON.stringify({ publishTo })
  const plan = (skill: string, body: string) => {
    writeFileSync(info.plan, JSON.stringify([{ path: `${info.data}/skills/${skill}/SKILL.md`, content: `---\nname: ${skill}\n---\n${body}\n` }]))
  }

  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'pong', folder: info.workspace, agent: 'fake' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent === "pong"', 15000)
  const sessionHash = await page.eval<string>('location.hash')

  await page.click('[data-testid="rail-settings"]')
  await page.waitForSelector('nav[aria-label="Settings pages"]')
  const pages = await page.texts('nav[aria-label="Settings pages"] a')
  check('the rail Settings button opens General, and the settings.section slot adds Skills, Writing and the paper pipeline', pages.join(',') === 'General,Skills,Writing,Paper pipeline', pages)
  await page.click('nav[aria-label="Settings pages"] a[href="#/settings/skills"]')
  await page.waitForSelector(THRESHOLD)
  await page.waitForSelector('[data-testid="agent-folder"]')
  const agentRows = await page.eval<{ agent: string; published: string; text: string }[]>('[...document.querySelectorAll("[data-testid=agent-folder]")].map((e) => ({ agent: e.dataset.agent, published: e.dataset.published, text: e.textContent }))')
  check('the page lists where Claude Code, Codex, OpenCode and Pi load skills from, each published', agentRows.map((row) => `${row.agent}:${row.published}`).join(',') === 'claude:true,codex:true,opencode:true,pi:true', agentRows)
  const piRow = agentRows.find((row) => row.agent === 'pi')?.text ?? ''
  check('Pi shows the agent folder of the scratch HOME and the shared agents folder', piRow.includes(`${info.scratch}/home/.pi/agent/skills`) && piRow.includes(`${info.scratch}/home/.agents/skills`), piRow)
  await page.eval('document.querySelector("[data-testid=agent-folder]").scrollIntoView({ block: "center" })')
  await shot('agent-folders-light')
  const withoutPi = settingsOf((await serverSettings()).settings.publishTo.filter((folder) => !folder.includes('/.pi/') && !folder.includes('/.agents/')))
  await page.eval(`fetch("/api/skill-review/settings", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(withoutPi)} })`)
  const unpublished = await page.waitFor('document.querySelector("[data-testid=agent-folder][data-agent=pi]")?.dataset.published === "false"', 8000).then(() => page.eval<string>('[...document.querySelectorAll("[data-testid=agent-folder]")].filter((e) => e.dataset.published === "false").map((e) => e.dataset.agent).join(",")'), () => 'timeout')
  check('taking the Pi and the shared agents folder out of the publish list marks Codex, OpenCode and Pi as not published, and Claude Code as published, from the stream', unpublished === 'codex,opencode,pi', unpublished)
  await shot('agent-folders-pi-unpublished')
  const allThree = settingsOf(agentSkillFolders(info.scratch))
  await page.eval(`fetch("/api/skill-review/settings", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(allThree)} })`)
  check('putting it back marks Pi published again', await page.waitFor('document.querySelector("[data-testid=agent-folder][data-agent=pi]")?.dataset.published === "true"', 8000).then(() => true, () => false))
  check('the threshold starts at the default 15', (await page.eval<string>(`document.querySelector('${THRESHOLD}').value`)) === '15')
  const forkOff = await page.eval<boolean>('[...document.querySelectorAll("[role=radio]")].find((e) => e.textContent === "Background fork").disabled')
  check('Background fork is disabled when no installed agent supports fork', forkOff)
  check('and the page says why', ((await page.text('[data-testid="settings"]')) ?? '').includes('None of the installed agents reports session fork support'))

  await page.replaceText(THRESHOLD, '2')
  await page.pressEnter()
  await page.waitFor('fetch("/api/skill-review/settings").then((r) => r.json()).then((b) => b.settings.threshold === 2)')
  check('the new threshold is saved on the server', (await serverSettings()).settings.threshold === 2)
  await shot('settings-saved')

  await page.reload()
  await page.waitForSelector(THRESHOLD)
  check('the threshold is still 2 after a reload', (await page.eval<string>(`document.querySelector('${THRESHOLD}').value`)) === '2')

  await page.click('button[aria-label="Close"]')
  await page.waitFor('document.querySelector("[data-testid=settings]") === null')
  await page.goto(`${base}?theme=light${sessionHash}`)
  await page.waitForSelector('[data-testid="composer"]')

  plan('probe-skill', 'first version')
  await sendInComposer(page, 'tools 3')
  await page.waitFor('document.querySelectorAll("[data-testid=review-row]").length === 1', 40000)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  plan('probe-skill', 'second version')
  await sendInComposer(page, 'tools 3')
  await page.waitFor('document.querySelectorAll("[data-testid=review-row]").length === 2', 40000)
  const sequence = await page.eval<string[]>(SEQUENCE)
  const expected = ['pong', 'tools 3', 'Skill review (automatic)', 'Skill review: saved probe-skill', 'tools 3', 'Skill review (automatic)', 'Skill review: patched probe-skill']
  check('the transcript shows each review turn, then its result row, in order', JSON.stringify(sequence) === JSON.stringify(expected), sequence)
  const library = readFileSync(`${info.data}/skills/probe-skill/SKILL.md`, 'utf8')
  check('the library file holds the patched text', library.includes('second version'), library)
  await shot('transcript-rows')

  await page.click('[data-testid="review-row"] a')
  await page.waitFor('document.querySelector(\'[data-testid="skill-row"][data-focused="true"]\')?.dataset.skill === "probe-skill"', 15000)
  check('the link in the row opens Settings on that skill', (await page.eval<string>('location.hash')) === '#/settings/skills/probe-skill')
  await page.waitFor('document.querySelectorAll("[data-testid=review-entry]").length === 2')
  const lines = await page.texts('[data-testid="review-line"]')
  check('the log lists both reviews, newest first', lines.join('|') === 'patched probe-skill|saved probe-skill', lines)
  const owner = await page.eval<string>('document.querySelector(\'[data-testid="skill-row"][data-skill="probe-skill"]\').textContent')
  check('the skill table shows probe-skill as agent-owned', owner.includes('Agent') && owner.includes('Always'), owner)
  await shot('settings-skills-light')

  await page.goto(`${base}?theme=dark#/settings/skills/probe-skill`)
  await page.waitFor('document.querySelector(\'[data-testid="skill-row"][data-focused="true"]\')?.dataset.skill === "probe-skill"', 15000)
  check('the threshold is read back from the server on a fresh load', (await page.eval<string>(`document.querySelector('${THRESHOLD}').value`)) === '2')
  await shot('settings-skills-dark')
  await page.eval('document.querySelector("[data-testid=agent-folder]").scrollIntoView({ block: "center" })')
  await shot('agent-folders-dark')

  const noPolling = async () => (await entryCount(page, '/api/skill-review/log')) + (await entryCount(page, '/api/skill-review/skills')) + (await entryCount(page, '/api/skill-review/settings'))
  check('the Skills page never asked for the log, the skill table or the settings: the stream carries them', (await noPolling()) === 0)
  mkdirSync(`${info.data}/skills/by-hand`, { recursive: true })
  writeFileSync(`${info.data}/skills/by-hand/SKILL.md`, '---\nname: by-hand\n---\nwritten outside Mishu\n')
  check('a skill written into the library folder by hand appears in the table by itself', await page.waitFor('document.querySelector(\'[data-testid="skill-row"][data-skill="by-hand"]\') !== null', 8000).then(() => true, () => false))
  check('and still no request was made for it', (await noPolling()) === 0)
  await shot('skill-added-by-hand')

  rmSync(`${info.data}/skills/by-hand`, { recursive: true, force: true })

  const published = agentSkillFolders(info.scratch).map((folder) => join(folder, 'probe-skill'))
  const targets = published.map((link) => (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() === true ? readlinkSync(link) : null))
  check('all three agent skill folders in the scratch HOME (Claude, the shared agents folder, Pi) hold a link to the library copy of probe-skill', targets.every((target) => target === `${info.data}/skills/probe-skill`), targets)
  const { settings } = await serverSettings()
  const folders: Record<string, string> = { library: settings.library }
  settings.publishTo.forEach((folder, index) => {
    folders[`publishTo[${String(index)}]`] = folder
  })
  check('the server publishes only into the scratch folder', outside(info.scratch, folders).length === 0, settings.publishTo)
}
