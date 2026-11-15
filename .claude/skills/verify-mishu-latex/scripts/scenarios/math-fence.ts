import { awaitIdle, gate, inBothThemes, sendInComposer, startFakeSession } from '../../../verify-mishu-web/scripts/scenario.ts'
import type { Scenario } from '../../../verify-mishu-web/scripts/scenario.ts'
import { CODE_FENCES, CODEX_FENCE_BODY, FENCE_COUNT, FENCE_FORMULAS, fenceDirective } from '../fence-fixture.ts'

interface Sample {
  readonly fences: number
  readonly katex: number
  readonly code: number
  readonly red: number
}

const OBSERVE = `(() => {
  const samples = []
  const find = () => { const all = document.querySelectorAll('[data-testid="assistant-text"]'); return all[all.length - 1] ?? null }
  const observer = new MutationObserver(() => {
    const text = find()
    if (text === null) return
    samples.push({
      fences: text.querySelectorAll('.math-fence').length,
      katex: text.querySelectorAll('.katex').length,
      code: text.querySelectorAll('pre code').length,
      red: text.querySelectorAll('.katex-error').length,
    })
  })
  observer.observe(document.body, { subtree: true, childList: true, characterData: true })
  window.__fenceSamples = samples
  window.__fenceObserver = observer
})()`

const LAST_TEXT = `(() => { const all = document.querySelectorAll('[data-testid="assistant-text"]'); return all[all.length - 1] })()`

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const step = { page, check }
  await startFakeSession({ page, base, run: info, message: 'hello fences' })
  await page.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: new URL(base).origin })
  await page.eval(OBSERVE)
  await sendInComposer(page, fenceDirective('thought,message'))
  await gate(step, 'the message begins to stream', 'document.querySelectorAll("[data-testid=assistant-text]").length >= 2', 30000)
  await awaitIdle(page, 90000)

  const samples = await page.eval<Sample[]>('window.__fenceSamples')
  await page.eval('window.__fenceObserver.disconnect()')
  check(`the observer saw the message grow in ${String(samples.length)} DOM updates`, samples.length > 40, samples.length)
  check('no update showed fewer fences or fewer formulas than the one before it (a drawn fence never turns back into code)', samples.every((sample, index) => index === 0 || (sample.fences >= (samples[index - 1]?.fences ?? 0) && sample.katex >= (samples[index - 1]?.katex ?? 0))), samples.map((sample) => `${String(sample.fences)}/${String(sample.katex)}`))
  check('a fence was a code block on screen while it was still open, before any formula of it', samples.some((sample) => sample.fences === 0 && sample.katex === 0 && sample.code >= 1), samples.slice(0, 80).map((sample) => sample.code))
  check('no red KaTeX error block was ever drawn', samples.every((sample) => sample.red === 0))
  check(`the fence count ended at ${String(FENCE_COUNT)}`, samples[samples.length - 1]?.fences === FENCE_COUNT, samples[samples.length - 1])

  const final = await page.eval<{ fences: number; formulas: string[]; code: { language: string; text: string }[]; display: number; sources: string[]; errors: number; startsOnFormula: boolean }>(`(() => {
    const text = ${LAST_TEXT}
    return {
      fences: text.querySelectorAll('.math-fence').length,
      formulas: [...text.querySelectorAll('.math-fence annotation')].map((a) => a.textContent),
      code: [...text.querySelectorAll('pre code')].map((c) => ({ language: c.className, text: c.textContent })),
      display: text.querySelectorAll('.math-fence .katex-display').length,
      sources: [...text.querySelectorAll('.math-fence .math-fence-source')].map((c) => c.textContent),
      errors: text.querySelectorAll('.math-error').length,
      startsOnFormula: [...text.querySelectorAll('.math-fence')].every((f) => !f.hasAttribute('data-view') && getComputedStyle(f.querySelector('.math-fence-source')).display === 'none' && getComputedStyle(f.querySelector('.math-fence-view')).display !== 'none'),
    }
  })()`)
  check('three fences are drawn: the Codex latex fence, the math fence and the tex fence with two formulas', final.fences === FENCE_COUNT, final.fences)
  check('every drawn formula keeps its LaTeX source in the MathML annotation, in order', JSON.stringify(final.formulas) === JSON.stringify(FENCE_FORMULAS), final.formulas)
  check('every formula of a fence is display math', final.display === FENCE_FORMULAS.length, final.display)
  check('the document fence, the unreadable-formula fence and the python fence stay code blocks with their text', JSON.stringify(final.code) === JSON.stringify(CODE_FENCES.map((code) => ({ language: code.language, text: code.text }))), final.code)
  check('no error mark and no pending block is left', final.errors === 0)
  check('each fence starts on the formula, with its source hidden', final.startsOnFormula)
  check('the source of the Codex fence is the body as the agent wrote it', final.sources[0] === CODEX_FENCE_BODY, final.sources[0])

  await page.eval(`${LAST_TEXT}.querySelector('.math-fence').scrollIntoView({ block: 'center' })`)
  await inBothThemes({ page, shot }, 'math-fence-formula')

  await page.click('[data-testid="assistant-text"] .math-fence [data-math-fence="toggle"]')
  const source = await page.eval<{ view: string | null; pressed: string | null; sourceShown: boolean; formulaHidden: boolean; label: string }>(`(() => {
    const fence = ${LAST_TEXT}.querySelector('.math-fence')
    const toggle = fence.querySelector('[data-math-fence="toggle"]')
    return {
      view: fence.getAttribute('data-view'),
      pressed: toggle.getAttribute('aria-pressed'),
      sourceShown: getComputedStyle(fence.querySelector('.math-fence-source')).display === 'block',
      formulaHidden: getComputedStyle(fence.querySelector('.math-fence-view')).display === 'none',
      label: toggle.innerText,
    }
  })()`)
  check('the toggle shows the LaTeX source and hides the formula, and offers to go back', source.view === 'source' && source.pressed === 'true' && source.sourceShown && source.formulaHidden && source.label === 'Formula', source)
  await inBothThemes({ page, shot }, 'math-fence-source')
  await page.click('[data-testid="assistant-text"] .math-fence [data-math-fence="toggle"]')
  const back = await page.eval<boolean>(`(() => { const fence = ${LAST_TEXT}.querySelector('.math-fence'); return !fence.hasAttribute('data-view') && fence.querySelector('.katex-display').getBoundingClientRect().height > 0 })()`)
  check('the toggle brings the formula back', back)

  await page.click('[data-testid="assistant-text"] .math-fence [data-math-fence="copy"]')
  await page.waitFor(`${LAST_TEXT}.querySelector('[data-math-fence="copy"]').textContent === 'Copied'`, 5000).catch(() => undefined)
  const clipboard = await page.eval<string>('navigator.clipboard.readText()').catch((error: unknown) => `read failed: ${String(error)}`)
  check('Copy puts the LaTeX source on the clipboard, without the markdown fence', clipboard === CODEX_FENCE_BODY, clipboard)
  const label = await page.eval<string>(`${LAST_TEXT}.querySelector('[data-math-fence="copy"]').textContent`)
  check('the Copy button says Copied', label === 'Copied', label)

  await page.click('[data-testid="reasoning-row"] button')
  await page.waitFor('document.querySelector("[data-testid=reasoning-row] pre") !== null', 5000)
  const thinking = await page.eval<{ fences: number; formulas: string[]; code: number }>(`(() => {
    const row = document.querySelector('[data-testid="reasoning-row"]')
    return { fences: row.querySelectorAll('pre .math-fence').length, formulas: [...row.querySelectorAll('pre .math-fence annotation')].map((a) => a.textContent), code: row.querySelectorAll('pre code').length }
  })()`)
  check('the opened thinking row draws the same three fences', thinking.fences === FENCE_COUNT && JSON.stringify(thinking.formulas) === JSON.stringify(FENCE_FORMULAS), thinking)
  await page.eval(`document.querySelector('[data-testid="reasoning-row"] pre .math-fence').scrollIntoView({ block: 'start' })`)
  await inBothThemes({ page, shot }, 'math-fence-thinking')

  const user = await page.eval<{ fences: number }>(`(() => { const bubbles = [...document.querySelectorAll('[data-testid="user-bubble"]')]; return { fences: bubbles[bubbles.length - 1].querySelectorAll('.math-fence').length } })()`)
  check('the user bubble holding the directive draws its fences too', user.fences === FENCE_COUNT, user)
  await page.eval(`(() => { const bubbles = [...document.querySelectorAll('[data-testid="user-bubble"]')]; bubbles[bubbles.length - 1].querySelector('.math-fence').scrollIntoView({ block: 'center' }) })()`)
  await inBothThemes({ page, shot }, 'math-fence-user-bubble')
  await page.eval(`${LAST_TEXT}.scrollIntoView({ block: 'start' })`)
  await inBothThemes({ page, shot }, 'math-fence-message-top')
  await page.eval('document.querySelector("[data-testid=transcript]").scrollTop += 640')
  await inBothThemes({ page, shot }, 'math-fence-message-middle')
}
