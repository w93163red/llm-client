import { gate, mockUrl } from '../scenario.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'

const CARD = (name: string) => `[data-testid="source-card"][data-source="${name}"]`
const BUTTON = (label: string) => `button[aria-label="${label}"]`
const SECTION = '[data-testid="skill-sources"]'

const scrollTo = (page: ScenarioContext['page'], selector: string, block: 'start' | 'center' = 'start') =>
  page.eval(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: ${JSON.stringify(block)} })`)

async function walk({ page, base, shot, check }: ScenarioContext, theme: 'light' | 'dark'): Promise<void> {
  const gated = { page, check }
  await page.goto(mockUrl(base, `&theme=${theme}`, '#/settings/skills'))
  await gate(gated, `${theme}: the Skills page lists the skill sources`, `document.querySelectorAll('[data-testid="source-card"]').length === 4`)
  await scrollTo(page, SECTION)
  await shot(`sources-${theme}`)

  const chips = await page.eval<Record<string, string>>(`Object.fromEntries([...document.querySelectorAll('[data-testid="source-card"]')].map((c) => [c.dataset.source, c.querySelector('[data-testid="source-status"]').textContent]))`)
  check(`${theme}: the status chips read behind 2, dirty, diverged and current`, JSON.stringify(chips) === JSON.stringify({ 'paper-auto-research': 'behind 2', 'team-skills': 'dirty', 'shared-prompts': 'diverged, 1 ahead and 2 behind', 'notes-skills': 'current' }), chips)
  const missing = await page.eval<string[]>(`[...document.querySelectorAll('${CARD('paper-auto-research')} [data-testid="source-requirement"]')].map((r) => r.dataset.tool + ':' + r.dataset.found)`)
  check(`${theme}: uv is found and latexmk is missing`, missing.join(',') === 'uv:true,latexmk:false', missing)
  check(`${theme}: a skill that clashes with one of yours shows why`, ((await page.text(`${CARD('team-skills')} [data-testid="source-skill"][data-state="conflict"]`)) ?? '').includes('dotfiles is already a skill in your library'))
  check(`${theme}: a failed fetch shows its error`, ((await page.text(`${CARD('notes-skills')} [data-testid="source-error"]`)) ?? '').includes('Permission denied (publickey)'))
  const resets = await page.eval<string[]>(`[...document.querySelectorAll('button')].filter((b) => b.textContent === 'Reset to remote').map((b) => b.closest('[data-testid="source-card"]').dataset.source)`)
  check(`${theme}: Reset to remote is offered only for dirty and diverged sources`, resets.join(',') === 'team-skills,shared-prompts', resets)

  await page.type('input[aria-label="Source git URL"]', 'https://git.example.com/me/field-notes.git')
  await page.type('input[aria-label="Source branch (optional)"]', 'release')
  await scrollTo(page, '[data-testid="source-form"]', 'center')
  await shot(`add-form-${theme}`)
  await page.click(`${SECTION} form button[type="submit"]`)
  await gate(gated, `${theme}: adding a source shows its card with the typed branch`, `document.querySelector('${CARD('field-notes')} [data-testid="source-branch"]')?.textContent === 'release'`)
  check(`${theme}: the form is empty again`, (await page.eval<string>('document.querySelector(\'input[aria-label="Source git URL"]\').value')) === '')
  check(`${theme}: the new source's skill joins the skill table as a source skill`, ((await page.text('[data-testid="skill-row"][data-skill="field-notes-starter"] [data-testid="skill-source"]')) ?? '').startsWith('source: field-notes'))

  await page.type('input[aria-label="Source git URL"]', 'https://git.example.com/me/unreachable.git')
  await page.click(`${SECTION} form button[type="submit"]`)
  await gate(gated, `${theme}: a refused add shows the server's text`, `document.querySelector('${SECTION} form [role="alert"]')?.textContent.includes('could not clone https://git.example.com/me/unreachable.git')`)
  await shot(`add-refused-${theme}`)
  await page.replaceText('input[aria-label="Source git URL"]', '')
  await page.eval('document.activeElement.blur()')

  await page.click(BUTTON('Sync paper-auto-research'))
  await gate(gated, `${theme}: Sync pulls the new commit and the chip turns to current`, `document.querySelector('${CARD('paper-auto-research')} [data-testid="source-commit"]')?.textContent === 'e07b3a9' && document.querySelector('${CARD('paper-auto-research')} [data-testid="source-status"]')?.textContent === 'current'`)
  check(`${theme}: the last fetch reads just now`, ((await page.text(`${CARD('paper-auto-research')} [data-testid="source-fetched"]`)) ?? '') === 'Fetched just now')
  await scrollTo(page, CARD('paper-auto-research'))
  await shot(`synced-${theme}`)

  await page.click(BUTTON('Reset team-skills to remote'))
  await gate(gated, `${theme}: Reset asks first and says what is lost`, `document.querySelector('[data-testid="source-confirm"]')?.textContent.includes("Local changes in Mishu's own clone are discarded")`)
  await shot(`reset-confirm-${theme}`)
  await page.eval(`[...document.querySelectorAll('[data-testid="source-confirm"] button')].find((b) => b.textContent === 'Cancel').click()`)
  await page.waitFor('document.querySelector(\'[data-testid="source-confirm"]\') === null')
  check(`${theme}: Cancel leaves the source dirty`, (await page.text(`${CARD('team-skills')} [data-testid="source-status"]`)) === 'dirty')
  await page.click(BUTTON('Reset team-skills to remote'))
  await page.eval(`[...document.querySelectorAll('[data-testid="source-confirm"] button')].find((b) => b.textContent === 'Reset now').click()`)
  await page.waitFor('document.querySelector(\'[data-testid="source-confirm"]\') === null')
  await gate(gated, `${theme}: confirming Reset makes the source current and removes the button`, `document.querySelector('${CARD('team-skills')} [data-testid="source-status"]')?.textContent === 'current' && document.querySelector('${BUTTON('Reset team-skills to remote')}') === null`)

  await page.click(BUTTON('Remove field-notes'))
  await gate(gated, `${theme}: Remove asks first and says the remote is never touched`, `document.querySelector('[data-testid="source-confirm"]')?.textContent.includes("Mishu's own clone is deleted. The remote repository is never touched.")`)
  await shot(`remove-confirm-${theme}`)
  await page.eval(`[...document.querySelectorAll('[data-testid="source-confirm"] button')].find((b) => b.textContent === 'Cancel').click()`)
  await page.waitFor('document.querySelector(\'[data-testid="source-confirm"]\') === null')
  check(`${theme}: Cancel keeps the source`, (await page.count(CARD('field-notes'))) === 1)
  await page.click(BUTTON('Remove field-notes'))
  await page.eval(`[...document.querySelectorAll('[data-testid="source-confirm"] button')].find((b) => b.textContent === 'Remove now').click()`)
  await page.waitFor('document.querySelector(\'[data-testid="source-confirm"]\') === null')
  await gate(gated, `${theme}: confirming Remove drops the card and its skill row`, `document.querySelector('${CARD('field-notes')}') === null && document.querySelector('[data-skill="field-notes-starter"]') === null`)

  await page.replaceText('input[aria-label="Sync every N hours"]', '12')
  await page.pressEnter()
  await page.eval('document.activeElement.blur()')
  await page.waitFor('document.querySelector(\'input[aria-label="Sync every N hours"]\').value === "12"')
  check(`${theme}: the sync interval keeps the number typed`, true)

  const owned = await page.eval<{ switch: boolean; text: string }>(`(() => { const row = document.querySelector('[data-testid="skill-row"][data-skill="scholar-peer"]'); return { switch: row.querySelector('[role="switch"]').disabled, text: row.querySelector('[data-testid="skill-source"]').textContent } })()`)
  check(`${theme}: a source skill names its source and its auto-update switch is locked`, owned.switch && owned.text.startsWith('source: paper-auto-research'), owned)
  await scrollTo(page, '[data-skill="scholar-peer"] [role="cell"]', 'center')
  await shot(`source-skill-row-${theme}`)
  await scrollTo(page, SECTION)
  await shot(`sources-after-${theme}`)
}

export const run: Scenario = async (context) => {
  await walk(context, 'light')
  await walk(context, 'dark')
}
