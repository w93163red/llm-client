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
    from: 'for (const entry of startOrder(startable)) await this.#start(entry)',
    to: 'for (const entry of startable) await this.#start(entry)',
    property: 'sole-provider',
  },
  {
    name: 'a consumer is a cordis dependent of its provider',
    file: HOST,
    from: "    const fiber = this.#root.plugin({\n      name: entry.name,\n      apply",
    to: "    const fiber = this.#root.plugin({\n      name: entry.name,\n      inject: inject.map((key) => key.name),\n      apply",
    property: 'shutdown',
  },
  {
    name: 'skip the missing-service check before apply',
    file: HOST,
    from: 'const missing = inject.find((key) => this.#root.get(key.name) === undefined)',
    to: 'const missing = inject.find((key) => key.name === "")',
    property: 'blame',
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
    name: 'keep the slot entries of a plugin whose apply timed out',
    file: HOST,
    from: '    this.#slots.removePlugin(plugin)\n',
    to: '',
    property: 'rollback',
  },
  {
    name: "a timeout drops every plugin's slot entries",
    file: 'packages/plugin-host/src/slots.ts',
    from: 'this.#entries = this.#entries.filter((e) => e.plugin !== plugin)',
    to: 'this.#entries = this.#entries.filter((e) => e.plugin === "")',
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
