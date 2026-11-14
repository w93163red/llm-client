import { access, readFile, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { delimiter, join } from 'node:path'

export interface Requirement {
  readonly tool: string
  readonly found: boolean
  readonly path: string | null
  readonly needs: readonly string[]
}

interface Known {
  readonly tool: string
  readonly binaries: readonly string[]
  readonly pattern: RegExp
}

const KNOWN: readonly Known[] = [
  { tool: 'uv', binaries: ['uv'], pattern: /\buv\b/i },
  { tool: 'latexmk', binaries: ['latexmk'], pattern: /\blatexmk\b/i },
  { tool: 'pdflatex', binaries: ['pdflatex'], pattern: /\bpdflatex\b/i },
  { tool: 'xelatex', binaries: ['xelatex'], pattern: /\bxelatex\b/i },
  { tool: 'lualatex', binaries: ['lualatex'], pattern: /\blualatex\b/i },
  { tool: 'bibtex', binaries: ['bibtex'], pattern: /\bbibtex\b/i },
  { tool: 'biber', binaries: ['biber'], pattern: /\bbiber\b/i },
  { tool: 'python', binaries: ['python3', 'python'], pattern: /\bpython3?\b/i },
  { tool: 'node', binaries: ['node'], pattern: /\bnode(?:\.js)?\b/i },
  { tool: 'npm', binaries: ['npm'], pattern: /\bnpm\b/i },
  { tool: 'pnpm', binaries: ['pnpm'], pattern: /\bpnpm\b/i },
  { tool: 'yarn', binaries: ['yarn'], pattern: /\byarn\b/i },
  { tool: 'pandoc', binaries: ['pandoc'], pattern: /\bpandoc\b/i },
  { tool: 'ffmpeg', binaries: ['ffmpeg'], pattern: /\bffmpeg\b/i },
  { tool: 'jq', binaries: ['jq'], pattern: /\bjq\b/i },
  { tool: 'git', binaries: ['git'], pattern: /\bgit\b/i },
  { tool: 'docker', binaries: ['docker'], pattern: /\bdocker\b/i },
  { tool: 'curl', binaries: ['curl'], pattern: /\bcurl\b/i },
  { tool: 'gh', binaries: ['gh'], pattern: /\bgh\b/i },
  { tool: 'rg', binaries: ['rg'], pattern: /\b(?:ripgrep|rg)\b/i },
]

const MAX_TEXT = 400_000
const REQUIREMENT_HEADING = /^#{1,4}\s*(?:requirements?|prerequisites?|dependencies|needs)\b/i
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/
const DECLARED_KEYS = /^(?:requires|requirements)\s*:\s*(.*)$/

async function readText(path: string): Promise<string> {
  try {
    return (await readFile(path, 'utf8')).slice(0, MAX_TEXT)
  } catch {
    return ''
  }
}

function listItems(value: string): string[] {
  return value
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((item) => item.trim().replace(/^["']|["']$/g, ''))
    .filter((item) => /^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(item))
}

export function declaredInFrontmatter(markdown: string): string[] {
  const block = FRONTMATTER.exec(markdown)?.[1]
  if (block === undefined) return []
  const lines = block.split(/\r?\n/)
  const tools: string[] = []
  for (const [i, line] of lines.entries()) {
    const found = DECLARED_KEYS.exec(line)
    if (found === null) continue
    const inline = found[1] ?? ''
    if (inline.trim() !== '') tools.push(...listItems(inline.trim()))
    for (const next of lines.slice(i + 1)) {
      const item = /^\s+-\s+(.+)$/.exec(next)
      if (item === null) break
      tools.push(...listItems(item[1] ?? ''))
    }
  }
  return tools
}

export function requirementSections(readme: string): string {
  const kept: string[] = []
  let inside = false
  for (const line of readme.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(line)) inside = REQUIREMENT_HEADING.test(line)
    else if (inside) kept.push(line)
  }
  return kept.join('\n')
}

export function commandText(markdown: string): string {
  const body = markdown.replace(FRONTMATTER, '')
  const fenced = [...body.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1] ?? '')
  const withoutFences = body.replace(/```[\s\S]*?```/g, '')
  const inline = [...withoutFences.matchAll(/`([^`\n]+)`/g)].map((m) => m[1] ?? '')
  return [...fenced, ...inline].join('\n')
}

function knownIn(text: string): Known[] {
  return KNOWN.filter((known) => known.pattern.test(text))
}

export async function findOnPath(binaries: readonly string[], pathEnv: string | undefined): Promise<string | null> {
  for (const dir of (pathEnv ?? '').split(delimiter)) {
    if (dir === '') continue
    for (const binary of binaries) {
      const candidate = join(dir, binary)
      try {
        if (!(await stat(candidate)).isFile()) continue
        await access(candidate, constants.X_OK)
        return candidate
      } catch {
        continue
      }
    }
  }
  return null
}

export interface SourceFiles {
  readonly root: string
  readonly skillsDir: string
  readonly skills: readonly string[]
}

export interface Declared {
  readonly tool: string
  readonly binaries: readonly string[]
  readonly needs: readonly string[]
}

export async function scanDeclared({ root, skillsDir, skills }: SourceFiles): Promise<Declared[]> {
  const declared = new Map<string, { binaries: readonly string[]; needs: Set<string> }>()
  const add = (tool: string, binaries: readonly string[], who: readonly string[]): void => {
    const entry = declared.get(tool) ?? { binaries, needs: new Set<string>() }
    for (const skill of who) entry.needs.add(skill)
    declared.set(tool, entry)
  }
  const addText = (text: string, who: readonly string[]): void => {
    for (const known of knownIn(text)) add(known.tool, known.binaries, who)
  }
  addText(requirementSections(await readText(join(root, 'README.md'))), skills)
  for (const skill of skills) {
    const dir = join(skillsDir, skill)
    const body = await readText(join(dir, 'SKILL.md'))
    for (const tool of declaredInFrontmatter(body)) add(tool, [tool], [skill])
    addText(commandText(body), [skill])
    const readme = await readText(join(dir, 'README.md'))
    addText(requirementSections(readme), [skill])
    addText(commandText(readme), [skill])
  }
  return [...declared].map(([tool, { binaries, needs }]) => ({ tool, binaries, needs: [...needs].sort() })).sort((a, b) => a.tool.localeCompare(b.tool))
}

export async function checkRequirements(declared: readonly Declared[], pathEnv: string | undefined): Promise<Requirement[]> {
  const checked: Requirement[] = []
  for (const { tool, binaries, needs } of declared) {
    const path = await findOnPath(binaries, pathEnv)
    checked.push({ tool, found: path !== null, path, needs })
  }
  return checked
}
