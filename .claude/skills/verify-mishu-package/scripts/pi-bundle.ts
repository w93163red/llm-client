import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { client, methods, ndJsonStream, RequestError } from '@agentclientprotocol/sdk'
import { buildServer } from '../../../../scripts/package/package.ts'

// Builds the server folder of a package the way `npm run package` does (the same function), and runs the bundled Pi agent from it with the Node that is running this script and no other install. The build needs the network: it installs the Pi SDK for the target from the npm registry, with a scratch npm cache.
// With a Pi setup in the folder MISHU_PI_CONFIG_FROM (default ~/.pi/agent), the agent also answers a real turn on its models.
const REPO = resolve(import.meta.dirname, '..', '..', '..', '..')
const evidence = process.argv[2]
if (evidence === undefined) throw new Error('usage: pi-bundle.ts <evidence-dir>')
mkdirSync(evidence, { recursive: true })

const scratch = mkdtempSync(join(tmpdir(), 'mishu-pi-bundle-'))
process.env['npm_config_cache'] = join(scratch, 'npm-cache')
const resources = join(scratch, 'resources')
mkdirSync(resources)
await buildServer(resources, process.platform === 'darwin' ? 'darwin' : 'linux', process.arch === 'arm64' ? 'arm64' : 'x64', join(scratch, 'cache'))

const lines: string[] = []
let failed = 0
function check(what: string, passed: boolean): void {
  lines.push(`${passed ? 'PASS' : 'FAIL'} ${what}`)
  if (!passed) failed += 1
}

const server = join(resources, 'server')
const sdk = JSON.parse(readFileSync(join(server, 'node_modules', '@earendil-works', 'pi-coding-agent', 'package.json'), 'utf8')) as { version: string }
check('server/pi-agent.mjs sits next to server/main.mjs', existsSync(join(server, 'pi-agent.mjs')) && existsSync(join(server, 'main.mjs')))
check('the Pi SDK is installed in server/node_modules at the pinned version', sdk.version === '1.6.1')
check('no file of the agent bundle names the checkout', existsSync(join(server, 'pi-agent.mjs')) && !readFileSync(join(server, 'pi-agent.mjs'), 'utf8').includes(REPO))

const agentDir = join(scratch, 'home', '.pi', 'agent')
mkdirSync(agentDir, { recursive: true })
const configFrom = process.env['MISHU_PI_CONFIG_FROM'] ?? join(homedir(), '.pi', 'agent')
const haveConfig = ['models.json', 'settings.json'].every((name) => existsSync(join(configFrom, name)))
if (haveConfig) for (const name of ['models.json', 'settings.json']) copyFileSync(join(configFrom, name), join(agentDir, name))

if (!existsSync(join(server, 'pi-agent.mjs'))) {
  console.log(lines.join('\n'))
  rmSync(scratch, { recursive: true, force: true })
  process.exit(1)
}
const child = spawn(process.execPath, [join(server, 'pi-agent.mjs')], { stdio: ['pipe', 'pipe', 'inherit'], cwd: scratch, env: { PATH: '/usr/bin:/bin', HOME: join(scratch, 'home'), PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: '1' } })
const text: string[] = []
const connection = client({ name: 'pi-bundle' })
  .onNotification(methods.client.session.update, ({ params }) => {
    if (params.update.sessionUpdate === 'agent_message_chunk' && params.update.content.type === 'text') text.push(params.update.content.text)
  })
  .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)))
try {
  const init = await connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
  check('the bundled agent answers initialize: load, images and HTTP MCP', init.agentCapabilities?.loadSession === true && init.agentCapabilities.mcpCapabilities?.http === true && init.agentCapabilities.promptCapabilities?.image === true)
  const work = join(scratch, 'work')
  mkdirSync(work)
  if (haveConfig) {
    const created = await connection.agent.request(methods.agent.session.new, { cwd: work, mcpServers: [] })
    const answer = await connection.agent.request(methods.agent.session.prompt, { sessionId: created.sessionId, prompt: [{ type: 'text', text: 'Reply with the single word pong.' }] })
    check('a real turn on the models of the Pi setup ends end_turn with pong, from the bundle', answer.stopReason === 'end_turn' && text.join('').toLowerCase().includes('pong'))
  } else {
    const error = await connection.agent.request(methods.agent.session.new, { cwd: work, mcpServers: [] }).then(
      () => undefined,
      (e: unknown) => e,
    )
    check('with no Pi setup, session/new fails with the login message, from the bundle', error instanceof RequestError && error.code === -32000 && error.message.includes('/login'))
  }
} finally {
  child.kill()
  rmSync(scratch, { recursive: true, force: true })
}
writeFileSync(join(evidence, 'pi-bundle-summary.txt'), `${lines.join('\n')}\n`)
console.log(lines.join('\n'))
console.log(`== result: ${String(failed)} failed`)
process.exit(failed === 0 ? 0 : 1)
