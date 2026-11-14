import { gate, inBothThemes, sendInComposer, startFakeSession } from '../../../verify-mishu-web/scripts/scenario.ts'
import type { Scenario } from '../../../verify-mishu-web/scripts/scenario.ts'

const SENT = 'Euler $e^{i\\pi}+1=0$ and \\[ \\int_0^1 x\\,dx = \\tfrac12 \\] but it costs $5 or $10, and `$x$` stays code, bad $\\undefinedcmd{x}$ stays text.'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const step = { page, check }
  await startFakeSession({ page, base, run: info, message: 'hello math' })
  await sendInComposer(page, SENT)
  await gate(step, 'the agent answers with the echo of the message', 'document.querySelectorAll("[data-testid=assistant-text]").length >= 2 && document.querySelector("[data-testid=working-row]") === null', 15000)
  await gate(step, 'KaTeX draws the math of the assistant message (loaded on first use)', 'document.querySelectorAll("[data-testid=assistant-text]:last-of-type .katex, [data-testid=assistant-text] .katex").length >= 2', 15000)

  const facts = await page.eval<{ userKatex: number; userDisplay: number; assistantKatex: number; assistantDisplay: number; assistantText: string; userText: string; codeText: string; codeKatex: number }>(`(() => {
    const bubbles = [...document.querySelectorAll('[data-testid="user-bubble"]')]
    const user = bubbles[bubbles.length - 1]
    const texts = [...document.querySelectorAll('[data-testid="assistant-text"]')]
    const assistant = texts[texts.length - 1]
    return {
      userKatex: user.querySelectorAll('.katex').length,
      userDisplay: user.querySelectorAll('.katex-display').length,
      assistantKatex: assistant.querySelectorAll('.katex').length,
      assistantDisplay: assistant.querySelectorAll('.katex-display').length,
      assistantText: assistant.textContent,
      userText: user.textContent,
      codeText: assistant.querySelector('code')?.textContent ?? '',
      codeKatex: assistant.querySelectorAll('code .katex').length,
    }
  })()`)
  check('the user message shows two formulas, one of them display math', facts.userKatex === 2 && facts.userDisplay === 1, facts)
  check('the assistant message shows two formulas, one of them display math', facts.assistantKatex === 2 && facts.assistantDisplay === 1, facts)
  check('a dollar sign used as a price stays a dollar sign in both', facts.userText.includes('costs $5 or $10') && facts.assistantText.includes('costs $5 or $10'), facts)
  check('inline code stays raw: $x$ is shown as written, with no formula inside it', facts.codeText === '$x$' && facts.codeKatex === 0, facts)
  check('a formula KaTeX cannot read stays as written', facts.assistantText.includes('$\\undefinedcmd{x}$') && facts.userText.includes('$\\undefinedcmd{x}$'), facts)
  const fonts = await page.eval<boolean>('document.fonts.check("16px KaTeX_Main")')
  check('the KaTeX fonts are loaded from the app itself', fonts)
  await page.eval('window.scrollTo(0, 0)')
  await inBothThemes({ page, shot }, 'math-in-messages')
}
