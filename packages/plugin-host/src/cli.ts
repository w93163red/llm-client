import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Grants } from '@mishu/protocol'
import { inspectPlugins } from './inspect.ts'

const USAGE = `usage: inspect [--safe-mode] [--caps <grants.json>] [--apply-timeout-ms <n>] <plugin-dir>...

Parses each plugin folder, boots a PluginHost with the ones that load, and prints a JSON report.
Relative paths resolve against the directory npm was invoked from.`

async function main(argv: readonly string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      'safe-mode': { type: 'boolean' },
      caps: { type: 'string' },
      'apply-timeout-ms': { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  if (values.help === true || positionals.length === 0) {
    process.stderr.write(`${USAGE}\n`)
    return values.help === true ? 0 : 2
  }
  const base = process.env['INIT_CWD'] ?? process.cwd()
  const timeout = values['apply-timeout-ms']
  if (timeout !== undefined && !/^[1-9]\d*$/.test(timeout)) {
    process.stderr.write(`--apply-timeout-ms must be a positive integer, got "${timeout}"\n`)
    return 2
  }
  const caps = values.caps === undefined ? undefined : Grants.parse(JSON.parse(await readFile(resolve(base, values.caps), 'utf8')))
  const report = await inspectPlugins({
    dirs: positionals.map((dir) => resolve(base, dir)),
    safeMode: values['safe-mode'] === true,
    ...(caps === undefined ? {} : { caps }),
    ...(timeout === undefined ? {} : { applyTimeoutMs: Number(timeout) }),
  })
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  return 0
}

process.exitCode = await main(process.argv.slice(2))
