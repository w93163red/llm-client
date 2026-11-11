import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

interface Break {
  readonly name: string
  readonly file: string
  readonly from: string
  readonly to: string
  readonly property: string
}

const HOST = 'packages/plugin-host/src/host.ts'

const BREAKS: readonly Break[] = [
  {
    name: 'start in registry order, not dependency order',
    file: HOST,
    from: 'const next = this.#nextToStart(startable)',
    to: 'const next = startable[0] as Entry',
    property: 'containment',
  },
  {
    name: 'a plugin waits only for the last declarer of a service',
    file: HOST,
    from: 'waiting.some((other) => other !== entry && declares(other.plugin.provides, key.name))',
    to: 'waiting.findLast((other) => declares(other.plugin.provides, key.name)) !== undefined && waiting.findLast((other) => declares(other.plugin.provides, key.name)) !== entry',
    property: 'containment',
  },
  {
    name: 'a cycle is broken at the first plugin, whatever is provided',
    file: HOST,
    from: '      waiting.find((entry) => injects(entry).every((key) => this.#root.get(key.name) !== undefined)) ??\n',
    to: '',
    property: 'containment',
  },
  {
    name: 'a consumer is a cordis dependent of its provider',
    file: HOST,
    from: "    const fiber = this.#root.plugin({\n      name: entry.name,\n      apply",
    to: "    const fiber = this.#root.plugin({\n      name: entry.name,\n      inject: inject.map((key) => key.name),\n      apply",
    property: 'shutdown',
  },
  {
    name: 'start a consumer whose service is absent',
    file: HOST,
    from: 'const missing = inject.find((key) => this.#root.get(key.name) === undefined)',
    to: 'const missing = inject.find((key) => key.name === "")',
    property: 'order',
  },
  {
    name: 'dispose skips active plugins',
    file: HOST,
    from: 'if (wasActive) await entry.fiber?.dispose()',
    to: 'if (wasActive && entry.fiber === null) await entry.fiber.dispose()',
    property: 'teardown',
  },
  {
    name: 'safe mode starts non-essential plugins',
    file: HOST,
    from: 'if (this.#safeMode && entry.plugin.essential !== true) {',
    to: 'if (this.#safeMode && entry.plugin.essential === undefined) {',
    property: 'blame',
  },
  {
    name: 'accept a newer minor host API',
    file: 'packages/plugin-host/src/host-api.ts',
    from: 'if (needMajor === haveMajor && needMinor <= haveMinor)',
    to: 'if (needMajor === haveMajor && needMinor <= haveMinor + 1)',
    property: 'blame',
  },
  {
    name: 'a failed plugin keeps its effects, slot entries and services',
    file: HOST,
    from: '    this.#tearDown(entry)\n',
    to: '',
    property: 'effects',
  },
  {
    name: 'a failed plugin keeps its slot entries and services',
    file: HOST,
    from: '    this.#tearDown(entry)\n',
    to: '',
    property: 'rollback',
  },
  {
    name: "a failure tears down every plugin's effects",
    file: HOST,
    from: '    this.#tearDown(entry)\n',
    to: '    for (const other of this.#entries) this.#tearDown(other)\n',
    property: 'isolation',
  },
  {
    name: 'provide without declaring the service',
    file: HOST,
    from: 'if (!declares(plugin.provides, key.name)) throw',
    to: 'if (declares([], "")) throw',
    property: 'gate',
  },
  {
    name: 'use without injecting the service',
    file: HOST,
    from: 'if (!declares(plugin.inject, key.name)) throw',
    to: 'if (declares([], "")) throw',
    property: 'gate',
  },
  {
    name: 'a failed plugin keeps calling the host',
    file: HOST,
    from: 'if (entry.retired) throw',
    to: 'if (entry.retired && entry.fiber === null) throw',
    property: 'gate',
  },
  {
    name: 'a write grant with a looser gate than its cap passes',
    file: 'packages/plugin-host/src/grants.ts',
    from: 'if (GATE_STRICTNESS[write.gate] < GATE_STRICTNESS[cap.gate])',
    to: 'if (GATE_STRICTNESS[write.gate] > GATE_STRICTNESS[cap.gate])',
    property: 'soundness',
  },
  {
    name: 'duplicate write caps: only the first one counts',
    file: 'packages/plugin-host/src/grants.ts',
    from: "const capsForTarget = (caps.writes ?? []).filter((c) => c.system === write.system && c.name === write.name)",
    to: "const capsForTarget = (caps.writes ?? []).filter((c) => c.system === write.system && c.name === write.name).slice(0, 1)",
    property: 'exactness',
  },
  {
    name: 'the human grant is not checked',
    file: 'packages/plugin-host/src/grants.ts',
    from: "if (grants.human === true && caps.human !== true) return ['human']",
    to: "if (grants.human === true && caps.human === false) return ['human']",
    property: 'soundness',
  },
]

const root = resolve(import.meta.dirname, '../../../..')
const config = join(root, 'packages/plugin-host/test/formal/vitest.config.ts')
const only = process.argv.slice(2)
let caught = 0
const selected = BREAKS.filter((b) => only.length === 0 || only.some((word) => b.name.includes(word) || b.property === word))

for (const b of selected) {
  const path = join(root, b.file)
  const original = readFileSync(path, 'utf8')
  if (original.split(b.from).length !== 2) {
    process.stdout.write(`MISSING  ${b.name}: the text to break is not in ${b.file} exactly once\n`)
    continue
  }
  let verdict: string
  try {
    writeFileSync(path, original.replace(b.from, b.to))
    const run = spawnSync('npx', ['vitest', 'run', '--config', config, '-t', `^[^:]*${b.property}:`], { cwd: root, encoding: 'utf8' })
    const output = `${run.stdout}${run.stderr}`
    const red = run.status !== 0 && output.includes('Property failed')
    const firstViolation = /Caused by: (?:Error|AssertionError): (.*)/.exec(output)?.[1] ?? ''
    verdict = red ? `RED      ${b.name} -> ${b.property}: ${firstViolation}` : `GREEN    ${b.name} -> ${b.property} did not catch it`
    if (red) caught += 1
  } finally {
    writeFileSync(path, original)
  }
  process.stdout.write(`${verdict}\n`)
}

process.stdout.write(`${String(caught)} of ${String(selected.length)} breaks caught\n`)
process.exitCode = caught === selected.length ? 0 : 1
