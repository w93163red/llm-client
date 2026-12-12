import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak } from '../../../../scripts/verify/breaks.ts'

interface Break extends BaseBreak {
  readonly property: string
}

const HOST = 'packages/plugin-host/src/host.ts'
const SLOTS = 'packages/plugin-host/src/slots.ts'

const BREAKS: readonly Break[] = [
  {
    name: 'start in registry order, not dependency order',
    file: HOST,
    from: 'const next = this.#nextToStart(rest)',
    to: 'const next = rest[0] as Entry',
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
    from: "if (entry.status.state === 'active') await attempt?.fiber?.dispose()",
    to: "if (entry.status.state === 'active' && attempt === null) await attempt?.fiber?.dispose()",
    property: 'teardown',
  },
  {
    name: 'safe mode starts non-essential plugins',
    file: HOST,
    from: "return this.#safeMode ? 'safe-mode' : null",
    to: 'return null',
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
    from: 'for (const teardown of [...attempt.teardowns].reverse()) {',
    to: 'for (const teardown of [...attempt.teardowns].reverse().filter(() => false)) {',
    property: 'effects',
  },
  {
    name: 'a failed plugin keeps its slot entries and services',
    file: HOST,
    from: 'for (const teardown of [...attempt.teardowns].reverse()) {',
    to: 'for (const teardown of [...attempt.teardowns].reverse().filter(() => false)) {',
    property: 'rollback',
  },
  {
    name: "a failure tears down every plugin's effects",
    file: HOST,
    from: '    attempt.teardowns.clear()\n',
    to: '    attempt.teardowns.clear()\n    for (const other of this.#entries) if (other !== entry) for (const teardown of other.attempt?.teardowns ?? []) void teardown()\n',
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
    name: 'a removed slot entry reaches no subscriber',
    file: SLOTS,
    from: '      this.#entries = this.#entries.filter((e) => e !== contribution)\n      this.#changed()\n',
    to: '      this.#entries = this.#entries.filter((e) => e !== contribution)\n',
    property: 'notify',
  },
  {
    name: 'subscribers hear of a new slot entry before it is listed',
    file: SLOTS,
    from: '    this.#entries.push(contribution)\n    this.#changed()\n',
    to: '    this.#changed()\n    this.#entries.push(contribution)\n',
    property: 'notify',
  },
  {
    name: 'a slot change does not move the revision',
    file: SLOTS,
    from: 'this.#revision += 1',
    to: 'this.#revision += 0',
    property: 'notify',
  },
  {
    name: "a slot subscriber's throw escapes into the contributing plugin",
    file: SLOTS,
    from: 'this.#report(error)',
    to: 'throw error',
    property: 'rollback',
  },
  {
    name: 'a stopped plugin keeps its slot entries',
    file: HOST,
    from: 'for (const teardown of [...attempt.teardowns].reverse()) {',
    to: 'for (const teardown of [...attempt.teardowns].reverse().filter(() => false)) {',
    property: 'slots',
  },
  {
    name: 'a failed plugin keeps calling the host',
    file: HOST,
    from: 'if (attempt.superseded) throw new Error(`plugin ${name} is no longer running`)',
    to: "if (attempt.superseded && entry.status.state === 'starting') throw new Error(`plugin ${name} is no longer running`)",
    property: 'gate',
  },
  {
    name: 'a provider stops before its dependents',
    file: HOST,
    from: '    for (const dependent of dependents) await this.#stop(dependent)\n',
    to: '',
    property: 'dependency',
  },
  {
    name: 'dependents count only plugins that use the provider directly',
    file: HOST,
    from: 'return providers.length > 0 && providers.every((provider) => gone.has(provider))',
    to: 'return providers.length > 0 && providers.every((provider) => provider === target)',
    property: 'dependency',
  },
  {
    name: 'an essential plugin can be disabled',
    file: HOST,
    from: "if (entry.plugin.essential === true) throw new PluginOpError('essential'",
    to: "if (entry.plugin.essential === undefined) throw new PluginOpError('essential'",
    property: 'outcome',
  },
  {
    name: 'a refused disable stops the dependents first',
    file: HOST,
    from: '    const dependents = this.#dependentsOf(entry)\n    if (dependents.length > 0 && options.cascade !== true) {',
    to: '    const dependents = this.#dependentsOf(entry)\n    if (dependents.length > 0 && options.cascade !== true) {\n      for (const dependent of dependents) await this.#stop(dependent)',
    property: 'outcome',
  },
  {
    name: 'a failed attempt is never retired, so its fiber keeps acting',
    file: HOST,
    from: "    const fiber = this.#retire(entry)\n    // Cordis settles the dispose of a hung apply only when the apply itself ends.",
    to: "    const fiber = entry.attempt?.fiber ?? null\n    // Cordis settles the dispose of a hung apply only when the apply itself ends.",
    property: 'fibers',
  },
  {
    name: 'one retired flag for the plugin, so a late call from an old attempt passes after a retry',
    file: HOST,
    from: '      if (attempt.superseded) throw new Error(`plugin ${name} is no longer running`)',
    to: '      if (entry.attempt === null) throw new Error(`plugin ${name} is no longer running`)',
    property: 'fibers',
  },
  {
    name: 'enable leaves the plugin starting',
    file: HOST,
    from: '    await this.#start(entry)\n    if (options.cascade === true && entry.status.state',
    to: "    this.#set(entry, { name: entry.name, state: 'starting' })\n    if (options.cascade === true && entry.status.state",
    property: 'settle',
  },
  {
    name: 'a disable that cascades leaves the dependents active',
    file: HOST,
    from: "      this.#fail(dependent, { code: 'missing-service'",
    to: "      if (dependent.name === '') this.#fail(dependent, { code: 'missing-service'",
    property: 'settle',
  },
  {
    name: 'a disable takes every active plugin down with it',
    file: HOST,
    from: '    const dependents = this.#dependentsOf(entry)\n    if (dependents.length > 0 && options.cascade',
    to: "    const dependents = this.#started.filter((other) => other !== entry && other.status.state === 'active').reverse()\n    if (dependents.length > 0 && options.cascade",
    property: 'quarantine',
  },
  {
    name: 'a retry that would run a second copy needs no confirmation',
    file: HOST,
    from: 'if (hungCount(entry) > 0 && options.confirmHung !== true) {',
    to: 'if (hungCount(entry) > 99) {',
    property: 'outcome',
  },
  {
    name: 'an unfinished start is forgotten when it is replaced',
    file: HOST,
    from: 'if (attempt?.applying === true) entry.abandoned',
    to: 'if (attempt?.applying === undefined) entry.abandoned',
    property: 'hung',
  },
  {
    name: 'a cascade restarts a dependent that has an unfinished start',
    file: HOST,
    from: "status.error.code === 'missing-service' && hungCount(entry) === 0 &&",
    to: "status.error.code === 'missing-service' &&",
    property: 'hung',
  },
  {
    name: 'leaving safe mode starts a plugin that has an unfinished start',
    file: HOST,
    from: 'await this.#startInOrder(idle)',
    to: 'await this.#startInOrder(held)',
    property: 'hung',
  },
  {
    name: 'entering safe mode leaves non-core plugins running',
    file: HOST,
    from: "if (entry.plugin.essential === true || entry.status.state !== 'active') continue",
    to: 'continue',
    property: 'safe',
  },
  {
    name: 'leaving safe mode also starts what the user turned off',
    file: HOST,
    from: "entry.status.state === 'disabled' && entry.status.reason === 'safe-mode')\n      const hung",
    to: "entry.status.state === 'disabled')\n      const hung",
    property: 'safe',
  },
  {
    name: 'a plugin can be enabled while safe mode holds it',
    file: HOST,
    from: 'if (this.#safeMode && entry.plugin.essential !== true) throw',
    to: 'if (false) throw',
    property: 'outcome',
  },
  {
    name: 'safe mode stops the first plugin before its dependents',
    file: HOST,
    from: 'for (const entry of [...this.#started].reverse()) {\n        if (entry.plugin.essential === true',
    to: 'for (const entry of [...this.#started]) {\n        if (entry.plugin.essential === true',
    property: 'dependency',
  },
  {
    name: 'the start of an apply is not bounded by the timeout',
    file: HOST,
    from: 'const outcome = await this.#bounded(fiber)',
    to: "const outcome: Settled = await Promise.resolve(fiber).then(() => ({ kind: 'ok' as const }), (error: unknown) => ({ kind: 'threw' as const, error }))",
    property: 'drain',
  },
  {
    name: 'a write grant with a looser gate than its cap passes',
    file: 'packages/plugin-host/src/grants.ts',
    from: 'GATE_STRICTNESS[write.gate] >= GATE_STRICTNESS[cap.gate]',
    to: 'GATE_STRICTNESS[write.gate] <= GATE_STRICTNESS[cap.gate]',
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

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => b.property,
  test: (b) => {
    const run = spawnSync('bunx', ['vitest', 'run', '--config', config, '-t', `^[^:]*${b.property}:`], { cwd: root, encoding: 'utf8' })
    const output = `${run.stdout}${run.stderr}`
    return {
      red: run.status !== 0 && output.includes('Property failed'),
      line: /Caused by: (?:Error|AssertionError): (.*)/.exec(output)?.[1] ?? '',
    }
  },
})
