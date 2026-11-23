import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchChrome } from '../../../verify-mishu-web/scripts/cdp.ts'

const [url, outDir] = process.argv.slice(2)
const password = process.env['HEADLESS_PASSWORD']
const container = process.env['HEADLESS_CONTAINER']
const holdFile = process.env['HEADLESS_HOLD_FILE']
const critic = process.env['HEADLESS_HOLD_KEY']
if (url === undefined || outDir === undefined || password === undefined || container === undefined || holdFile === undefined || critic === undefined) {
  console.error('usage: HEADLESS_PASSWORD=... HEADLESS_CONTAINER=... HEADLESS_HOLD_FILE=... HEADLESS_HOLD_KEY=... headless-paper-browser.ts <url> <out dir>')
  process.exit(2)
}

mkdirSync(outDir, { recursive: true })
const pidFile = join(outDir, 'chrome.pid')
const target = join(outDir, 'remote-target.pdf')
writeFileSync(target, '%PDF-1.4 target paper uploaded from the remote browser\n')
const browser = await launchChrome({ pidFile })
const { page } = browser
let failures = 0
const check = (label: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
}

const ENTRY = '[data-testid="rail-paper-pipeline-runs"]'
const RUN = '[data-testid="paper-run"]'
const STATUS = '[data-testid="paper-status"]'
const row = (id: string) => `[data-testid="paper-row"][data-row-id="${id}"]`
const rowState = (id: string) => `document.querySelector(${JSON.stringify(row(id))})?.dataset.state`

const docker = (...args: string[]) => {
  const ran = spawnSync('docker', args, { encoding: 'utf8' })
  if (ran.status !== 0) throw new Error(`docker ${args.join(' ')}: ${ran.stderr}`)
}

const signIn = async (to: string): Promise<void> => {
  await page.goto(`${url}/login?to=${encodeURIComponent(to)}`)
  await page.type('#password', password)
  await page.pressEnter()
  await page.waitFor('document.querySelector("[data-testid=rail-sign-out]") !== null', 20000)
}

interface Session {
  key: string
  state: string
}
const sessionsOf = (id: string) =>
  page.eval<Session[]>(`fetch('/api/paper/runs/${id}').then((r) => r.json()).then((j) => j.run.passes.flatMap((p) => p.stages.flatMap((s) => s.rounds.flatMap((r) => r.sessions))).map((s) => ({ key: s.key, state: s.state })))`)

try {
  await page.emulateColorScheme('light')
  await page.goto(`${url}/login?to=%2F`)
  await page.type('#password', password)
  await page.pressEnter()
  await page.waitForSelector(ENTRY, 20000)
  check('the password signs the remote browser in and the rail lists Paper runs', true)

  await page.click(ENTRY)
  await page.waitForSelector('[data-testid="paper-new-run"]', 10000)
  check('the new-run form offers a PDF upload and no local path field', (await page.count('[data-testid="paper-file"]')) === 1)
  await page.screenshot(join(outDir, 'paper-new-run-light.png'))
  await page.setInputFiles('[data-testid="paper-file"]', [target])
  await page.waitFor('!document.querySelector("[data-testid=paper-new-run] button[type=submit]").disabled', 10000)
  await page.click('[data-testid="paper-new-run"] button[type="submit"]')
  await page.waitForSelector(RUN, 30000)
  const id = await page.eval<string>(`document.querySelector(${JSON.stringify(RUN)}).dataset.run`)
  check('uploading the paper and pressing Start opens the run page', id.length > 0, id)

  await page.waitFor(`${rowState('p0/limitations')} === "done"`, 120000)
  check('the run left 3.1 behind with the fake agent', true)
  await page.waitFor(`${rowState(critic)} === "now"`, 300000)
  check('the run advanced to the held Ablation critic, 3.4', (await page.eval<string>(`[${rowState('p0/g3.1')}, ${rowState('p0/g3.4')}].join(',')`)) === 'done,now')
  await page.screenshot(join(outDir, 'paper-running-light.png'))
  await page.emulateColorScheme('dark')
  await page.screenshot(join(outDir, 'paper-running-dark.png'))
  await page.emulateColorScheme('light')
  const before = await sessionsOf(id)
  check('the held critic is working and nothing else is', before.filter((s) => s.state === 'working').map((s) => s.key).join(',') === critic, before.filter((s) => s.state === 'working'))

  console.log(`restart: SIGKILL of ${container}, then start`)
  docker('kill', '--signal', 'KILL', container)
  docker('start', container)
  const deadline = Date.now() + 60000
  let up = false
  while (!up && Date.now() < deadline) {
    up = await fetch(`${url}/healthz`).then((r) => r.status === 200, () => false)
    if (!up) await new Promise((resolve) => setTimeout(resolve, 300))
  }
  check('the server answers again after the kill', up)
  const gone = await page.eval<number>(`fetch('/api/paper/runs/${id}').then((r) => r.status)`)
  check('the old browser session ended with the server: the paper route is 401', gone === 401, gone)
  await page.reload()
  await page.waitFor('location.pathname === "/login"', 10000)
  await page.screenshot(join(outDir, 'paper-restart-login.png'))
  await signIn('/')
  await page.eval(`location.hash = '#/page/paper-pipeline/runs/${id}'`)
  await page.waitForSelector(RUN, 30000)
  check('after signing in again the run page is the same run', (await page.eval<string>(`document.querySelector(${JSON.stringify(RUN)}).dataset.run`)) === id)

  await page.waitFor(`${rowState(critic)} === "now"`, 120000)
  const after = await sessionsOf(id)
  const critics = after.filter((s) => s.key === critic).map((s) => s.state).join(',')
  check('the restart cut the critic once and one fresh critic took the step', critics === 'cut,working', critics)
  check('the groups before the critic are still done', (await page.eval<string>(`[${rowState('p0/g3.1')}, ${rowState('p0/g3.2')}, ${rowState('p0/g3.3')}].join(',')`)) === 'done,done,done')
  await page.screenshot(join(outDir, 'paper-resumed-light.png'))

  docker('exec', '--user', 'tester', container, 'touch', holdFile)
  await page.waitFor(`document.querySelector(${JSON.stringify(RUN)})?.dataset.status === "finished"`, 600000)
  check('releasing the held session lets the run go on to the end', true)
  const text = (await page.text(STATUS)) ?? ''
  check('the status sentence says the paper was accepted', text.startsWith('Accepted.'), text)
  const paper = await page.eval<{ status: number; type: string | null; head: string }>(`(async () => { const a = document.querySelector('[data-testid="paper-outputs"] a'); const r = await fetch(a.getAttribute('href')); return { status: r.status, type: r.headers.get('content-type'), head: (await r.text()).slice(0, 5) } })()`)
  check('the Paper output is a PDF the remote browser downloads', paper.status === 200 && paper.type === 'application/pdf' && paper.head === '%PDF-', paper)
  const keys = await sessionsOf(id)
  const counts = new Map<string, number>()
  for (const s of keys) counts.set(s.key, (counts.get(s.key) ?? 0) + 1)
  const twice = [...counts].filter(([, n]) => n > 1).map(([key]) => key)
  check('no step ran twice except the cut critic', twice.join(',') === critic, twice)
  writeFileSync(join(outDir, 'run-sessions.json'), JSON.stringify(keys, null, 1))
  await page.screenshot(join(outDir, 'paper-finished-light.png'))
  await page.emulateColorScheme('dark')
  await page.screenshot(join(outDir, 'paper-finished-dark.png'))
  await page.emulateColorScheme('light')

  await page.click('[data-testid="rail-sign-out"]')
  await page.waitFor('location.pathname === "/login"', 10000)
  check('Sign out returns to the login page', true)
} catch (error) {
  check(`the paper drive ran to the end: ${error instanceof Error ? error.message : String(error)}`, false)
  await page.screenshot(join(outDir, 'failure.png'))
} finally {
  browser.stop()
  rmSync(pidFile, { force: true })
}
process.exit(failures === 0 ? 0 : 1)
