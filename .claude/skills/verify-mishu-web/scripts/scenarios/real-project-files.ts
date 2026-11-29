import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gate, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const TREE = '[data-testid="files-view"]'
const row = (path: string): string => TREE + ' button[title="' + path + '"]'

export const run: Scenario = async (context) => {
  const { page, run, shot } = context
  if (run.mode === 'mock') throw new Error('this scenario needs a real or built server')
  await mkdir(join(run.workspace, 'src'), { recursive: true })
  await writeFile(join(run.workspace, 'src', 'untouched.ts'), 'export const marker = "PROJECT_FILES_MARKER"\n')
  await writeFile(join(run.workspace, 'PROJECT-NOTES.md'), '# Project notes\n')
  await startFakeSession({ ...context, message: 'hello project files' })

  await page.click('[data-testid="panel-tab-files"]')
  await gate(context, 'the session folder lists files that were never touched by the agent', 'document.querySelector(' + JSON.stringify(row('PROJECT-NOTES.md')) + ') !== null')
  await gate(context, 'a collapsed directory does not show its contents', 'document.querySelector(' + JSON.stringify(row('src/untouched.ts')) + ') === null')
  await page.click(row('src'))
  await gate(context, 'opening a directory loads its project files', 'document.querySelector(' + JSON.stringify(row('src/untouched.ts')) + ') !== null')
  await shot('expanded')
  await page.click(row('src/untouched.ts'))
  await gate(context, 'opening the file shows its contents in Preview', 'document.querySelector("[data-testid=panel-tab-preview]")?.getAttribute("aria-selected") === "true" && document.body.textContent.includes("PROJECT_FILES_MARKER")')
}
