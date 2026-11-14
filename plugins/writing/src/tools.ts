import { access, constants } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import type { TexTools } from '@mishu/protocol'

export interface TexPaths {
  readonly latexmk: string
  readonly synctex: string | null
}

async function executable(path: string): Promise<boolean> {
  return access(path, constants.X_OK).then(() => true, () => false)
}

export async function findOnPath(name: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  for (const dir of (env['PATH'] ?? '').split(delimiter)) {
    if (dir === '') continue
    const candidate = join(dir, name)
    if (await executable(candidate)) return candidate
  }
  return null
}

export async function findTex(env: NodeJS.ProcessEnv): Promise<TexPaths | null> {
  const override = env['MISHU_LATEXMK']
  const latexmk = override !== undefined && override !== '' ? ((await executable(override)) ? override : null) : await findOnPath('latexmk', env)
  if (latexmk === null) return null
  return { latexmk, synctex: await findOnPath('synctex', env) }
}

export function installHint(platform: NodeJS.Platform): string {
  const mac = 'No TeX distribution was found on PATH. Install one, for example "brew install --cask basictex" (small) or "brew install --cask mactex-no-gui" (full), then make sure "/Library/TeX/texbin" is on PATH and restart Mishu.'
  const linux = 'No TeX distribution was found on PATH. Install one, for example "sudo apt install latexmk texlive-latex-recommended texlive-latex-extra texlive-xetex texlive-luatex" (Debian, Ubuntu) or "sudo dnf install latexmk texlive-scheme-medium" (Fedora), then restart Mishu.'
  const other = 'No TeX distribution was found on PATH. Install TeX Live or MiKTeX so that "latexmk" is on PATH, then restart Mishu.'
  return platform === 'darwin' ? mac : platform === 'linux' ? linux : other
}

export function toolsView(found: TexPaths | null, platform: NodeJS.Platform): TexTools {
  return found === null ? { available: false, hint: installHint(platform) } : { available: true, synctex: found.synctex !== null }
}
