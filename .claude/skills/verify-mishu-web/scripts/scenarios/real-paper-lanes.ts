import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { gate, inBothThemes, sleep } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'
import { ENTRY, RUN, row, rowState, startFromUpload, withPaperServer } from '../paper-pipeline.ts'

const CRITIC = 'p0/ablation/r0/ablation-critic'
const VERIFIER = 'p0/limitations/r0/limitation-verifier'
const NODES = '[data-testid="paper-node"]'
const LANES = '[data-testid="paper-lanes"]'
const toggleOf = (id: string) => `${row(id)} > div > button`

type Check = ScenarioContext['check']

const alignment = `(() => {
  const out = []
  for (const n of document.querySelectorAll(${JSON.stringify(NODES)})) {
    const dot = document.querySelector('[data-dot="' + n.dataset.row + '"]')
    if (dot === null) { out.push({ id: n.dataset.node, missing: true }); continue }
    const a = n.querySelector('circle').getBoundingClientRect()
    const d = dot.getBoundingClientRect()
    out.push({ id: n.dataset.node, off: Math.abs(a.top + a.height / 2 - (d.top + d.height / 2)) })
  }
  return out
})()`

const crowding = `(() => {
  const pts = [...document.querySelectorAll(${JSON.stringify(NODES)})].map((n) => { const r = n.querySelector('circle').getBoundingClientRect(); return { id: n.dataset.node, x: r.left + r.width / 2, y: r.top + r.height / 2 } })
  let min = Infinity
  let pair = ''
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)
    if (d < min) { min = d; pair = pts[i].id + ' | ' + pts[j].id }
  }
  return { count: pts.length, min, pair }
})()`

const railProblems = `(() => {
  const svg = document.querySelector(${JSON.stringify(LANES)})
  const box = svg.getBoundingClientRect()
  const mains = [...svg.querySelectorAll(':scope > line')].slice(0, 4).map((l) => Number(l.getAttribute('x1')))
  const lanes = ['candidate', 'critic', 'refine', 'you']
  const problems = []
  const rails = [...svg.querySelectorAll('path[data-kind="rail"]')]
  for (const p of rails) {
    const name = p.dataset.lane + ' slot ' + p.dataset.slot + ' ' + p.dataset.nodes.split(' ')[0]
    const d = p.getAttribute('d')
    const curves = (d.match(/C/g) || []).length
    if ((d.match(/M/g) || []).length !== 1 || curves !== 2) problems.push(name + ': not one fork and one merge in one path (' + d + ')')
    const total = p.getTotalLength()
    const main = mains[lanes.indexOf(p.dataset.lane)]
    const start = p.getPointAtLength(0)
    const end = p.getPointAtLength(total)
    if (Math.abs(start.x - main) > 0.5 || Math.abs(end.x - main) > 0.5) problems.push(name + ': does not leave and rejoin the main rail')
    let gap = 0
    let prev = start
    const pts = []
    for (let t = 0.5; t <= total; t += 0.5) { const q = p.getPointAtLength(t); gap = Math.max(gap, Math.hypot(q.x - prev.x, q.y - prev.y)); prev = q; pts.push(q) }
    if (gap > 1) problems.push(name + ': gap of ' + gap.toFixed(2) + ' px along the path')
    const ids = p.dataset.nodes.split(' ')
    for (const id of ids) {
      const g = svg.querySelector('[data-node="' + CSS.escape(id) + '"]') || [...svg.querySelectorAll('[data-testid="paper-node"]')].find((n) => n.dataset.node === id)
      const r = g.querySelector('circle').getBoundingClientRect()
      const cx = r.left + r.width / 2 - box.left
      const cy = r.top + r.height / 2 - box.top
      const near = Math.min(...pts.map((q) => Math.hypot(q.x - cx, q.y - cy)))
      if (near > 1) problems.push(name + ': node ' + id + ' is ' + near.toFixed(1) + ' px off its rail')
    }
    const firstNode = [...svg.querySelectorAll('[data-testid="paper-node"]')].find((n) => n.dataset.node === ids[0])
    const lastNode = [...svg.querySelectorAll('[data-testid="paper-node"]')].find((n) => n.dataset.node === ids[ids.length - 1])
    const y0 = firstNode.querySelector('circle').getBoundingClientRect().top + 13 - box.top
    const y1 = lastNode.querySelector('circle').getBoundingClientRect().top + 13 - box.top
    if (start.y > y0 + 0.5 || end.y < y1 - 0.5) problems.push(name + ': the rail does not enclose its nodes')
  }
  return { rails: rails.length, problems }
})()`

async function railsWhole(page: Page, label: string, check: Check, atLeast: number): Promise<void> {
  const found = await page.eval<{ rails: number; problems: string[] }>(railProblems)
  check(`${label}: ${String(found.rails)} side rails, each one path with one fork and one merge, joined to the main rail at both ends, with no gap along it and every node of its slot on it`, found.rails >= atLeast && found.problems.length === 0, found.problems.slice(0, 4))
}

async function aligned(page: Page, label: string, check: Check): Promise<void> {
  const rows = await page.eval<{ id: string; off?: number; missing?: boolean }[]>(alignment)
  const bad = rows.filter((r) => r.missing === true || (r.off ?? 99) > 1)
  check(`${label}: every node sits on the row it belongs to (${String(rows.length)} nodes, each within 1 px of its row's dot)`, rows.length > 0 && bad.length === 0, bad.slice(0, 5))
  const crowd = await page.eval<{ count: number; min: number; pair: string }>(crowding)
  check(`${label}: no two nodes overlap (closest pair ${Number.isFinite(crowd.min) ? crowd.min.toFixed(1) : 'none'} px)`, crowd.count < 2 || crowd.min >= 14, crowd)
}

const size = (page: Page, width: number, height: number) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })

const heads = (page: Page) => page.eval<string>(`[...document.querySelectorAll('[data-testid="paper-lane-head"]')].map((h) => h.dataset.lane + ':' + h.dataset.status).join(',')`)

const VISIBLE = "Object.defineProperty(Document.prototype, 'hidden', { get() { return false } })"

interface Snap {
  readonly pixelsWide: number
  readonly width: number
  readonly rects: readonly { readonly selector: string; readonly top: number; readonly bottom: number; readonly left: number; readonly right: number }[]
}

function webkit(dir: string, helper: string, url: string, name: string, width: number, click: string, check: Check): void {
  const run = spawnSync(helper, [url, join(dir, `${name}.png`), String(width), '900', click === '-' ? NODES : '[data-testid="paper-lanes-toggle"]', click, `${NODES} > circle:first-of-type`, '[data-dot]'], { encoding: 'utf8', env: { ...process.env, MISHU_SNAP_SCRIPT: VISIBLE } })
  if (run.status !== 0) {
    check(`WebKit ${name}: took the screenshot`, false, run.stderr)
    return
  }
  const snap = JSON.parse(run.stdout) as Snap
  const nodes = snap.rects.filter((r) => r.selector.includes('circle'))
  const dots = snap.rects.filter((r) => r.selector === '[data-dot]').map((r) => (r.top + r.bottom) / 2)
  const off = nodes.filter((n) => !dots.some((y) => Math.abs((n.top + n.bottom) / 2 - y) <= 1))
  check(`WebKit ${name}: ${String(nodes.length)} nodes, each on a row (within 1 px of a row's dot), painted at 1x`, nodes.length > 0 && off.length === 0 && snap.pixelsWide === snap.width, { off: off.slice(0, 3), ratio: snap.pixelsWide / snap.width })
}

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  const step = { page, check }
  const themes = { page, shot }
  await withPaperServer(info, 'paper-lanes', async (world) => {
    const { server } = world
    const dir = join(info.scratch, 'real-paper-lanes')
    mkdirSync(dir, { recursive: true })
    const helper = join(dir, 'webkit-snap')
    const built = spawnSync('swiftc', ['-O', join(import.meta.dirname, '..', 'webkit-snap.swift'), '-o', helper], { encoding: 'utf8' })
    const haveWebKit = built.status === 0
    check('the WebKit snapshot helper compiled', haveWebKit, built.stderr)
    const release = world.release('critic.go')
    world.scenario({ ablation: 'refine-wins', hold: { [CRITIC]: release } })

    await page.goto(`${server.url}/?theme=light#/`)
    await page.waitForSelector(ENTRY)
    await page.click(ENTRY)
    const id = await startFromUpload(page, world.pdf('lanes.pdf'))
    await gate(step, 'the ablation critic is the running node', `${rowState(CRITIC)} === "now"`, 120000)
    await gate(step, 'the lane graph is drawn, with a head for each of Candidate, Critic, Refine and You', `document.querySelectorAll(${JSON.stringify(NODES)}).length > 5 && document.querySelectorAll('[data-testid="paper-lane-head"]').length === 4`, 20000)
    const runUrl = `${server.url}/?theme=light#/page/paper-pipeline/runs/${id}`

    await inBothThemes(themes, 'running-wide')
    const running = await heads(page)
    check('the lane heads say what each lane is doing: the critic lane is Running, You is Completed', running.includes('critic:Running') && running.includes('you:Completed'), running)
    check('the shell keeps its width: the run list is not squeezed by the lanes', (await page.eval<number>(`document.querySelector('[data-testid="paper-runs"]').getBoundingClientRect().left`)) > 300)
    await aligned(page, 'running, rows collapsed', check)
    check('the legend lists only the glyphs present: no Waiting for you and no Invalid artifact in a run that needs neither', await page.eval<boolean>(`(() => { const l = [...document.querySelectorAll('[data-legend]')].map((e) => e.dataset.legend); return l.includes('artifact') && l.includes('verdict') && l.includes('now') && l.includes('next') && !l.includes('wait') && !l.includes('error') })()`))
    const ring = await page.eval<string>(`getComputedStyle(document.querySelector('[class*="sNow"] [class*="ring"]')).animationName`)
    check('a running node turns its ring', ring !== 'none', ring)
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    const calm = await page.eval<string>(`getComputedStyle(document.querySelector('[class*="sNow"] [class*="ring"]')).animationName`)
    check('with prefers-reduced-motion the running ring does not turn', calm === 'none', calm)
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })

    await page.click('[data-testid="paper-lane-head"][data-lane="critic"]')
    await sleep(400)
    const focused = await page.eval<{ pressed: string; faded: number; dimmed: number; reset: boolean }>(`({ pressed: document.querySelector('[data-testid="paper-lane-head"][data-lane="critic"]').getAttribute('aria-pressed'), faded: [...document.querySelectorAll('[data-testid="paper-lane-head"]')].filter((h) => getComputedStyle(h).opacity < 1).length, dimmed: [...document.querySelectorAll(${JSON.stringify(NODES)})].filter((n) => n.dataset.lane !== 'critic' && getComputedStyle(n).opacity < 0.5).length, reset: !document.querySelector('[data-testid="paper-all-lanes"]').disabled })`)
    check('clicking the Critic head focuses that lane: the other heads and nodes fade and All lanes turns on', focused.pressed === 'true' && focused.faded === 3 && focused.dimmed > 3 && focused.reset, focused)
    await shot('running-focus-critic')
    await page.click('[data-testid="paper-all-lanes"]')
    await sleep(400)
    check('All lanes brings every lane back', await page.eval<boolean>(`[...document.querySelectorAll(${JSON.stringify(NODES)})].every((n) => getComputedStyle(n).opacity > 0.9)`))

    await page.click(toggleOf('p0/g3.2'))
    await sleep(300)
    const hoisted = await page.eval<{ rows: string[]; counts: number[] }>(`(() => { const ns = [...document.querySelectorAll(${JSON.stringify(NODES)})].filter((n) => n.dataset.row === 'p0/g3.2'); return { rows: ns.map((n) => n.dataset.lane + ':' + n.dataset.kind), counts: ns.map((n) => Number(n.dataset.count)) } })()`)
    check('collapsing 3.2 puts one node per lane on the 3.2 row, each with the count of the steps it holds', hoisted.rows.length >= 2 && hoisted.counts.filter((c) => c > 1).length >= 2, hoisted)
    await aligned(page, 'after collapsing 3.2', check)
    await shot('running-collapsed-group')
    await page.click(toggleOf('p0/g3.2'))

    await page.click('[data-testid="paper-expand-all"]')
    await size(page, 1440, 2800)
    await sleep(500)
    await inBothThemes(themes, 'running-expanded-tall')
    await aligned(page, 'running, every row open (tall)', check)
    await railsWhole(page, 'running, every row open', check, 6)
    check('the parallel tasks of the subset stage have a side rail per slot in both the Candidate and the Critic lane', await page.eval<boolean>(`['candidate', 'critic'].every((lane) => document.querySelectorAll('${LANES} path[data-kind="rail"][data-lane="' + lane + '"]').length >= 3)`))
    check('a back edge and a Reject that leads to the next round are drawn as sent-back curves', await page.eval<boolean>(`document.querySelectorAll('${LANES} path[data-kind="retry"]').length >= 4`))
    await size(page, 1440, 900)

    const tall = await page.eval<number>(`document.querySelector('[data-testid="paper-process"]').getBoundingClientRect().height`)
    await page.click('[data-testid="paper-overview"]')
    await sleep(400)
    const flat = await page.eval<number>(`document.querySelector('[data-testid="paper-process"]').getBoundingClientRect().height`)
    check('Overview compacts the rows', flat < tall * 0.8, { tall, flat })
    await aligned(page, 'overview', check)
    await size(page, 1440, 2200)
    await sleep(400)
    await shot('running-overview-light')
    await size(page, 1440, 900)
    await page.click('[data-testid="paper-overview"]')

    await page.eval(`document.querySelector('[data-node="${VERIFIER}"]').scrollIntoView({ block: 'center' })`)
    await page.click(`[data-node="${VERIFIER}"]`)
    await gate(step, 'a click on a node opens its detail pane', `!!document.querySelector('[data-testid="paper-node-pane"]')`)
    const pane = await page.eval<{ head: string; text: string; session: string | null; chat: string | null; files: string[] }>(`(() => { const p = document.querySelector('[data-testid="paper-node-pane"]'); return { head: p.querySelector('b').textContent, text: p.textContent, session: p.querySelector('[data-testid="paper-node-session"]')?.getAttribute('href') ?? null, chat: p.querySelector('[data-testid="paper-node-chat"]')?.getAttribute('href') ?? null, files: [...p.querySelectorAll('a[href*="/file?path="]')].map((a) => a.textContent) } })()`)
    check('the pane names the session by role and agent, with state, start time, duration and the files it wrote', pane.head === 'Verifier, Fake agent' && /Completed/.test(pane.text) && /Started/.test(pane.text) && /Took/.test(pane.text) && pane.files.length > 0, pane)
    check('Open its session and Show in its chat both lead into the app', pane.session?.startsWith('#/sessions/') === true && pane.chat?.startsWith('#/sessions/') === true && pane.session !== pane.chat, pane)
    const href = await page.eval<string>(`document.querySelector('[data-testid="paper-node-pane"] a[href*="/file?path="]').getAttribute('href')`)
    const fetched = await page.eval<number>(`fetch(${JSON.stringify(href)}).then((r) => r.status)`)
    check('a file link of the pane opens a file of the run folder', fetched === 200, { href, fetched })
    await inBothThemes(themes, 'running-select')
    await page.click('[data-testid="paper-node-pane"] button[aria-label="Close the detail"]')
    check('the pane closes', (await page.count('[data-testid="paper-node-pane"]')) === 0)
    if (haveWebKit) webkit(dir, helper, runUrl, 'webkit-running-wide', 1440, '-', check)

    await size(page, 720, 900)
    await sleep(500)
    check('at 720 px the run page starts on the tree alone, and the lanes are one click away', (await page.count(LANES)) === 0 && (await page.count('[data-testid="paper-lanes-toggle"]')) === 1)
    await shot('running-narrow-tree-light')
    await page.click('[data-testid="paper-lanes-toggle"]')
    await sleep(500)
    check('Show lanes brings the lanes in, and the run view scrolls sideways inside itself, the shell does not', (await page.count(LANES)) === 1 && (await page.eval<boolean>(`document.documentElement.scrollWidth <= innerWidth`)))
    await aligned(page, 'narrow with lanes', check)
    await inBothThemes(themes, 'running-narrow-lanes')
    await page.eval(`document.querySelector('[data-testid="paper-process"]').closest('main').scrollLeft = 9999`)
    await sleep(200)
    await shot('running-narrow-lanes-scrolled')
    if (haveWebKit) webkit(dir, helper, runUrl, 'webkit-running-narrow', 720, '[data-testid="paper-lanes-toggle"]', check)
    await size(page, 1440, 900)
    await sleep(300)
    check('back at 1440 px the lanes stay on, as chosen', (await page.count(LANES)) === 1)

    world.open('critic.go')
    await gate(step, 'when the held critic ends, its node lands with an arrival animation along its curve', `!!document.querySelector('${LANES} [class*="arrive"]')`, 30000)
    await gate(step, 'the run goes on to the end', `document.querySelector(${JSON.stringify(RUN)})?.dataset.status === "finished"`, 180000)
    await sleep(1800)
    await inBothThemes(themes, 'finished-wide')
    const finished = await heads(page)
    check('a finished run has Completed in every lane head and no running node', finished.split(',').every((h) => h.endsWith(':Completed')) && (await page.count(`${NODES}[data-state="now"]`)) === 0, finished)
    await aligned(page, 'finished', check)
    await page.click('[data-testid="paper-expand-all"]')
    await size(page, 1440, 4200)
    await sleep(500)
    await shot('finished-expanded-tall-light')
    await aligned(page, 'finished, every row open (tall)', check)
    await railsWhole(page, 'finished, every row open', check, 6)
    await size(page, 1440, 900)
    if (haveWebKit) webkit(dir, helper, runUrl, 'webkit-finished-wide', 1440, '-', check)

    world.scenario({ review: 'rebuttal' })
    await page.click('[aria-label="New run"]')
    const gated = await startFromUpload(page, world.pdf('gated-lanes.pdf'))
    await gate(step, 'the new-data request waits on the review node', `${rowState('p0/review')} === "waiting"`, 180000)
    await gate(step, 'the You lane holds a waiting node on the review row, and its head says Waiting', `!!document.querySelector('${NODES}[data-lane="you"][data-kind="wait"][data-row="p0/review"]') && (document.querySelector('[data-testid="paper-lane-head"][data-lane="you"]').dataset.status === 'Waiting')`, 20000)
    await aligned(page, 'gated', check)
    await inBothThemes(themes, 'gated-wide')
    await page.click(`${NODES}[data-kind="wait"]`)
    await gate(step, 'the wait node offers Go to the decision', `[...document.querySelectorAll('[data-testid="paper-node-pane"] button')].some((b) => b.textContent === 'Go to the decision')`)
    await page.eval(`[...document.querySelectorAll('[data-testid="paper-node-pane"] button')].find((b) => b.textContent === 'Go to the decision').click()`)
    await sleep(600)
    await gate(step, 'Go to the decision brings the form into view', `(() => { const r = document.querySelector('[data-testid="paper-decision"]')?.getBoundingClientRect(); return r !== undefined && r.top >= 0 && r.bottom <= innerHeight })()`)
    await shot('gated-decision')
    if (haveWebKit) webkit(dir, helper, `${server.url}/?theme=light#/page/paper-pipeline/runs/${gated}`, 'webkit-gated-wide', 1440, '-', check)

    world.scenario({ broken: { [VERIFIER]: 9 } })
    await page.click('[aria-label="New run"]')
    const failed = await startFromUpload(page, world.pdf('failed-lanes.pdf'))
    await gate(step, 'the verifier stays invalid and the run stops at a gate', `document.querySelector(${JSON.stringify(RUN)})?.dataset.run === ${JSON.stringify(failed)} && document.querySelector(${JSON.stringify(RUN)})?.dataset.status === "waiting" && !!document.querySelector('${NODES}[data-kind="error"]')`, 180000)
    const failing = await heads(page)
    check('the invalid artifact is an error node in the Critic lane and the Critic head says Failed', (await page.count(`${NODES}[data-kind="error"][data-lane="critic"]`)) === 1 && failing.includes('critic:Failed'), failing)
    check('the legend now lists the invalid artifact and the waiting node', await page.eval<boolean>(`['error', 'wait'].every((k) => !!document.querySelector('[data-legend="' + k + '"]'))`))
    await aligned(page, 'failed', check)
    await inBothThemes(themes, 'failed-wide')
    if (haveWebKit) webkit(dir, helper, `${server.url}/?theme=light#/page/paper-pipeline/runs/${failed}`, 'webkit-failed-wide', 1440, '-', check)
    check('no view of the plugin failed', (await page.count('[data-testid="plugin-view-error"]')) === 0)
  })
}
