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
}
