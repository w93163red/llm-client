import { Plus, Puzzle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode, SyntheticEvent } from 'react'
import { messageOf } from '@mishu/protocol'
import type { PluginView, ServerInfo } from '@mishu/protocol'
import { ApiRequestError } from '../api/client.ts'
import { cx } from '../lib/cx.ts'
import { useApi } from '../state/api-context.tsx'
import { usePluginsLive } from '../state/usePluginsLive.ts'
import { Switch } from './settings/Controls.tsx'
import styles from './PluginsPage.module.css'

const STATE_LABEL: Readonly<Record<PluginView['state'], string>> = {
  installed: 'Installed',
  starting: 'Starting',
  active: 'Running',
  stopping: 'Stopping',
  failed: 'Failed',
  disabled: 'Disabled',
}

const DISABLED_WHY: Readonly<Record<NonNullable<PluginView['disabledReason']>, string>> = {
  user: 'Turned off by you.',
  'safe-mode': 'Mishu is in safe mode, so only core plugins run.',
  'config-unreadable': 'plugins.json cannot be read, so this plugin stays off until it is fixed.',
}

type Confirm = { readonly kind: 'disable' | 'remove' | 'enable' | 'retry'; readonly plugin: PluginView; readonly dependents: readonly string[] }

const RESTART_GIVE_UP_MS = 60_000
const MANUAL_RESTART = 'Mishu is not running inside the desktop app, so it cannot restart itself. Stop the server where it runs (Ctrl+C in its terminal) and start it again. Start it with MISHU_SAFE_MODE=1 to run in safe mode.'

const HUNG_WHY = 'An earlier start of this plugin never finished. It may still hold ports or files, and a new start runs a second copy next to it.'

function Names({ label, names }: { label: string; names: readonly string[] }) {
  if (names.length === 0) return null
  return (
    <span className={styles['services']}>
      {label} {names.map((name) => <code key={name}>{name}</code>)}
    </span>
  )
}

function RestartControl({ server, disabled, onAsk }: { server: ServerInfo; disabled: boolean; onAsk: () => void }) {
  if (server.restart === 'manual') return <span className={styles['desc']} data-testid="restart-manual">{MANUAL_RESTART}</span>
  return <button type="button" className={styles['btn']} data-testid="restart-server" disabled={disabled} onClick={onAsk}>Restart server</button>
}

function Row({ plugin, busy, safeMode, restart, onToggle, onRetry, onRemove }: { plugin: PluginView; busy: boolean; safeMode: boolean; restart: ReactNode; onToggle: (on: boolean) => void; onRetry: () => void; onRemove: () => void }) {
  const locked = plugin.essential || busy || safeMode || plugin.state === 'starting' || plugin.state === 'stopping' || plugin.disabledReason === 'config-unreadable'
  return (
    <li className={styles['row']} data-testid="plugin-row" data-plugin={plugin.name} data-state={plugin.state}>
      <div className={styles['main']}>
        <div className={styles['line']}>
          <span className={styles['name']}>{plugin.name}</span>
          {plugin.essential && <span className={cx(styles['tag'], styles['core'])} data-testid="plugin-core">Core</span>}
          <span className={styles['tag']}>{plugin.source === 'local' ? 'Local' : 'Built in'}</span>
          {plugin.version !== undefined && <span className={styles['version']}>v{plugin.version}</span>}
          <span className={cx(styles['state'], styles[plugin.state])} data-testid="plugin-state">{STATE_LABEL[plugin.state]}</span>
        </div>
        {plugin.description !== undefined && <div className={styles['desc']}>{plugin.description}</div>}
        {plugin.path !== undefined && <div className={styles['path']} data-testid="plugin-path">{plugin.path}</div>}
        <div className={styles['meta']}>
          <Names label="Provides" names={plugin.provides} />
          <Names label="Needs" names={plugin.injects} />
          {plugin.grants !== undefined && <span className={styles['services']}>Grants <code>{Object.keys(plugin.grants).join(', ')}</code></span>}
        </div>
        {plugin.state === 'failed' && plugin.error !== undefined && (
          <div className={styles['error']} data-testid="plugin-error">
            <code>{plugin.error.code}</code> {plugin.error.message}
          </div>
        )}
        {plugin.hungAttempts > 0 && (
          <div className={styles['error']} data-testid="plugin-hung">
            <div>{HUNG_WHY}</div>
            {restart}
          </div>
        )}
        {plugin.state === 'disabled' && plugin.disabledReason !== undefined && <div className={styles['desc']}>{DISABLED_WHY[plugin.disabledReason]}</div>}
        {plugin.essential && <div className={styles['desc']}>Core plugin. Mishu cannot run without it, so it cannot be turned off.</div>}
      </div>
      <div className={styles['actions']}>
        {plugin.state === 'failed' && (
          <button type="button" className={styles['btn']} data-testid="plugin-retry" disabled={busy} onClick={onRetry}>Retry</button>
        )}
        {plugin.source === 'local' && (
          <button type="button" className={styles['btn']} data-testid="plugin-uninstall" disabled={busy} onClick={onRemove}>Uninstall</button>
        )}
        <Switch checked={plugin.state !== 'disabled'} label={`${plugin.name} enabled`} disabled={locked} onChange={onToggle} />
      </div>
    </li>
  )
}

function ConfirmDialog({ confirm, busy, onCancel, onConfirm }: { confirm: Confirm; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const { plugin, dependents, kind } = confirm
  const restarting = kind === 'enable' || kind === 'retry'
  const title = kind === 'disable' ? `Disable ${plugin.name}?` : kind === 'remove' ? `Uninstall ${plugin.name}?` : `Start ${plugin.name} again?`
  return (
    <div className={styles['mask']}>
      <div className={styles['dialog']} role="dialog" aria-modal="true" aria-label={title} data-testid={`confirm-${kind}`}>
        <h2 className={styles['dialogTitle']}>{title}</h2>
        {restarting && <p className={styles['desc']} data-testid="hung-warning">{HUNG_WHY}</p>}
        {kind === 'remove' && <p className={styles['desc']}>Mishu forgets the folder <code>{plugin.path}</code>. The folder itself is not deleted.</p>}
        {dependents.length > 0 && (
          <>
            <p className={styles['desc']}>These plugins need {plugin.name} and will stop:</p>
            <ul className={styles['dependents']}>
              {dependents.map((name) => <li key={name} data-testid="dependent">{name}</li>)}
            </ul>
            <p className={styles['desc']}>They stay failed until {plugin.name} is back.</p>
          </>
        )}
        <div className={styles['dialogActions']}>
          <button type="button" className={styles['btn']} onClick={onCancel}>Cancel</button>
          <button type="button" className={cx(styles['btn'], styles['primary'])} data-testid="confirm-ok" disabled={busy} onClick={onConfirm}>
            {restarting ? 'Start anyway' : kind === 'disable' ? 'Disable' : 'Uninstall'}
            {dependents.length > 0 && ` and stop ${String(dependents.length)}`}
          </button>
        </div>
      </div>
    </div>
  )
}

function RestartDialog({ safeMode, busy, onCancel, onConfirm }: { safeMode: boolean; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <div className={styles['mask']}>
      <div className={styles['dialog']} role="dialog" aria-modal="true" aria-label="Restart the server?" data-testid="confirm-restart">
        <h2 className={styles['dialogTitle']}>Restart the server?</h2>
        <p className={styles['desc']}>Mishu stops the server and starts it again. Agent turns that are running stop, every plugin starts from scratch, and a plugin that held a port or a file lets go of it. Your sessions and saved choices stay.</p>
        {safeMode && <p className={styles['desc']}>Mishu is in safe mode, so it restarts in safe mode.</p>}
        <div className={styles['dialogActions']}>
          <button type="button" className={styles['btn']} onClick={onCancel}>Cancel</button>
          <button type="button" className={cx(styles['btn'], styles['primary'])} data-testid="confirm-ok" disabled={busy} onClick={onConfirm}>Restart server</button>
        </div>
      </div>
    </div>
  )
}

function AddForm({ onAdd, busy }: { onAdd: (path: string) => Promise<boolean>; busy: boolean }) {
  const [path, setPath] = useState('')
  const submit = (event: SyntheticEvent) => {
    event.preventDefault()
    void onAdd(path.trim()).then((added) => { if (added) setPath('') })
  }
  return (
    <form className={styles['add']} onSubmit={submit} data-testid="add-plugin">
      <input
        className={styles['input']}
        aria-label="Plugin folder path"
        placeholder="/Users/you/dev/my-plugin"
        value={path}
        onChange={(event) => { setPath(event.target.value) }}
      />
      <button type="submit" className={cx(styles['btn'], styles['primary'])} disabled={busy || path.trim() === ''}>Add</button>
      <p className={styles['warn']}>The plugin runs inside the Mishu server with the same access you have. Add only folders you trust. Mishu keeps the path and never copies or deletes the folder.</p>
    </form>
  )
}

export function PluginsPage() {
  const { plugins } = useApi()
  const { value, problem: streamProblem } = usePluginsLive(plugins)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [adding, setAdding] = useState(false)
  const [askRestart, setAskRestart] = useState(false)
  const [restarting, setRestarting] = useState<string | null>(null)
  const [gaveUp, setGaveUp] = useState(false)

  const serverId = value?.server.id
  useEffect(() => {
    if (restarting === null) return undefined
    if (serverId !== undefined && serverId !== restarting) {
      setRestarting(null)
      return undefined
    }
    const timer = setTimeout(() => {
      setRestarting(null)
      setGaveUp(true)
    }, RESTART_GIVE_UP_MS)
    return () => { clearTimeout(timer) }
  }, [restarting, serverId])

  const run = useCallback(async (name: string, task: () => Promise<unknown>, refusal?: (error: ApiRequestError) => boolean): Promise<boolean> => {
    setProblem(null)
    setBusy(name)
    try {
      await task()
      return true
    } catch (error) {
      if (!(error instanceof ApiRequestError && refusal?.(error) === true)) setProblem(messageOf(error))
      return false
    } finally {
      setBusy(null)
    }
  }, [])

  const disable = (plugin: PluginView, cascade: boolean) =>
    run(plugin.name, () => plugins.disable(plugin.name, cascade), (error) => {
      if (error.dependents.length === 0) return false
      setConfirm({ kind: 'disable', plugin, dependents: error.dependents })
      return true
    })

  const start = (plugin: PluginView, verb: 'enable' | 'retry', confirmHung: boolean) =>
    run(plugin.name, () => plugins[verb](plugin.name, confirmHung), (error) => {
      if (error.code !== 'hung-attempt') return false
      setConfirm({ kind: verb, plugin, dependents: [] })
      return true
    })

  const begin = (plugin: PluginView, verb: 'enable' | 'retry') => {
    if (plugin.hungAttempts > 0) setConfirm({ kind: verb, plugin, dependents: [] })
    else void start(plugin, verb, false)
  }

  const toggle = (plugin: PluginView, on: boolean) => {
    if (on) begin(plugin, 'enable')
    else if (plugin.dependents.length > 0) setConfirm({ kind: 'disable', plugin, dependents: plugin.dependents })
    else void disable(plugin, false)
  }

  const confirmed = async () => {
    if (confirm === null) return
    const { kind, plugin } = confirm
    const ok = kind === 'enable' || kind === 'retry' ? await start(plugin, kind, true) : kind === 'disable' ? await disable(plugin, true) : await run(plugin.name, () => plugins.remove(plugin.name, true))
    if (ok) setConfirm(null)
  }

  const restartServer = async () => {
    if (value === null) return
    const from = value.server.id
    setGaveUp(false)
    const ok = await run('restart', () => plugins.restartServer(value.safeMode))
    setAskRestart(false)
    if (ok) setRestarting(from)
  }

  const restartControl = (server: ServerInfo) => <RestartControl server={server} disabled={busy !== null || restarting !== null} onAsk={() => { setAskRestart(true) }} />
  const list = value?.plugins ?? []
  return (
    <div className={styles['page']} data-testid="plugins-page" data-server={value?.server.id}>
      <div className={cx(styles['body'], 'scroll')}>
        <div className={styles['head']}>
          <h1 className={styles['title']}><Puzzle aria-hidden /> Plugins</h1>
          <button type="button" className={styles['btn']} data-testid="add-plugin-toggle" aria-expanded={adding} onClick={() => { setAdding(!adding) }}>
            <Plus aria-hidden /> Add local folder
          </button>
        </div>
        <p className={styles['lead']}>Everything Mishu can do beyond the core comes from a plugin. Turning one off stops it at once and is remembered across restarts.</p>
        {adding && <AddForm busy={busy !== null} onAdd={(path) => run('add', () => plugins.add(path)).then((added) => { if (added) setAdding(false); return added })} />}
        {value?.safeMode === true && (
          <div className={styles['notice']} role="status" data-testid="safe-mode-banner">
            <span>
              Safe mode. Only core plugins are running and your saved choices are unchanged.
              {value.server.startCrashes !== undefined && <span data-testid="start-crashes"> The server stopped {String(value.server.startCrashes)} times while it was starting, so the desktop app started it in safe mode.</span>}
            </span>
            <span className={styles['noticeActions']}>
              {restartControl(value.server)}
              <button type="button" className={styles['btn']} data-testid="safe-mode-leave" disabled={busy !== null} onClick={() => { void run('safe-mode', () => plugins.setSafeMode(false)) }}>Restart normally</button>
            </span>
          </div>
        )}
        {value?.crashLoop !== undefined && (
          <div className={styles['notice']} role="alert" data-testid="crash-loop-banner">
            <span>Mishu stopped without closing {String(value.crashLoop.count)} times in the last {String(value.crashLoop.windowSeconds / 60)} minutes. A plugin may be the cause.</span>
            <button type="button" className={cx(styles['btn'], styles['primary'])} data-testid="safe-mode-enter" disabled={busy !== null} onClick={() => { void run('safe-mode', () => plugins.setSafeMode(true)) }}>Start in safe mode</button>
          </div>
        )}
        {value?.configError !== undefined && (
          <div className={styles['banner']} role="alert" data-testid="plugins-config-error">
            plugins.json cannot be read ({value.configError}). Only core plugins run. Fix or delete the file, then restart Mishu.
          </div>
        )}
        {value?.warnings.map((warning) => <div key={warning} className={styles['banner']}>{warning}</div>)}
        {restarting !== null && <div className={styles['notice']} role="status" data-testid="restarting">Restarting the server. This page reconnects by itself.</div>}
        {gaveUp && <div className={styles['banner']} role="alert" data-testid="restart-gave-up">The server has not come back after a minute. Look at server.log in the Mishu data folder, or quit Mishu and open it again.</div>}
        {problem !== null && <div className={styles['banner']} role="alert" data-testid="plugins-error">{problem}</div>}
        {streamProblem !== null && restarting === null && <div className={styles['banner']} role="alert" data-testid="plugins-stream-problem">{streamProblem}</div>}
        {value === null && streamProblem === null ? (
          <div className={styles['empty']}>Loading plugins</div>
        ) : (
          <ul className={styles['list']} aria-label="Plugins">
            {list.map((plugin) => (
              <Row
                key={plugin.name}
                plugin={plugin}
                busy={busy === plugin.name}
                safeMode={value?.safeMode === true}
                restart={value === null ? null : restartControl(value.server)}
                onToggle={(on) => { toggle(plugin, on) }}
                onRetry={() => { begin(plugin, 'retry') }}
                onRemove={() => { setConfirm({ kind: 'remove', plugin, dependents: plugin.dependents }) }}
              />
            ))}
          </ul>
        )}
      </div>
      {askRestart && <RestartDialog safeMode={value?.safeMode === true} busy={busy !== null} onCancel={() => { setAskRestart(false) }} onConfirm={() => void restartServer()} />}
      {confirm !== null && <ConfirmDialog confirm={confirm} busy={busy !== null} onCancel={() => { setConfirm(null) }} onConfirm={() => void confirmed()} />}
    </div>
  )
}
