import { startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const SENTENCE = '所以论文把拆分叫做**"协调"**——分解目标分成几个"子目标"'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-cjk-emphasis needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  for (const theme of ['light', 'dark']) {
    await page.goto(`${base}?theme=${theme}#/new`)
    await startSessionFromWelcome({ page, message: SENTENCE, folder: info.workspace, agent: 'fake' })
    await page.waitFor('document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=assistant-text]") !== null', 15000)
    check(`${theme}: the reply names the word in a strong element`, (await page.text('[data-testid="assistant-text"] strong')) === '"协调"')
    check(`${theme}: no asterisk is left in the reply`, !((await page.text('[data-testid="assistant-text"]')) ?? '').includes('*'))
    check(`${theme}: the strong text is heavier than its neighbours`, await page.eval<boolean>(`(() => {
      const strong = document.querySelector('[data-testid="assistant-text"] strong')
      return strong !== null && Number(getComputedStyle(strong).fontWeight) > Number(getComputedStyle(strong.parentElement).fontWeight)
    })()`))
    await shot(theme)
  }
}
