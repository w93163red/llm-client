import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')

describe('third-party notices', () => {
  const notices = readFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8')

  it('names the source, the commit and each file of the agent marks', () => {
    expect(notices).toContain('https://github.com/lobehub/lobe-icons')
    expect(notices).toContain('a177c1e817204f8ddc0c8993610ca674fc6d9767')
    for (const name of ['Claude', 'Codex', 'OpenCode', 'DeepSeek', 'Pi']) expect(notices).toContain(`src/${name}/components/Mono.tsx`)
  })

  it('carries the MIT licence text with its copyright line', () => {
    expect(notices).toContain('Copyright (c) 2023 LobeHub')
    expect(notices).toContain('The above copyright notice and this permission notice shall be included in all')
  })

  it('names the Bun binary the package ships, its release and its licence page', () => {
    expect(notices).toContain('https://github.com/oven-sh/bun/releases/tag/bun-v1.4.2')
    expect(notices).toContain('MIT licensed')
    expect(notices).toContain('https://github.com/oven-sh/bun/blob/bun-v1.4.2/LICENSE.md')
  })

  it('goes into the package next to the Node licence', () => {
    expect(readFileSync(join(root, 'scripts/package/package.ts'), 'utf8')).toContain("join(REPO, 'THIRD_PARTY_NOTICES.md')")
  })
})
