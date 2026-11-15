import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isolationEnv } from '../../../../scripts/verify/isolation.ts'
import { CODE_FENCES, FENCE_COUNT, FENCE_FORMULAS, fenceDirective } from './fence-fixture.ts'
import { directive, DISPLAY_COUNT, FORMULAS } from './math-fixture.ts'

const WIDTH = 1440
const HEIGHT = 900
const repo = resolve(import.meta.dirname, '../../../..')

const stateEnv = readFileSync(join(repo, '.scratch/verify-shell/current.env'), 'utf8')
const data = /VERIFY_DATA=(.+)/.exec(stateEnv)?.[1]
if (data === undefined) {
  console.error('no shell run is recorded; start one with .claude/skills/verify-mishu-shell/scripts/launch.sh first')
  process.exit(2)
}
const shell = JSON.parse(readFileSync(join(data, 'shell-state.json'), 'utf8')) as { proxyPort: number; launchUrl: string }
const origin = `http://127.0.0.1:${String(shell.proxyPort)}`

const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: repo, encoding: 'utf8' }).stdout.trim()
const root = process.env['MISHU_VERIFY_EVIDENCE_ROOT'] ?? join(common, '..', '.work', 'verify-evidence', 'latex')
const now = new Date()
const two = (value: number): string => String(value).padStart(2, '0')
const stamp = `${String(now.getFullYear())}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
const evidence = join(root, `${stamp}-webkit`)
const scratch = join(repo, '.scratch', 'verify-latex-webkit', stamp)
mkdirSync(evidence, { recursive: true })
mkdirSync(join(scratch, 'paper'), { recursive: true })
mkdirSync(join(scratch, 'home'), { recursive: true })

const results: { label: string; ok: boolean; detail?: unknown }[] = []
const check = (label: string, ok: boolean, detail?: unknown) => {
  results.push({ label, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  webkit-math: ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
}

const entered = await fetch(shell.launchUrl, { redirect: 'manual' })
const cookie = (entered.headers.getSetCookie()[0] ?? '').split(';')[0] ?? ''
check('the front door set the shell cookie', cookie.startsWith('mishu_shell='))
const api = (path: string, init: RequestInit = {}) => fetch(`${origin}${path}`, { ...init, headers: { cookie, 'content-type': 'application/json' } })

async function streamMessage(text: string): Promise<string> {
  const created = (await (await api('/api/sessions', { method: 'POST', body: JSON.stringify({ agent: 'fake', cwd: join(scratch, 'paper') }) })).json()) as { id: string }
  await api(`/api/sessions/${created.id}/prompt`, { method: 'POST', body: JSON.stringify({ text }) })
  const settled = Date.now() + 1500
  const deadline = Date.now() + 60_000
  for (;;) {
    const { sessions } = (await (await api('/api/sessions')).json()) as { sessions: { id: string; status: string }[] }
    const mine = sessions.find((session) => session.id === created.id)
    if (mine?.status === 'idle' && Date.now() > settled) break
    if (Date.now() > deadline) throw new Error('the fake agent did not finish the stream')
    await new Promise((done) => { setTimeout(done, 300) })
  }
  return created.id
}

const created = { id: await streamMessage(directive('thought,plan,message', 50, 1)) }
const fenced = { id: await streamMessage(fenceDirective('thought,message', 50, 1)) }

const WAIT = `document.querySelectorAll('[data-testid="assistant-text"] .katex').length >= ${String(FORMULAS.length)}`
const FACTS = `JSON.stringify((() => {
  const all = document.querySelectorAll('[data-testid="assistant-text"]')
  const text = all[all.length - 1]
  const faces = [...document.fonts]
  return {
    katex: text.querySelectorAll('.katex').length,
    display: text.querySelectorAll('.katex-display').length,
    errors: [...text.querySelectorAll('.math-error')].map((e) => e.textContent),
    red: text.querySelectorAll('.katex-error').length,
    formulas: [...text.querySelectorAll('annotation')].map((a) => a.textContent),
    loadedFaces: faces.filter((f) => f.status === 'loaded' && f.family.includes('KaTeX')).map((f) => f.family + ' ' + f.style + ' ' + f.weight),
    failedFaces: faces.filter((f) => f.status === 'error').map((f) => f.family),
    woff2: performance.getEntriesByType('resource').filter((e) => e.name.includes('.woff2')).map((e) => ({ url: e.name, status: e.responseStatus, bytes: e.decodedBodySize })),
    glyphFont: getComputedStyle(text.querySelector('.katex .mord')).fontFamily,
    widest: Math.max(...[...text.querySelectorAll('.katex-display')].map((e) => e.getBoundingClientRect().width)),
    column: text.getBoundingClientRect().width,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    dpr: window.devicePixelRatio,
    agent: navigator.userAgent,
  }
})())`

const helper = join(scratch, 'webkit-math')
const compiled = spawnSync('swiftc', ['-O', join(import.meta.dirname, 'webkit-math.swift'), '-o', helper], { encoding: 'utf8' })
if (compiled.status !== 0) {
  console.error(compiled.stderr)
  process.exit(2)
}
const run = spawnSync(helper, [shell.launchUrl, origin, created.id, evidence, String(WIDTH), String(HEIGHT), WAIT, FACTS], { encoding: 'utf8', env: { ...process.env, ...isolationEnv(scratch) }, timeout: 120_000 })
if (run.status !== 0) {
  check('WebKit drove the page', false, run.stderr)
  writeFileSync(join(evidence, 'result.json'), JSON.stringify(results, null, 2))
  process.exit(1)
}

interface Facts {
  katex: number
  display: number
  errors: string[]
  red: number
  formulas: string[]
  loadedFaces: string[]
  failedFaces: string[]
  woff2: { url: string; status?: number; bytes: number }[]
  glyphFont: string
  widest: number
  column: number
  scrollWidth: number
  clientWidth: number
  dpr: number
  agent: string
}
const themes = JSON.parse(run.stdout) as { theme: string; pixelsWide: number; width: number; facts: Facts }[]
writeFileSync(join(evidence, 'facts.json'), JSON.stringify(themes, null, 2))

for (const { theme, pixelsWide, width, facts } of themes) {
  const where = `WebKit ${theme}`
  check(`${where}: the screenshots are at 1x (${String(pixelsWide)} px for ${String(width)} points)`, pixelsWide === width, { pixelsWide, width })
  check(`${where}: the engine is WebKit`, facts.agent.includes('AppleWebKit') && !facts.agent.includes('Chrome'), facts.agent)
  check(`${where}: every formula is drawn, in order`, facts.katex === FORMULAS.length && JSON.stringify(facts.formulas) === JSON.stringify(FORMULAS), facts.formulas)
  check(`${where}: six display formulas, one error mark, no red block`, facts.display === DISPLAY_COUNT && facts.errors.length === 1 && facts.red === 0, { display: facts.display, errors: facts.errors, red: facts.red })
  check(`${where}: KaTeX font faces are loaded and none failed`, facts.loadedFaces.length >= 3 && facts.failedFaces.length === 0, { loaded: facts.loadedFaces, failed: facts.failedFaces })
  check(`${where}: the glyphs use a KaTeX font`, facts.glyphFont.includes('KaTeX'), facts.glyphFont)
  check(`${where}: the woff2 files were requested from the shell's proxy (this WebKit reports no status, so "loaded" faces above are the proof of a 200)`, facts.woff2.length >= 3 && facts.woff2.every((font) => font.url.startsWith(`${origin}/`) && (font.status === undefined || font.status === 200)), facts.woff2)
  check(`${where}: no formula is wider than the text column and the page does not scroll sideways`, facts.widest <= facts.column + 1 && facts.scrollWidth <= facts.clientWidth, { widest: facts.widest, column: facts.column, scrollWidth: facts.scrollWidth, clientWidth: facts.clientWidth })
}

const FENCE_WAIT = `document.querySelectorAll('[data-testid="assistant-text"] .math-fence .katex').length >= ${String(FENCE_FORMULAS.length)}`
const FENCE_FACTS = `JSON.stringify((() => {
  const all = document.querySelectorAll('[data-testid="assistant-text"]')
  const text = all[all.length - 1]
  const fence = text.querySelector('.math-fence')
  const ring = getComputedStyle(fence).boxShadow
  return {
    fences: text.querySelectorAll('.math-fence').length,
    formulas: [...text.querySelectorAll('.math-fence annotation')].map((a) => a.textContent),
    code: [...text.querySelectorAll('pre code')].map((c) => c.className),
    sourceHidden: getComputedStyle(fence.querySelector('.math-fence-source')).display === 'none',
    ring,
    hairline: (() => { const probe = document.createElement('div'); probe.style.cssText = 'border: var(--hairline) solid'; document.body.append(probe); const width = getComputedStyle(probe).borderTopWidth; probe.remove(); return width })(),
    buttonFont: getComputedStyle(fence.querySelector('.math-fence-button')).fontFamily,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    agent: navigator.userAgent,
  }
})())`
const fenceEvidence = join(evidence, 'fence')
mkdirSync(fenceEvidence, { recursive: true })
const fenceRun = spawnSync(helper, [shell.launchUrl, origin, fenced.id, fenceEvidence, String(WIDTH), String(HEIGHT), FENCE_WAIT, FENCE_FACTS], { encoding: 'utf8', env: { ...process.env, ...isolationEnv(scratch) }, timeout: 120_000 })
if (fenceRun.status !== 0) {
  check('WebKit drove the fence page', false, fenceRun.stderr)
} else {
  interface FenceFacts { fences: number; formulas: string[]; code: string[]; sourceHidden: boolean; ring: string; hairline: string; buttonFont: string; scrollWidth: number; clientWidth: number; agent: string }
  const fenceThemes = JSON.parse(fenceRun.stdout) as { theme: string; pixelsWide: number; width: number; facts: FenceFacts }[]
  writeFileSync(join(fenceEvidence, 'facts.json'), JSON.stringify(fenceThemes, null, 2))
  for (const { theme, pixelsWide, width, facts } of fenceThemes) {
    const where = `WebKit ${theme} fences`
    check(`${where}: the screenshots are at 1x and the engine is WebKit`, pixelsWide === width && facts.agent.includes('AppleWebKit') && !facts.agent.includes('Chrome'), { pixelsWide, width, agent: facts.agent })
    check(`${where}: three fences are drawn, in order, and the document, the unreadable formula and the python block stay code`, facts.fences === FENCE_COUNT && JSON.stringify(facts.formulas) === JSON.stringify(FENCE_FORMULAS) && JSON.stringify(facts.code) === JSON.stringify(CODE_FENCES.map((code) => code.language)), facts)
    check(`${where}: the source is hidden at first, the ring is as wide as --hairline resolves to here and the page does not scroll sideways`, facts.sourceHidden && facts.ring.endsWith(`0px 0px 0px ${facts.hairline} inset`) && facts.scrollWidth <= facts.clientWidth, facts)
  }
}

const first = themes[0]?.facts.woff2[0]?.url
if (first !== undefined) {
  const withCookie = await fetch(first, { headers: { cookie } })
  const without = await fetch(first)
  check('a font file is served to the shell cookie as woff2', withCookie.status === 200 && (withCookie.headers.get('content-type') ?? '').includes('font/woff2'), { status: withCookie.status, type: withCookie.headers.get('content-type') })
  check('the same font file is refused without the cookie, so the page proves it sent the cookie with its font requests', without.status === 403, without.status)
}

writeFileSync(join(evidence, 'result.json'), JSON.stringify(results, null, 2))
console.log(`evidence: ${evidence}`)
process.exit(results.every((result) => result.ok) ? 0 : 1)
