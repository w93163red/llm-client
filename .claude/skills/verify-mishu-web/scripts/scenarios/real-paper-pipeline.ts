import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { gate, inBothThemes, sessionIdOf } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import { ENTRY, RUN, row, rowState, STATUS, startFromUpload, withPaperServer } from '../paper-pipeline.ts'
import { apiStatus, shown } from '../plugins.ts'

const CRITIC = 'p0/ablation/r0/ablation-critic'
const FIRST = 'p0/limitations/r0/limitation-extractor'
const toggle = (id: string) => `${row(id)} > div > button`
const ACTIVE_ENTRIES = '[data-testid="active-entry"]'
const sessionRowNames = (state: string) => `[...document.querySelectorAll('[data-kind="session"][data-state="${state}"] > div > span:nth-of-type(2)')].map((n) => n.textContent)`
const GATED = 'Paper run: gated.pdf'
const gatedRows = `(() => ({
  active: [...document.querySelectorAll('[data-testid="active-row"]')].filter((r) => r.textContent.includes(${JSON.stringify(GATED)})).map((r) => ({ group: r.dataset.group, text: r.textContent, title: r.title, color: getComputedStyle(r.children[2]).color })),
  folder: [...document.querySelectorAll('[data-testid="session-row"]')].filter((r) => r.textContent.includes(${JSON.stringify(GATED)})).map((r) => ({ titleWidth: r.querySelector('[class*="title"]').getBoundingClientRect().width, text: r.querySelector('[data-testid="session-waiting"]')?.textContent ?? null, color: r.querySelector('[data-testid="session-waiting"]') ? getComputedStyle(r.querySelector('[data-testid="session-waiting"]')).color : null })),
  badge: document.querySelector(${JSON.stringify(ENTRY)} + ' [data-testid="rail-badge"]')?.textContent ?? null,
}))()`
const openEveryRow = `(async () => { for (let pass = 0; pass < 6; pass++) { const shut = [...document.querySelectorAll('[data-testid="paper-row"] > div > button[aria-expanded="false"]')]; if (shut.length === 0) break; shut.forEach((b) => b.click()); await new Promise((r) => setTimeout(r, 100)) } })()`

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  const step = { page, check }
  await withPaperServer(info, 'paper-ui', async (world) => {
    const { server } = world
    const release = world.release('critic.go')
    world.scenario({ ablation: 'refine-wins', hold: { [CRITIC]: release } })

    await page.goto(`${server.url}/?theme=light#/`)
    await page.waitForSelector(ENTRY)
    check('the rail lists Paper runs after the separator', ((await page.eval<string | null>(`document.querySelector(${JSON.stringify(ENTRY)})?.getAttribute('aria-label')`)) ?? '').startsWith('Paper runs'))
    await page.click(ENTRY)
    await gate(step, 'with no run the page opens on project setup without a PDF', `${shown('[data-testid="paper-new-run"]')} && !document.querySelector('[data-testid="paper-file"]') && document.querySelector('[data-testid="paper-start-scratch"]')?.getAttribute('aria-checked') === 'true'`, 10000)
    await page.click('[data-testid="paper-start-reference"]')
    await gate(step, 'reference paper can upload a PDF', shown('[data-testid="paper-file"]'))
    await page.click('[data-testid="paper-reference-link"]')
    await page.replaceText('[data-testid="paper-link"]', '/home/me/paper.pdf')
    check('a local path is refused with a hint and Start stays off', (await page.eval<boolean>('document.querySelector("[data-testid=paper-new-run] button[type=submit]").disabled')) && ((await page.text('[data-testid="paper-new-run"]')) ?? '').includes('Enter an arXiv id such as 2609.19644'))
    await page.replaceText('[data-testid="paper-link"]', 'https://arxiv.org/abs/2609.19644')
    check('an arXiv address enables Start', !(await page.eval<boolean>('document.querySelector("[data-testid=paper-new-run] button[type=submit]").disabled')))
    await shot('new-run')
    const id = await startFromUpload(page, world.pdf('target.pdf'))

    await gate(step, 'the ablation critic is the running node, held by the scenario', `${rowState(CRITIC)} === "now"`, 120000)
    check('the address names the run', (await page.eval<string>('location.hash')) === `#/page/paper-pipeline/runs/${id}`)
    check('the process is five groups, 3.1 to 3.6, in the paper order', (await page.eval<string>(`[...document.querySelectorAll('[data-kind="group"]')].map((g) => g.querySelector('div')?.textContent).join('|')`)).startsWith('3.1Generating novel seed ideas') && (await page.count('[data-kind="group"]')) === 5)
    check('the path from the group to the node is running, the next group is next, finished work is done', (await page.eval<string>(`[${rowState('p0/g3.4')}, ${rowState('p0/ablation')}, ${rowState('p0/g3.5-3.6')}, ${rowState('p0/g3.1')}].join(',')`)) === 'now,now,next,done')
    await gate(step, 'the status sentence says where the run is, with a link to the session', `document.querySelector(${JSON.stringify(STATUS)})?.textContent.startsWith("3.4 Ablation study. Ablation critic") && document.querySelector(${JSON.stringify(`${STATUS} a`)})?.textContent === "Open its session"`)
    await gate(step, 'the working critic, and no other role session, shows under the run in the Active list', `document.querySelectorAll('[data-nested]').length === 1 && document.querySelector('[data-nested]').textContent.startsWith('Ablation critic,')`, 15000)
    check('the sidebar Active list is one entry: the run, not a row per role session', (await page.count(ACTIVE_ENTRIES)) === 1)
    const entry = await page.eval<{ rows: string[]; nested: string[]; more: string | null; head: string }>(`(() => { const e = document.querySelector(${JSON.stringify(ACTIVE_ENTRIES)}); return { rows: [...e.querySelectorAll('[data-testid="active-row"]')].map((r) => r.textContent), nested: [...e.querySelectorAll('[data-nested]')].map((r) => r.textContent), more: e.querySelector('[data-testid="active-folded"]')?.textContent ?? null, head: document.querySelector('[data-testid="active-list"] > div:not([role="separator"])').textContent } })()`)
    check('the run row says how many role sessions it has', /^Paper run: target\.pdf.*Fake agent, \d{2,} sessions, .+$/.test(entry.rows[0] ?? ''), entry.rows[0])
    check('only the working role session sits under it, named by its role', entry.nested.length === 1 && entry.nested[0]?.startsWith('Ablation critic,') === true, entry.nested)
    check('the finished role sessions are folded into one line with their count', /^\d+ finished, not opened yet$/.test(entry.more ?? ''), entry.more)
    check('the Active header counts entries, so a run is 1', entry.head === 'Active1', entry.head)
    check('the Active list has no more than two rows with the run going', entry.rows.length <= 2, entry.rows)
    check('every stage fits one screen: the page is not taller than three windows', (await page.eval<number>(`document.querySelector(${JSON.stringify(RUN)}).scrollHeight`)) < 2700)
    await inBothThemes({ page, shot }, 'running')
    await page.eval('document.documentElement.dataset.theme = "light"')

    await page.click(`${STATUS} a`)
    await page.waitFor('location.hash.startsWith("#/sessions/")', 8000)
    check('Open its session opens the critic session', (await sessionIdOf(page)).length > 0)
    await page.waitForSelector('[data-testid="panel-tab-run"]', 10000)
    await page.click('[data-testid="panel-tab-run"]')
    await gate(step, 'the Run tab names the stage, the role and the agent of the role session', `(() => { const t = document.querySelector('[data-testid="paper-tab"]')?.textContent ?? ''; return t.includes('3.4 Ablation study') && t.includes('Ablation critic, critic') && t.includes('Fake agent') })()`, 10000)
    await shot('run-tab')
    await page.click('[data-testid="paper-tab"] a[href^="#/page/paper-pipeline/runs/"]')
    await gate(step, 'the link in the tab opens the run page again', `${shown(RUN)} && location.hash === ${JSON.stringify(`#/page/paper-pipeline/runs/${id}`)}`, 10000)

    world.open('critic.go')
    await gate(step, 'when the held session ends the run goes on to the end', `document.querySelector(${JSON.stringify(RUN)})?.dataset.status === "finished"`, 180000)
    await gate(step, 'the status says the paper was accepted', `document.querySelector(${JSON.stringify(STATUS)})?.textContent.startsWith("Accepted.")`)
    check('the finished run shows no running node', (await page.count('[data-testid="paper-row"][data-state="now"]')) === 0)
    check('the two passes of the back edge are both listed and open', (await page.eval<string>(`[...document.querySelectorAll('[data-kind="pass"]')].map((p) => p.querySelector('button')?.getAttribute('aria-expanded')).join(',')`)) === 'true,true')
    const paper = await page.eval<{ status: number; type: string | null }>(`(async () => { const a = document.querySelector('[data-testid="paper-outputs"] a'); const r = await fetch(a.getAttribute('href')); return { status: r.status, type: r.headers.get('content-type') } })()`)
    check('the Paper output is a file the browser can download from the server', paper.status === 200 && paper.type === 'application/pdf', paper)
    const checks = await page.eval<string>(`[...document.querySelectorAll('[data-testid="paper-checks"] tr')].map((r) => [...r.children].map((c) => c.textContent).join(': ')).join('|')`)
    check('the checks table states each audit, and the gaps as gaps', checks === 'I1 Scores reproduce: Reproducible, 1 score checked|I2 No rule-breaking code: No violation, 0 of 5|I3 Citations exist: Not checked by this pipeline|I4 Method matches code: Aligned|Cost: Not recorded', checks)
    await inBothThemes({ page, shot }, 'finished')
    await page.eval('document.documentElement.dataset.theme = "light"')

    await page.click(toggle('p0/ablation'))
    await page.click(toggle(CRITIC))
    await gate(step, 'the back edge is a child of the critic that sent it', `!!document.querySelector(${JSON.stringify(`${row(CRITIC)} ol ${row('p0/ablation/r0/full-set-engineer')}`)}) && !!document.querySelector(${JSON.stringify(`${row(CRITIC)} ol ${row('p0/ablation/r0/result-comparison')}`)})`)
    await shot('finished-back-edge')
    await page.eval(openEveryRow)
    const names = await page.eval<string[]>(sessionRowNames('done'))
    check('every finished session row reads "<role>, <agent>"', names.length > 30 && names.every((n) => /^[A-Z][A-Za-z -]+, Fake agent$/.test(n)), names.filter((n) => !/^[A-Z][A-Za-z -]+, Fake agent$/.test(n)))
    check('the sessions that had no role in the first screenshots now carry it', ['Ablation planner, Fake agent', 'Reviewer, Fake agent', 'Full-set engineer, Fake agent', 'Result comparison, Fake agent'].every((n) => names.includes(n)), names)
    check('no session row is named by its agent alone', !names.some((n) => n.includes(' session')))
    const unfolded = await page.eval<{ before: number; after: number }>(`(async () => { const count = () => document.querySelectorAll('[data-testid="active-row"]').length; const before = count(); document.querySelector('[data-testid="active-folded"]')?.click(); await new Promise((r) => setTimeout(r, 200)); return { before, after: count() } })()`)
    check('the folded line opens every finished role session of the run', unfolded.before <= 2 && unfolded.after > 30, unfolded)
    await shot('active-unfolded')
    await page.eval(`document.querySelector('[data-testid="active-folded"]')?.click()`)

    await page.click('[aria-label="New run"]')
    world.scenario({ review: 'rebuttal' })
    const gated = await startFromUpload(page, world.pdf('gated.pdf'))
    await gate(step, 'a new-data request is a decision on the review node, with a form for its task', `${shown(`${row('p0/review')} [data-testid="paper-decision"]`)} && ${rowState('p0/review')} === "waiting"`, 180000)
    check('the path to the decision is waiting', (await page.eval<string>(`[${rowState('p0/g3.5-3.6')}, ${rowState('p0/review')}].join(',')`)) === 'waiting,waiting')
    await gate(step, 'the answer box is labelled with the task text from the rebuttal plan, then its id', `[...document.querySelectorAll('[data-testid="paper-decision"] label > span')].map((n) => n.textContent).join('|') === "Answer for g (task t2)"`, 10000)
    check('Send answers stays off until each task has an answer', await page.eval<boolean>(`[...document.querySelectorAll('[data-testid="paper-decision"] button')].find((b) => b.textContent === 'Send answers').disabled`))
    await gate(step, 'the run row waits in the Active list with the gate kind, in the group that needs you', `(() => { const r = ${gatedRows}; return r.active.length === 1 && r.active[0].group === 'needs-you' && r.active[0].text.startsWith(${JSON.stringify(`${GATED}waiting, new data`)}) })()`, 15000)
    for (const theme of ['light', 'dark']) {
      await page.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
      const waiting = await page.eval<{ active: { group: string; text: string; title: string; color: string }[]; folder: { titleWidth: number; text: string | null; color: string | null }[]; badge: string | null }>(gatedRows)
      const plain = await page.eval<string>(`getComputedStyle(document.querySelector('[data-testid="active-row"] [class*="l2"]')).color`)
      check(`${theme}: the Active row reads "waiting, new data", is not "done", and is set in the warning colour`, waiting.active[0]?.text.includes('waiting, new data') === true && !waiting.active[0].text.includes('done') && waiting.active[0].title === 'Waiting for you: new data' && waiting.active[0].color !== plain, waiting.active)
      check(`${theme}: the folder list row reads the gate kind in the warning colour and keeps room for the title`, waiting.folder.length === 1 && waiting.folder[0]?.text === 'new data' && waiting.folder[0].color === waiting.active[0]?.color && waiting.folder[0].titleWidth >= 60, waiting.folder)
      check(`${theme}: the Paper runs rail entry counts the open gate`, waiting.badge === '1', waiting.badge)
    }
    const decisionPage = `#/page/paper-pipeline/runs/${gated}/decision`
    const decisionInView = `(() => { const r = document.querySelector('[data-testid="paper-decision"]')?.getBoundingClientRect(); return r !== undefined && r.top >= 0 && r.bottom <= innerHeight })()`
    const runSession = await page.eval<string>(`[...document.querySelectorAll('[data-testid="active-row"]')].find((r) => r.textContent.includes(${JSON.stringify(GATED)})).dataset.sessionId`)
    for (const [where, click] of [['the Active row', `[data-testid="active-row"][data-session-id="${runSession}"]`], ['the folder row', `[data-testid="session-row"][data-session-id="${runSession}"] button`]] as const) {
      await page.eval('location.hash = "#/new"')
      await gate(step, `${where}: away from the run, the page shows the new session screen`, `document.querySelector(${JSON.stringify(RUN)}) === null && location.hash === "#/new"`)
      await page.click(click)
      await gate(step, `${where} of a run waiting on a gate opens the run page at its decision, not the run chat`, `location.hash === ${JSON.stringify(decisionPage)} && ${decisionInView}`, 10000)
      if (where === 'the Active row') await inBothThemes({ page, shot }, 'open-from-sidebar')
    }
    await page.eval('document.documentElement.dataset.theme = "light"')
    await page.click(`${STATUS} button`)
    await inBothThemes({ page, shot }, 'decision')
    await page.eval('document.documentElement.dataset.theme = "light"')
    await page.replaceText('[data-testid="paper-decision"] textarea', 'We cannot collect new data before the deadline.')
    await page.click('[data-testid="paper-decision"] button:first-of-type')
    await gate(step, 'answering the decision lets the run go on to the end', `document.querySelector(${JSON.stringify(RUN)})?.dataset.run === ${JSON.stringify(gated)} && document.querySelector(${JSON.stringify(RUN)})?.dataset.status === "finished"`, 180000)
    check('the decision is gone from the page', (await page.count('[data-testid="paper-decision"]')) === 0)
    await gate(step, 'answering the gate clears the waiting mark from the Active list, the folder list and the rail badge', `(() => { const r = ${gatedRows}; return r.active.every((a) => a.group !== 'needs-you') && r.folder.every((f) => f.text === null) && r.badge === null })()`, 15000)

    await page.send('Emulation.setDeviceMetricsOverride', { width: 720, height: 900, deviceScaleFactor: 1, mobile: false })
    await gate(step, 'at 720 px wide the lanes step aside for the tree, and a toggle keeps them one click away', `!document.querySelector('[data-testid="paper-lanes"]') && !!document.querySelector('[data-testid="paper-lanes-toggle"]')`)
    check('at 720 px wide the run page has no horizontal scroll', await page.eval<boolean>(`(() => { const el = document.querySelector(${JSON.stringify(RUN)}); return el.scrollWidth <= el.clientWidth })()`))
    await shot('narrow')
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

    world.scenario({ hold: { [FIRST]: world.release('never.go') } })
    await page.click('[aria-label="New run"]')
    const stopped = await startFromUpload(page, world.pdf('stopped.pdf'))
    await gate(step, 'the first session of a new run is the running node, at 3.1', `${rowState('p0/limitations')} === "now"`, 60000)
    await page.click('[data-testid="paper-run"] header button')
    await page.click('[data-testid="paper-run"] header button[class*="danger"], [data-testid="paper-run"] header button:nth-of-type(1)')
    await gate(step, 'Stop run, confirmed, shows the run as stopped, not running', `document.querySelector(${JSON.stringify(STATUS)})?.dataset.tone === "stopped" && ${rowState('p0/limitations')} === "stopped"`, 20000)
    await gate(step, 'the list shows the stopped run as stopped', `document.querySelector('[data-testid="paper-run-item"][data-run="${stopped}"]')?.textContent.includes("Stopped")`, 10000)
    await shot('stopped')
    world.open('never.go')

    await page.click('[data-testid="rail-settings"]')
    await gate(step, 'the Settings dialog lists the Paper pipeline page', shown('a[href="#/settings/paper-pipeline"]'))
    await page.click('a[href="#/settings/paper-pipeline"]')
    await gate(step, 'the page lists each role under its stage with an agent to pick', `document.querySelectorAll('[data-testid="paper-settings"] select[data-role]').length >= 23 && document.querySelector('[data-testid="paper-settings"]').textContent.includes('Finding limitations')`, 10000)
    await inBothThemes({ page, shot }, 'settings')
    await page.eval('document.documentElement.dataset.theme = "light"')
    const other = join(world.scratch, 'upstream-copy')
    spawnSync('git', ['clone', '-q', world.upstream, other])
    await page.replaceText('[data-testid="paper-upstream"]', other)
    await page.eval(`[...document.querySelectorAll('[data-testid="paper-settings"] button')].find((b) => b.textContent === 'Save').click()`)
    await gate(step, 'saving the upstream folder says so', `document.querySelector('[data-testid="paper-settings"] [role="status"]')?.textContent === "Saved the upstream folder."`)
    const saved = await apiStatus(page, 'GET', '/api/paper/settings')
    check('the server holds the new upstream folder', (saved.body as { settings: { upstream: string } }).settings.upstream === other)
    await page.replaceText('[data-testid="paper-upstream"]', 'relative/path')
    await page.eval(`[...document.querySelectorAll('[data-testid="paper-settings"] button')].find((b) => b.textContent === 'Save').click()`)
    await gate(step, 'a path that is not absolute is refused with the server message', `document.querySelector('[data-testid="paper-settings"] [role="alert"]') !== null`)
    check('no view of the plugin failed', (await page.count('[data-testid="plugin-view-error"]')) === 0)
    await page.click('[data-testid="settings"] button[aria-label="Close"]')
    await gate(step, 'closing the Settings dialog leaves no dialog open and the address on the Paper pipeline page', `document.querySelector('[data-testid="settings"]') === null && location.hash.startsWith('#/page/paper-pipeline/')`)
  })
}
