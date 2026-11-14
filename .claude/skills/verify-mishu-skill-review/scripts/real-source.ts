import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Git } from '../../../../plugins/skill-review/src/git.ts'
import { SkillSources } from '../../../../plugins/skill-review/src/sources.ts'

const [scratch, evidence, url] = process.argv.slice(2)
if (scratch === undefined || evidence === undefined || url === undefined) {
  console.error('usage: real-source.ts <scratch dir> <evidence dir> <git url>')
  process.exit(2)
}

const EXPECTED = ['paper-orchestra', 'peer-review-drafting', 'scholar-peer']
mkdirSync(join(scratch, 'skills'), { recursive: true })
const sources = new SkillSources({
  file: join(scratch, 'sources.json'),
  root: join(scratch, 'skill-sources'),
  library: () => join(scratch, 'skills'),
  git: new Git({ env: process.env }),
  pathEnv: process.env['PATH'],
  clock: Date.now,
  exclusive: (work) => work(),
  changed: () => Promise.resolve(),
  onProblem: (message) => {
    console.error(message)
  },
})

let failed = 0
const report = (ok: boolean, label: string, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok || detail === '' ? '' : ` (${detail})`}`)
  if (!ok) failed++
}

try {
  const row = await sources.add({ url, name: 'paper-auto-research' })
  writeFileSync(join(evidence, 'real-source-row.json'), JSON.stringify(row, null, 2))
  report(row.error === null, 'the read-only clone with your own git credentials succeeded', row.error ?? '')
  report(JSON.stringify(row.skills.map((skill) => skill.name)) === JSON.stringify(EXPECTED), `it lists ${EXPECTED.join(', ')}`, row.skills.map((skill) => skill.name).join(', '))
  report(row.skills.every((skill) => skill.linked), 'every skill is linked into the scratch library')
  report(row.status === 'current' && row.checkedOut === 'main', 'the clone is current on main', `${row.status} ${row.checkedOut ?? ''}`)
  console.log(`commit ${row.commit ?? 'none'}`)
  for (const requirement of row.requirements) console.log(`needs ${requirement.tool}: ${requirement.found ? `found at ${requirement.path ?? ''}` : 'missing'} (${requirement.needs.join(', ')})`)
  report(row.requirements.some((requirement) => requirement.tool === 'uv'), 'the README and SKILL.md name uv as a requirement')
  report(row.requirements.some((requirement) => requirement.tool === 'latexmk'), 'the README names latexmk as a requirement')
} catch (error) {
  report(false, 'the read-only clone', error instanceof Error ? error.message : String(error))
}
sources.stop()
process.exit(failed === 0 ? 0 : 1)
