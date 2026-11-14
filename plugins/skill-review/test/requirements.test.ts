import { describe, expect, it } from 'vitest'
import { commandText, declaredInFrontmatter, requirementSections } from '../src/requirements.ts'

describe('what a skill declares it needs', () => {
  it('reads a requires list written inline, as a comma list, and as a YAML list', () => {
    expect(declaredInFrontmatter('---\nname: a\nrequires: [pandoc, jq]\n---\nbody')).toEqual(['pandoc', 'jq'])
    expect(declaredInFrontmatter('---\nname: a\nrequirements: pandoc, "latexmk"\n---\nbody')).toEqual(['pandoc', 'latexmk'])
    expect(declaredInFrontmatter('---\nname: a\nrequires:\n  - uv\n  - latexmk\nother: x\n---\nbody')).toEqual(['uv', 'latexmk'])
  })

  it('ignores a requires line outside the frontmatter and names that are not a tool name', () => {
    expect(declaredInFrontmatter('---\nname: a\n---\nrequires: [pandoc]')).toEqual([])
    expect(declaredInFrontmatter('---\nrequires: [a b, ../x, ok-tool]\n---\n')).toEqual(['ok-tool'])
    expect(declaredInFrontmatter('no frontmatter\nrequires: [pandoc]')).toEqual([])
  })

  it('keeps only the text under a Requirements style heading of a README', () => {
    const readme = '# Pack\n\nUses curl in the intro.\n\n## Requirements\n\n- uv\n- latexmk\n\n### Prerequisites\n\n- jq\n\n## Usage\n\nUse ffmpeg.\n'
    expect(requirementSections(readme).split('\n').filter((line) => line.startsWith('-'))).toEqual(['- uv', '- latexmk', '- jq'])
    expect(requirementSections(readme)).not.toContain('ffmpeg')
    expect(requirementSections(readme)).not.toContain('curl')
  })

  it('keeps only code of a SKILL.md, not its prose or its description', () => {
    const body = '---\ndescription: uses git and pandoc\n---\nPlain git prose.\n\nRun `uv run x`.\n\n```sh\nlatexmk -pdf main.tex\n```\n'
    expect(commandText(body).split('\n').sort()).toEqual(['', 'latexmk -pdf main.tex', 'uv run x'].sort())
  })
})
