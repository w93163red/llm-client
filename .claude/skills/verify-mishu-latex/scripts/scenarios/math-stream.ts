import { awaitIdle, gate, inBothThemes, sendInComposer, startFakeSession } from '../../../verify-mishu-web/scripts/scenario.ts'
import type { Scenario } from '../../../verify-mishu-web/scripts/scenario.ts'
import { BODY, directive, DISPLAY_COUNT, FORMULAS, RAW_FORMULAS } from '../math-fixture.ts'

interface Sample {
  readonly katex: number
  readonly display: number
  readonly pending: number
  readonly red: number
  readonly emphasis: number
  readonly blocks: number
  readonly touched: number
}

const OBSERVE = `(() => {
  const samples = []
  const find = () => { const all = document.querySelectorAll('[data-testid="assistant-text"]'); return all[all.length - 1] ?? null }
  const observer = new MutationObserver((records) => {
    const text = find()
    if (text === null) return
    const blocks = [...text.children]
    const touched = new Set()
    for (const record of records) {
      let node = record.target
      while (node !== null && node.parentElement !== text) node = node.parentElement
      if (node !== null) touched.add(blocks.indexOf(node))
    }
    samples.push({
      katex: text.querySelectorAll('.katex').length,
      display: text.querySelectorAll('.katex-display').length,
      pending: text.querySelectorAll('.math-pending').length,
      red: text.querySelectorAll('.katex-error').length,
      emphasis: text.querySelectorAll('em').length,
      blocks: blocks.length,
      touched: [...touched].filter((index) => index >= 0 && index < blocks.length - 2).length,
    })
  })
  observer.observe(document.body, { subtree: true, childList: true, characterData: true })
  window.__mathSamples = samples
  window.__mathObserver = observer
})()`

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const step = { page, check }
  await startFakeSession({ page, base, run: info, message: 'hello math stream' })
  await page.eval(OBSERVE)
  await page.eval(`window.__copied = null; window.addEventListener('copy', (event) => { window.__copied = { text: event.clipboardData.getData('text/plain'), prevented: event.defaultPrevented } })`)
  await sendInComposer(page, directive('thought,plan,message'))

  await gate(step, 'the thinking row streams in', 'document.querySelector("[data-testid=reasoning-row]") !== null', 10000)
  await gate(step, 'the message begins to stream', 'document.querySelectorAll("[data-testid=assistant-text]").length >= 2', 30000)
  await gate(step, 'an open $$ block is held as pending source while it streams', '[...document.querySelectorAll("[data-testid=assistant-text] .math-pending")].length > 0', 30000)
  const PENDING = '[...document.querySelectorAll("[data-testid=assistant-text] .math-pending")]'
  let caught = false
  for (let attempt = 0; attempt < 8 && !caught; attempt++) {
    await page.waitFor(`${PENDING}.length > 0`, 30000)
    await page.eval(`${PENDING}[0]?.scrollIntoView({ block: 'center' })`)
    await shot('math-stream-pending-light')
    caught = await page.eval<boolean>(`${PENDING}.length > 0`)
  }
  check('a screenshot was taken while a pending block was on screen', caught)
  await awaitIdle(page, 60000)

  const samples = await page.eval<Sample[]>('window.__mathSamples')
  await page.eval('window.__mathObserver.disconnect()')
  const katexCounts = samples.map((sample) => sample.katex)
  const lastIsFinal = katexCounts[katexCounts.length - 1]
  check(`the observer saw the message grow in ${String(samples.length)} DOM updates`, samples.length > 40, samples.length)
  check('no update ever showed fewer formulas than the one before it (a drawn formula never turns back into text)', katexCounts.every((count, index) => index === 0 || count >= (katexCounts[index - 1] ?? 0)), katexCounts)
  check('the formula count ended at the full set', lastIsFinal === FORMULAS.length, lastIsFinal)
  check('an unclosed $$ or \\[ or \\begin was shown as pending source in at least one update', samples.some((sample) => sample.pending > 0), samples.map((sample) => sample.pending))
  check('no update showed a pending block once the message was complete', samples[samples.length - 1]?.pending === 0, samples[samples.length - 1])
  check('no red KaTeX error block was ever drawn', samples.every((sample) => sample.red === 0))
  check('half-written math never turned into emphasis (<em>) in any update', samples.every((sample) => sample.emphasis === 0))
  check('blocks that were two or more places before the end were never touched again while streaming', samples.every((sample) => sample.touched === 0), samples.filter((sample) => sample.touched > 0).length)
  check('the message split into several independent blocks', samples.some((sample) => sample.blocks >= 8), Math.max(...samples.map((sample) => sample.blocks)))

  const final = await page.eval<{ formulas: string[]; display: number; errors: string[]; code: string[]; text: string; li: number; quote: number; heading: number; link: number; cell: number; headers: number; linkHref: string | null; fonts: boolean; pending: number }>(`(() => {
    const all = [...document.querySelectorAll('[data-testid="assistant-text"]')]
    const text = all[all.length - 1]
    return {
      formulas: [...text.querySelectorAll('annotation')].map((a) => a.textContent),
      display: text.querySelectorAll('.katex-display').length,
      errors: [...text.querySelectorAll('.math-error')].map((e) => e.textContent),
      code: [...text.querySelectorAll('code')].map((c) => c.textContent),
      text: text.textContent,
      li: text.querySelectorAll('li .katex').length,
      quote: text.querySelectorAll('blockquote .katex').length,
      heading: text.querySelectorAll('h2 .katex').length,
      link: text.querySelectorAll('a .katex').length,
      cell: text.querySelectorAll('td .katex').length,
      headers: text.querySelectorAll('th').length,
      linkHref: text.querySelector('a')?.getAttribute('href') ?? null,
      fonts: document.fonts.check('16px KaTeX_Main') && document.fonts.check('16px KaTeX_Math'),
      pending: text.querySelectorAll('.math-pending').length,
    }
  })()`)
  check('the assistant message holds every formula, in order, with its LaTeX source in the MathML annotation', JSON.stringify(final.formulas) === JSON.stringify(FORMULAS), final.formulas)
  check('six of them are display math: $$, \\[, equation, align, pmatrix and cases', final.display === DISPLAY_COUNT, final.display)
  check('the formula KaTeX cannot read shows its source with the error mark', JSON.stringify(final.errors) === JSON.stringify(['$\\undefinedcmd{x}$']), final.errors)
  check('inline code and the fenced block stay raw', final.text.includes('$not\\ math$ \\begin{align} nor this \\end{align}') && final.code.includes('$x$'), final.code)
  check('a price stays a price', final.text.includes('It costs $5 or $10 for the'))
  check('math draws in a list item, a block quote, a heading and a link, and the link keeps its address', final.li === 1 && final.quote === 1 && final.heading === 1 && final.link === 1 && final.linkHref === 'https://example.com/paper', final)
  check('a pipe table is a table, and its cell draws math although the formula holds pipes', final.headers === 2 && final.cell === 1, final)
  check('the KaTeX fonts are loaded', final.fonts)
  check('no pending block is left', final.pending === 0)

  const user = await page.eval<{ formulas: string[]; errors: number; display: number }>(`(() => {
    const bubbles = [...document.querySelectorAll('[data-testid="user-bubble"]')]
    const bubble = bubbles[bubbles.length - 1]
    return { formulas: [...bubble.querySelectorAll('annotation')].map((a) => a.textContent), errors: bubble.querySelectorAll('.math-error').length, display: bubble.querySelectorAll('.katex-display').length }
  })()`)
  check('the user bubble draws the same formulas, bare environments included', JSON.stringify(user.formulas) === JSON.stringify(FORMULAS) && user.errors === 1 && user.display === DISPLAY_COUNT, user)

  const summary = await page.eval<number>(`document.querySelector('[data-testid="reasoning-row"] [class*="summary"]').querySelectorAll('.katex').length`)
  check('the thinking row draws math in its summary line', summary >= 1, summary)
  await page.click('[data-testid="reasoning-row"] button')
  await page.waitFor('document.querySelector("[data-testid=reasoning-row] pre") !== null', 5000)
  const thinking = await page.eval<{ opened: string[]; errors: number; display: number }>(`(() => {
    const row = document.querySelector('[data-testid="reasoning-row"]')
    return { opened: [...row.querySelectorAll('pre annotation')].map((a) => a.textContent), errors: row.querySelectorAll('pre .math-error').length, display: row.querySelectorAll('pre .katex-display').length }
  })()`)
  check('the opened thinking row draws every formula', JSON.stringify(thinking.opened) === JSON.stringify(FORMULAS) && thinking.errors === 1 && thinking.display === DISPLAY_COUNT, thinking)

  await page.click('[data-testid="plan-row"] button')
  await page.waitFor('document.querySelector("[data-testid=plan-row] li") !== null', 5000)
  const plan = await page.eval<{ entries: number; formulas: number; errors: number }>(`(() => {
    const row = document.querySelector('[data-testid="plan-row"]')
    return { entries: row.querySelectorAll('li').length, formulas: row.querySelectorAll('li .katex').length, errors: row.querySelectorAll('li .math-error').length }
  })()`)
  check('the opened plan row draws the formulas of each one-line entry (15: the body has 13, and its fenced line is an entry of its own, so its two formulas draw)', plan.formulas === 15 && plan.errors === 1 && plan.entries === BODY.split('\n').filter((line) => line.trim() !== '').length, plan)

  const scopes = await page.eval<string[]>(`(() => {
    const last = (selector) => { const all = document.querySelectorAll(selector); return all[all.length - 1] }
    return ['[data-testid="assistant-text"]', '[data-testid="user-bubble"]', '[data-testid="reasoning-row"] pre'].map((selector) => getComputedStyle(last(selector)).counterReset)
  })()`)
  check('every message, bubble and thinking text restarts the equation numbers (the screenshots show them from (1))', scopes.every((reset) => reset.includes('katexEqnNo')), scopes)

  await page.eval(`(() => { const all = document.querySelectorAll('[data-testid="assistant-text"]'); const text = all[all.length - 1]; window.getSelection().selectAllChildren(text); document.querySelector('textarea[aria-label="Message"]')?.blur() })()`)
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'c', code: 'KeyC', windowsVirtualKeyCode: 67, modifiers: 4, commands: ['copy'] })
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'c', code: 'KeyC', windowsVirtualKeyCode: 67, modifiers: 4 })
  await page.waitFor('window.__copied !== null', 5000).catch(() => undefined)
  const copied = await page.eval<{ text: string; prevented: boolean } | null>('window.__copied')
  const clipboard = copied?.text ?? ''
  check('copying the whole message put the LaTeX source on the clipboard, delimiters as written', copied?.prevented === true && RAW_FORMULAS.every((raw) => clipboard.includes(raw)), clipboard.slice(0, 400))
  check('the copied text holds no rendered glyphs (no mathematical alphanumerics or zero-width spaces)', !/[\u{1D400}-\u{1D7FF}\u{200B}]/u.test(clipboard))
  await page.eval('getSelection().removeAllRanges()')
  const reveal = (where: 'start' | 'end', selector: string) => page.eval(`(() => { const all = document.querySelectorAll(${JSON.stringify(selector)}); all[all.length - 1].scrollIntoView({ block: ${JSON.stringify(where)} }) })()`)
  await reveal('start', '[data-testid="reasoning-row"]')
  await inBothThemes({ page, shot }, 'math-stream-process')
  await reveal('start', '[data-testid="assistant-text"]')
  await inBothThemes({ page, shot }, 'math-stream-message-top')
  await page.eval('document.querySelector("[data-testid=transcript]").scrollTop += 640')
  await inBothThemes({ page, shot }, 'math-stream-message-middle')
  await reveal('end', '[data-testid="assistant-text"]')
  await inBothThemes({ page, shot }, 'math-stream-message-end')
}
