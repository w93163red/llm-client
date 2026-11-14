import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { WritingSettings } from '@mishu/protocol'
import type { WritingSettingsPatch } from '@mishu/protocol'

export const DEFAULT_SETTINGS: WritingSettings = { engine: 'pdflatex', autoBuild: true, buildDir: 'build', synctex: true, math: true }

export async function loadSettings(path: string): Promise<WritingSettings> {
  const text = await readFile(path, 'utf8').catch(() => null)
  if (text === null) return DEFAULT_SETTINGS
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return DEFAULT_SETTINGS
  }
  const parsed = WritingSettings.partial().safeParse(json)
  if (!parsed.success) return DEFAULT_SETTINGS
  const merged = WritingSettings.safeParse({ ...DEFAULT_SETTINGS, ...parsed.data })
  return merged.success ? merged.data : DEFAULT_SETTINGS
}

export async function saveSettings(path: string, settings: WritingSettings): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${String(process.pid)}.tmp`
  await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
  await rename(temporary, path)
}

export function applyPatch(current: WritingSettings, patch: WritingSettingsPatch): WritingSettings {
  return WritingSettings.parse({ ...current, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) })
}
