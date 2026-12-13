import { gate, mockUrl } from './scenario.ts'
import type { ScenarioContext } from './scenario.ts'

const SIZES = [
  { width: 1440, height: 900 },
  { width: 1000, height: 700 },
  { width: 820, height: 700 },
  { width: 640, height: 600 },
  { width: 480, height: 560 },
] as const

const SCROLL_STEP = 24

interface Meeting {
  readonly close: readonly number[]
  readonly covers: boolean
  readonly hits: readonly { readonly name: string; readonly at: number }[]
  readonly scrollHeight: number
  readonly sweptTo: number
}

const SWEEP = `(async () => {
  const dialog = document.querySelector('[data-testid="settings"]')
  const closeButton = dialog.querySelector('button[aria-label="Close"]')
  const page = dialog.querySelector('[data-testid="settings-page"]')
  const close = closeButton.getBoundingClientRect()
  const clip = page.getBoundingClientRect()
  const nameOf = (e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40) || e.tagName.toLowerCase()
  const result = { close: [close.left, close.top, close.right, close.bottom].map(Math.round), covers: false, hits: [], scrollHeight: page.scrollHeight, sweptTo: 0 }
  const stops = []
  for (let top = 0; top < page.scrollHeight - page.clientHeight; top += ${String(SCROLL_STEP)}) stops.push(top)
  stops.push(Math.max(0, page.scrollHeight - page.clientHeight))
  for (const top of stops) {
    page.scrollTop = top
    await new Promise((resolve) => requestAnimationFrame(resolve))
    result.sweptTo = page.scrollTop
    const middle = [(close.left + close.right) / 2, (close.top + close.bottom) / 2]
    if (!closeButton.contains(document.elementFromPoint(middle[0], middle[1]))) result.covers = true
    for (const e of dialog.querySelectorAll('button, a[href], input, select, textarea, [role="switch"], [role="radio"], [tabindex]')) {
      if (e === closeButton) continue
      const r = e.getBoundingClientRect()
      const inPage = page.contains(e)
      const left = inPage ? Math.max(r.left, clip.left) : r.left
      const right = inPage ? Math.min(r.right, clip.right) : r.right
      const top2 = inPage ? Math.max(r.top, clip.top) : r.top
      const bottom = inPage ? Math.min(r.bottom, clip.bottom) : r.bottom
      if (right <= left || bottom <= top2) continue
      if (Math.min(right, close.right) - Math.max(left, close.left) > 0 && Math.min(bottom, close.bottom) - Math.max(top2, close.top) > 0) result.hits.push({ name: nameOf(e), at: Math.round(page.scrollTop) })
    }
  }
  page.scrollTop = 0
  return result
})()`

const open = (context: ScenarioContext, mocked: boolean, theme: string, hash: string) =>
  context.page.goto(mocked ? mockUrl(context.base, `&theme=${theme}`, hash) : `${context.base}?theme=${theme}${hash}`)

async function resize(context: ScenarioContext, width: number, height: number): Promise<void> {
  await context.page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
}

export async function settingsClose(context: ScenarioContext, mocked: boolean): Promise<void> {
  const { page, shot, check } = context
  await open(context, mocked, 'light', '#/settings/general')
  await gate(context, 'Settings opens from its link', 'document.querySelector(\'[data-testid="settings"]\') !== null')
  const pages = mocked
    ? ['general', 'skills']
    : ['general', ...(await page.eval<string[]>(`fetch('/api/slots/settings.section').then((r) => r.json()).then(({ entries }) => entries.sort((a, b) => a.order - b.order).map((entry) => entry.payload.page.id))`))]
  const nav = 'nav[aria-label="Settings pages"] a'
  await gate(context, `the nav lists ${pages.join(', ')}`, `document.querySelectorAll('${nav}').length === ${String(pages.length)}`)
  const hashes = await page.eval<string[]>(`[...document.querySelectorAll('${nav}')].map((a) => a.getAttribute("href"))`)
  check('the nav links point at those pages in order', hashes.join() === pages.map((id) => `#/settings/${id}`).join(), hashes)

  for (const { width, height } of SIZES) {
    await resize(context, width, height)
    for (const hash of hashes) {
      await open(context, mocked, 'light', hash)
      await gate(context, `${hash} at ${String(width)} wide: the page body is there`, 'document.querySelector(\'[data-testid="settings-page"]\') !== null')
      await page.waitFor('document.querySelector(\'[data-testid="settings-page"]\').scrollHeight > 0')
      const met = await page.eval<Meeting>(SWEEP)
      const where = `${hash} at ${String(width)}x${String(height)} (scrolled 0 to ${String(met.sweptTo)} of ${String(met.scrollHeight)})`
      check(`${where}: the Close button box meets no other interactive element`, met.hits.length === 0, met.hits)
      check(`${where}: the Close button is the element under its own centre at every scroll stop`, !met.covers)
    }
  }

  await resize(context, 1440, 900)
  const skills = hashes.find((hash) => hash.endsWith('/skills'))
  if (skills === undefined) throw new Error('the nav has no Skills page')
  for (const theme of ['light', 'dark']) {
    for (const hash of hashes) {
      await open(context, mocked, theme, hash)
      await page.waitForSelector('[data-testid="settings-page"]')
      await shot(`${hash.split('/').pop() ?? hash}-top-${theme}`)
    }
    if (!mocked) continue
    await open(context, mocked, theme, skills)
    await page.waitForSelector('[data-testid="skill-sources"]')
    const syncAll = await page.eval<boolean>(`(() => {
      const target = document.querySelector('[data-testid="sync-all"]')
      if (target === null) return false
      target.scrollIntoView({ block: 'start' })
      return true
    })()`)
    check(`${theme}: the Skills page has a Sync all button to scroll to the top edge`, syncAll)
    await shot(`skills-sync-all-at-top-${theme}`)
    const meeting = await page.eval<boolean>(`(() => {
      const close = document.querySelector('button[aria-label="Close"]').getBoundingClientRect()
      const sync = document.querySelector('[data-testid="sync-all"]').getBoundingClientRect()
      return Math.min(sync.right, close.right) > Math.max(sync.left, close.left) && Math.min(sync.bottom, close.bottom) > Math.max(sync.top, close.top)
    })()`)
    check(`${theme}: Sync all scrolled to the top edge of the page is clear of Close`, !meeting)
  }
}
