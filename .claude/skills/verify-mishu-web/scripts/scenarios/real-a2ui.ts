import { awaitIdle, directive, eventLogOf, inBothThemes, sendInComposer, sessionIdOf, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'
const SURFACE = '[data-testid="a2ui-surface"]'
const BLOCKS = 'document.querySelectorAll("[data-testid=a2ui-block]").length'

const form = {
  messages: [
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'lunch',
        catalogId: CATALOG,
        components: [
          { id: 'root', component: 'Card', child: 'col' },
          { id: 'col', component: 'Column', children: ['title', 'who', 'pick', 'status', 'send'] },
          { id: 'title', component: 'Text', text: '**Lunch order**' },
          { id: 'who', component: 'TextField', label: 'Your name', value: { '@path': '/who' } },
          {
            id: 'pick',
            component: 'ChoicePicker',
            label: 'Which one do you prefer?',
            variant: 'mutuallyExclusive',
            options: [{ label: 'Noodles', value: 'noodles' }, { label: 'Salad', value: 'salad' }, { label: 'Soup', value: 'soup' }],
            value: { '@path': '/choice' },
          },
          { id: 'status', component: 'Text', text: { '@path': '/status' }, variant: 'caption' },
          { id: 'sendLabel', component: 'Text', text: 'Send' },
          { id: 'send', component: 'Button', variant: 'primary', child: 'sendLabel', action: { event: { name: 'lunch', context: { who: { '@path': '/who' }, choice: { '@path': '/choice' } } } } },
        ],
        dataModel: { who: '', choice: [], status: '' },
      },
    },
  ],
}

const DIAGRAM = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 420" width="1200" height="420"><rect width="1200" height="420" fill="#f4f1ea"/><g font-family="sans-serif" font-size="26" fill="#1c1c1c"><rect x="40" y="150" width="240" height="120" rx="14" fill="#cfe3d4" stroke="#2f5d3a" stroke-width="3"/><text x="160" y="217" text-anchor="middle">Client</text><rect x="480" y="150" width="240" height="120" rx="14" fill="#f3d9b8" stroke="#8a5a1c" stroke-width="3"/><text x="600" y="217" text-anchor="middle">Load balancer</text><rect x="920" y="150" width="240" height="120" rx="14" fill="#d3d9f0" stroke="#34457f" stroke-width="3"/><text x="1040" y="217" text-anchor="middle">Service</text><path d="M280 210H480M720 210H920" stroke="#1c1c1c" stroke-width="4" fill="none"/></g></svg>`

const OVERVIEW = '# System design guide\n\nRead the overview, study the diagram, then answer the questions.\n\n| Layer | Role | Typical choice |\n| --- | --- | --- |\n| Edge | terminates TLS and spreads load across many service instances at once | a managed load balancer |\n| Service | stateless request handling with a long enough name to force the table to scroll in a narrow panel | a container group |\n'

const guide = {
  messages: [
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'guide',
        catalogId: CATALOG,
        components: [
          { id: 'root', component: 'Tabs', tabs: [{ title: 'Overview', child: 'overview' }, { title: 'Diagram', child: 'diagram' }, { title: 'Questions', child: 'questions' }] },
          { id: 'overview', component: 'Text', text: OVERVIEW },
          { id: 'diagram', component: 'Column', children: ['diagramNote', 'picture'] },
          { id: 'diagramNote', component: 'Text', text: 'Request path, left to right.', variant: 'caption' },
          { id: 'picture', component: 'Image', url: `data:image/svg+xml;base64,${Buffer.from(DIAGRAM).toString('base64')}`, fit: 'contain', variant: 'header' },
          { id: 'questions', component: 'Column', children: ['who', 'status', 'send'] },
          { id: 'who', component: 'TextField', label: 'Your answer', value: { '@path': '/answer' } },
          { id: 'status', component: 'Text', text: { '@path': '/status' }, variant: 'caption' },
          { id: 'sendLabel', component: 'Text', text: 'Submit answer' },
          { id: 'send', component: 'Button', variant: 'primary', child: 'sendLabel', action: { event: { name: 'answer', context: { answer: { '@path': '/answer' } } } } },
        ],
        dataModel: { answer: '', status: '' },
      },
    },
  ],
  placement: 'panel',
}

const quick = {
  messages: [
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'quick',
        catalogId: CATALOG,
        components: [
          { id: 'root', component: 'Card', child: 'col' },
          { id: 'col', component: 'Column', children: ['title', 'note'] },
          { id: 'title', component: 'Text', text: '**Short question**' },
          { id: 'note', component: 'TextField', label: 'Anything to add?', value: { '@path': '/note' } },
        ],
        dataModel: { note: '' },
      },
    },
  ],
}

const CARD = '[data-testid="artifact-card"]'
const PANEL_SURFACE = '[data-testid="artifact-surface"]'
const PANEL_TAB = '[data-testid="panel-tab-artifact"]'
const INLINE_BLOCKS = 'document.querySelectorAll("[data-testid=a2ui-block]").length'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-a2ui needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: directive('show_ui', form), folder: info.workspace, agent: 'fake' })
  await page.waitForSelector(`${SURFACE} input[type="text"]`, 20000)
  await awaitIdle(page, 20000)
  const id = await sessionIdOf(page)
  check('the agent shows one surface in the transcript', (await page.eval<number>(BLOCKS)) === 1)
  check('the form has its name field, three options and a button', (await page.count(`${SURFACE} input[type="text"]`)) === 1 && (await page.count(`${SURFACE} input[type="radio"]`)) === 3 && (await page.count(`${SURFACE} button`)) === 1)
  check('Text renders its Markdown like the rest of the transcript', (await page.count(`${SURFACE} strong`)) === 1)
  check('the surface sits after the tool row of the call', await page.eval<boolean>(`(() => {
    const col = document.querySelector('[data-testid="transcript"]')
    const surface = col.querySelector('[data-testid="a2ui-block"]')
    const tool = col.querySelector('[data-testid="tool-row"]')
    return tool === null || Boolean(tool.compareDocumentPosition(surface) & Node.DOCUMENT_POSITION_FOLLOWING)
  })()`))
  await inBothThemes({ page, shot }, 'form')

  await page.type(`${SURFACE} input[type="text"]`, 'Ling')
  await page.eval(`document.querySelectorAll('${SURFACE} label.a2ui-option-label')[1].click()`)
  await page.waitFor(`document.querySelectorAll('${SURFACE} input[type="radio"]')[1].checked`)
  check('typing and picking keep the surface in place', (await page.eval<number>(BLOCKS)) === 1)
  await page.click(`${SURFACE} button`)
  await page.waitForSelector('[data-testid="a2ui-action-line"]', 15000)
  const line = (await page.text('[data-testid="a2ui-action-line"]')) ?? ''
  check('the action line is headed by the label of the button the user pressed', line.startsWith('Send'), line)
  check('the line names each field by its label with the option text the user saw', line.includes('Your name: Ling') && line.includes('Which one do you prefer? Salad'), line)
  check('the line holds no surface id, action name, option value or raw JSON', !line.includes('lunch') && !line.includes('salad') && !line.includes('You chose') && !line.includes('{'), line)
  check('the action did not become a message bubble', (await page.count('[data-testid="user-bubble"]')) === 1)
  await page.waitFor(`document.querySelector('${SURFACE}').textContent.includes('Received lunch')`, 20000)
  check('the agent updated the same surface in place, still one block', (await page.eval<number>(BLOCKS)) === 1)
  check('the update reached the status text', ((await page.text(SURFACE)) ?? '').includes('"who":"Ling"'))
  check('the typed name survived the update', await page.eval<boolean>(`document.querySelector('${SURFACE} input[type="text"]').value === 'Ling'`))
  await awaitIdle(page, 20000)
  const events = await eventLogOf(page, id)
  const acted = events.filter((event) => event.kind === 'user').at(-1)
  check('the server stored the action as a user message with its origin', acted !== undefined && (acted as { origin?: string }).origin === 'a2ui', acted)
  const stored = acted as { text?: string; actionSummary?: { label?: string; fields?: { label?: string; value: string }[] } } | undefined
  check('the stored message carries the summary and its text still holds the ids and values for the agent', stored?.actionSummary?.label === 'Send' && stored.actionSummary.fields?.length === 2 && (stored.text ?? '').includes('"surfaceId": "lunch"') && (stored.text ?? '').includes('"salad"'), stored)
  await inBothThemes({ page, shot }, 'acted')

  await page.reload()
  await page.waitForSelector(`${SURFACE} input[type="text"]`, 20000)
  check('a reload replays one surface with the agent update', (await page.eval<number>(BLOCKS)) === 1 && ((await page.text(SURFACE)) ?? '').includes('Received lunch'))
  check('a reload replays the action line in the same words', (await page.count('[data-testid="a2ui-action-line"]')) === 1 && ((await page.text('[data-testid="a2ui-action-line"]')) ?? '') === line)

  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false })
  await sleep(300)
  if ((await page.count('button[aria-label="Hide sidebar"]')) > 0) await page.click('button[aria-label="Hide sidebar"]')
  if ((await page.count('button[aria-label="Close side panel"]')) > 0) await page.click('button[aria-label="Close side panel"]')
  await sleep(400)
  const fit = await page.eval<{ scroll: number; client: number; right: number; width: number }>(`(() => {
    const transcript = document.querySelector('[data-testid="transcript"]')
    return { scroll: transcript.scrollWidth, client: transcript.clientWidth, right: document.querySelector('[data-testid="a2ui-block"]').getBoundingClientRect().right, width: window.innerWidth }
  })()`)
  check('the surface fits a 360 px window with no horizontal overflow', fit.scroll <= fit.client && fit.right <= fit.width, fit)
  await inBothThemes({ page, shot }, 'narrow')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(200)
  if ((await page.count('button[aria-label="Show sidebar"]')) > 0) await page.click('button[aria-label="Show sidebar"]')

  await sendInComposer(page, directive('show_ui', { messages: [{ version: '1.0', deleteSurface: { surfaceId: 'lunch' } }] }))
  await page.waitFor(`${BLOCKS} === 0`, 20000)
  check('deleteSurface removes the surface from the transcript', true)
  await awaitIdle(page, 20000)
  await page.reload()
  await page.waitForSelector('[data-testid="transcript"]')
  check('the deleted surface stays gone after a reload', (await page.eval<number>(BLOCKS)) === 0)
  await shot('deleted')
  await sendInComposer(page, directive('show_ui', guide))
  await page.waitForSelector(CARD, 20000)
  await page.waitForSelector(`${PANEL_SURFACE} [role="tab"], ${PANEL_SURFACE} button`, 20000)
  await awaitIdle(page, 20000)
  check('a panel surface shows one compact card in the transcript', (await page.count(CARD)) === 1 && (await page.eval<number>(INLINE_BLOCKS)) === 0)
  check('the card names the document by its heading', ((await page.text('[data-testid="artifact-card-title"]')) ?? '') === 'System design guide', await page.text(CARD))
  check('the side panel opened on the artifact tab with the live surface', (await page.eval<string | null>(`document.querySelector('${PANEL_TAB}')?.getAttribute('aria-selected') ?? null`)) === 'true' && (await page.count(PANEL_SURFACE)) === 1)
  check('the document is not rendered a second time in the transcript', (await page.count('[data-testid="transcript"] [data-testid="a2ui-surface"]')) === 0)
  await inBothThemes({ page, shot }, 'panel-overview')

  await page.eval(`[...document.querySelectorAll('${PANEL_SURFACE} button')].find((button) => button.textContent.trim() === 'Diagram').click()`)
  await page.waitFor(`document.querySelector('${PANEL_SURFACE} img') !== null`, 10000)
  await sleep(400)
  const picture = await page.eval<{ imageRight: number; paneRight: number; imageWidth: number }>(`(() => {
    const image = document.querySelector('${PANEL_SURFACE} img').getBoundingClientRect()
    const pane = document.querySelector('[data-testid="artifact-page"]').getBoundingClientRect()
    return { imageRight: image.right, paneRight: pane.right, imageWidth: image.width }
  })()`)
  check('the SVG diagram scales down to the panel width', picture.imageRight <= picture.paneRight + 1 && picture.imageWidth > 100, picture)
  await inBothThemes({ page, shot }, 'panel-diagram')

  await page.eval(`[...document.querySelectorAll('${PANEL_SURFACE} button')].find((button) => button.textContent.trim() === 'Questions').click()`)
  await page.waitForSelector(`${PANEL_SURFACE} input[type="text"]`, 10000)
  const bubbles = await page.count('[data-testid="a2ui-action-line"]')
  await page.type(`${PANEL_SURFACE} input[type="text"]`, 'Cache it')
  await page.eval(`[...document.querySelectorAll('${PANEL_SURFACE} button')].find((button) => button.textContent.trim() === 'Submit answer').click()`)
  await page.waitFor(`document.querySelectorAll('[data-testid="a2ui-action-line"]').length === ${String(bubbles + 1)}`, 15000)
  const answered = (await page.text('[data-testid="a2ui-action-line"]:last-of-type')) ?? ''
  check('submitting in the panel arrives as the next user message, as a compact line', (await page.eval<string>(`[...document.querySelectorAll('[data-testid="a2ui-action-line"]')].at(-1).textContent`)).includes('Your answer: Cache it'), answered)
  await page.waitFor(`document.querySelector('${PANEL_SURFACE}').textContent.includes('Received answer')`, 20000)
  check('the agent update reached the panel surface in place', (await page.count(PANEL_SURFACE)) === 1 && (await page.count(CARD)) === 1)
  await awaitIdle(page, 20000)

  await sendInComposer(page, directive('show_ui', quick))
  await page.waitForSelector('[data-testid="a2ui-open-in-panel"]', 20000)
  await awaitIdle(page, 20000)
  check('an inline surface offers Open in side panel', (await page.eval<number>(INLINE_BLOCKS)) === 1 && ((await page.text('[data-testid="a2ui-open-in-panel"]')) ?? '').includes('Open in side panel'))
  await inBothThemes({ page, shot }, 'inline-open-button')
  await page.click('[data-testid="a2ui-open-in-panel"]')
  await page.waitFor(`document.querySelectorAll('${CARD}').length === 2`, 10000)
  await page.waitFor(`document.querySelectorAll('[data-testid="artifact-page"]:not([hidden]) [data-testid="artifact-surface"]').length === 1`, 10000)
  check('moving it swaps the inline copy for a card, still one copy of the surface', (await page.eval<number>(INLINE_BLOCKS)) === 0 && (await page.count('[data-testid="artifact-page"]:not([hidden]) [data-testid="artifact-surface"]')) === 1)
  check('with two documents the panel offers a switch between them', (await page.count('[data-testid^="artifact-switch-"]')) === 2)
  await page.click('[data-testid="artifact-switch-guide"]')
  await page.waitFor(`document.querySelector('[data-testid="artifact-page"][data-surface-id="guide"]').hidden === false`, 5000)

  await page.reload()
  await page.waitForSelector(CARD, 20000)
  check('a reload keeps the panel placement: the document is still a card, not an inline surface', (await page.count(CARD)) === 1 && (await page.count('[data-testid="artifact-card"][data-surface-id="guide"]')) === 1)
  check('the surface the user moved by hand is inline again after a reload, one copy', (await page.eval<number>(INLINE_BLOCKS)) === 1)
  await page.waitForSelector(PANEL_TAB, 10000)
  await page.click('[data-testid="artifact-card"][data-surface-id="guide"] [data-testid="artifact-open"]')
  await page.waitForSelector(`${PANEL_SURFACE} input[type="text"], ${PANEL_SURFACE} button`, 20000)
  check('Open on the card shows the replayed document with the agent update', ((await page.eval<string>(`document.querySelector('[data-testid="artifact-page"][data-surface-id="guide"]').textContent`)).length > 0) && (await page.count('[data-testid="artifact-page"][data-surface-id="guide"] [data-testid="artifact-surface"]')) === 1)
  await shot('after-reload')

  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await sleep(400)
  if ((await page.count('button[aria-label="Hide sidebar"]')) > 0) await page.click('button[aria-label="Hide sidebar"]')
  if ((await page.count('button[aria-label="Close side panel"]')) > 0) await page.click('button[aria-label="Close side panel"]')
  await sleep(400)
  const narrow = await page.eval<{ scroll: number; client: number }>(`(() => { const t = document.querySelector('[data-testid="transcript"]'); return { scroll: t.scrollWidth, client: t.clientWidth } })()`)
  check('the artifact card fits a 390 px window with no horizontal overflow', narrow.scroll <= narrow.client, narrow)
  await page.eval(`document.querySelector('${CARD}').scrollIntoView({ block: 'center' })`)
  await inBothThemes({ page, shot }, 'narrow-card')
  await page.click('[data-testid="artifact-card"][data-surface-id="guide"] [data-testid="artifact-open"]')
  await page.waitForSelector(`${PANEL_SURFACE} button`, 10000)
  await sleep(500)
  await inBothThemes({ page, shot }, 'narrow-panel')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(300)
  if ((await page.count('button[aria-label="Show sidebar"]')) > 0) await page.click('button[aria-label="Show sidebar"]')

  await sendInComposer(page, directive('show_ui', { messages: [{ version: '1.0', deleteSurface: { surfaceId: 'guide' } }] }))
  await page.waitFor(`document.querySelector('[data-testid="artifact-card"][data-surface-id="guide"]') === null`, 20000)
  await awaitIdle(page, 20000)
  check('deleteSurface removes the card and the document from the panel', (await page.count('[data-testid="artifact-page"][data-surface-id="guide"]')) === 0)
  await page.reload()
  await page.waitForSelector('[data-testid="transcript"]')
  await sleep(800)
  check('the deleted document stays gone after a reload', (await page.count('[data-testid="artifact-card"][data-surface-id="guide"]')) === 0 && (await page.count('[data-testid="artifact-page"][data-surface-id="guide"]')) === 0)
}
