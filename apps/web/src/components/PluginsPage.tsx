import { Plus, Puzzle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode, SyntheticEvent } from 'react'
import { messageOf } from '@mishu/protocol'
import type { PluginView, ServerInfo } from '@mishu/protocol'
import { ApiRequestError } from '../api/client.ts'
import { cn } from '../lib/utils.ts'
import { useApi } from '../state/api-context.tsx'
import { usePluginsLive } from '../state/usePluginsLive.ts'
import { Button, Input } from './Fields.tsx'
import { Switch } from './settings/Controls.tsx'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from './ui/alert-dialog.tsx'
import { Alert } from './ui/alert.tsx'
import { Badge } from './ui/badge.tsx'
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from './ui/item.tsx'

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

const STATE_TONE: Readonly<Record<PluginView['state'], string>> = {
  installed: 'text-(--warn-label)',
  starting: 'text-(--warn-label)',
  active: 'text-(--success-label)',
  stopping: 'text-(--warn-label)',
  failed: 'text-destructive',
  disabled: 'text-muted-foreground',
}

const DESC = 'line-clamp-none text-xs/[18px] [&_code]:rounded-(--r-xs) [&_code]:bg-muted [&_code]:px-1 [&_code]:py-px [&_code]:font-mono [&_code]:text-[11px]/none [&_code]:text-muted-foreground'
const INLINE_ERROR = 'mt-1 rounded-(--r-md) bg-destructive/10 px-2.5 py-1.5 text-xs/[18px] text-destructive [overflow-wrap:anywhere]'
const BANNER = 'mt-3 max-w-[760px] px-3 py-2 text-[13px]/5'
const NOTICE = `${BANNER} flex items-center justify-between gap-3 bg-muted`

function Names({ label, names }: { label: string; names: readonly string[] }) {
  if (names.length === 0) return null
  return (
    <span className="inline-flex flex-wrap items-center gap-1 [&_code]:rounded-(--r-xs) [&_code]:bg-muted [&_code]:px-[5px] [&_code]:py-px [&_code]:font-mono [&_code]:text-[11px]/none [&_code]:text-muted-foreground">
      {label} {names.map((name) => <code key={name}>{name}</code>)}
    </span>
  )
}

function RestartControl({ server, disabled, onAsk }: { server: ServerInfo; disabled: boolean; onAsk: () => void }) {
  if (server.restart === 'manual') return <span className={DESC} data-testid="restart-manual">{MANUAL_RESTART}</span>
  return <Button data-testid="restart-server" disabled={disabled} onClick={onAsk}>Restart server</Button>
}

function Row({ plugin, busy, safeMode, restart, onToggle, onRetry, onRemove }: { plugin: PluginView; busy: boolean; safeMode: boolean; restart: ReactNode; onToggle: (on: boolean) => void; onRetry: () => void; onRemove: () => void }) {
  const locked = plugin.essential || busy || safeMode || plugin.state === 'starting' || plugin.state === 'stopping' || plugin.disabledReason === 'config-unreadable'
  return (
    <Item
      render={<li />}
      className="flex-nowrap items-start gap-4 rounded-(--r-xl) border-0 bg-card px-4 py-3.5 text-foreground shadow-[inset_0_0_0_var(--hairline)_var(--border-l4)]"
      data-testid="plugin-row"
      data-plugin={plugin.name}
      data-state={plugin.state}
    >
      <ItemContent className="min-w-0 flex-1 gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <ItemTitle className="text-sm/[22px]">{plugin.name}</ItemTitle>
          {plugin.essential && <Badge className="bg-(--business-tertiary) text-(--business)" data-testid="plugin-core">Core</Badge>}
          <Badge variant="secondary" className="text-muted-foreground">{plugin.source === 'local' ? 'Local' : 'Built in'}</Badge>
          {plugin.version !== undefined && <span className="font-mono text-xs/[18px] text-muted-foreground">v{plugin.version}</span>}
          <span className={cn('text-xs/[18px] font-medium', STATE_TONE[plugin.state])} data-testid="plugin-state">{STATE_LABEL[plugin.state]}</span>
        </div>
        {plugin.description !== undefined && <ItemDescription className={DESC}>{plugin.description}</ItemDescription>}
        {plugin.path !== undefined && <div className="font-mono text-xs/[18px] text-muted-foreground [overflow-wrap:anywhere]" data-testid="plugin-path">{plugin.path}</div>}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs/[18px] text-muted-foreground">
          <Names label="Provides" names={plugin.provides} />
          <Names label="Needs" names={plugin.injects} />
          {plugin.grants !== undefined && <span className="inline-flex flex-wrap items-center gap-1 [&_code]:rounded-(--r-xs) [&_code]:bg-muted [&_code]:px-[5px] [&_code]:py-px [&_code]:font-mono [&_code]:text-[11px]/none [&_code]:text-muted-foreground">Grants <code>{Object.keys(plugin.grants).join(', ')}</code></span>}
        </div>
        {plugin.state === 'failed' && plugin.error !== undefined && (
          <div className={cn(INLINE_ERROR, '[&_code]:font-mono [&_code]:text-[11px]/none')} data-testid="plugin-error">
            <code>{plugin.error.code}</code> {plugin.error.message}
          </div>
        )}
        {plugin.hungAttempts > 0 && (
          <div className={INLINE_ERROR} data-testid="plugin-hung">
            <div>{HUNG_WHY}</div>
            {restart}
          </div>
        )}
        {plugin.state === 'disabled' && plugin.disabledReason !== undefined && <ItemDescription className={DESC}>{DISABLED_WHY[plugin.disabledReason]}</ItemDescription>}
        {plugin.essential && <ItemDescription className={DESC}>Core plugin. Mishu cannot run without it, so it cannot be turned off.</ItemDescription>}
      </ItemContent>
      <ItemActions className="flex-none">
        {plugin.state === 'failed' && (
          <Button data-testid="plugin-retry" disabled={busy} onClick={onRetry}>Retry</Button>
        )}
        {plugin.source === 'local' && (
          <Button data-testid="plugin-uninstall" disabled={busy} onClick={onRemove}>Uninstall</Button>
        )}
        <Switch checked={plugin.state !== 'disabled'} label={`${plugin.name} enabled`} disabled={locked} onChange={onToggle} />
      </ItemActions>
    </Item>
  )
}

function ConfirmDialog({ confirm, busy, onCancel, onConfirm }: { confirm: Confirm | null; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <AlertDialog open={confirm !== null} onOpenChange={(open) => { if (!open) onCancel() }}>
      {confirm !== null && <ConfirmContent confirm={confirm} busy={busy} onConfirm={onConfirm} />}
    </AlertDialog>
  )
}

function ConfirmContent({ confirm, busy, onConfirm }: { confirm: Confirm; busy: boolean; onConfirm: () => void }) {
  const { plugin, dependents, kind } = confirm
  const restarting = kind === 'enable' || kind === 'retry'
  const title = kind === 'disable' ? `Disable ${plugin.name}?` : kind === 'remove' ? `Uninstall ${plugin.name}?` : `Start ${plugin.name} again?`
  return (
    <AlertDialogContent data-testid={`confirm-${kind}`}>
      <AlertDialogHeader>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        {restarting && <AlertDialogDescription data-testid="hung-warning">{HUNG_WHY}</AlertDialogDescription>}
        {kind === 'remove' && <AlertDialogDescription>Mishu forgets the folder <code className="font-mono text-xs">{plugin.path}</code>. The folder itself is not deleted.</AlertDialogDescription>}
      </AlertDialogHeader>
      {dependents.length > 0 && (
        <div className="flex flex-col gap-2 text-sm text-muted-foreground">
          <p className="m-0">These plugins need {plugin.name} and will stop:</p>
          <ul className="m-0 list-disc pl-5 font-mono text-xs/5 text-foreground">
            {dependents.map((name) => <li key={name} data-testid="dependent">{name}</li>)}
          </ul>
          <p className="m-0">They stay failed until {plugin.name} is back.</p>
        </div>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel size="sm" className="rounded-(--r-sm) px-2.5 text-xs font-medium">Cancel</AlertDialogCancel>
        <Button tone="primary" data-testid="confirm-ok" disabled={busy} onClick={onConfirm}>
          {restarting ? 'Start anyway' : kind === 'disable' ? 'Disable' : 'Uninstall'}
          {dependents.length > 0 && ` and stop ${String(dependents.length)}`}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}

function RestartDialog({ open, safeMode, busy, onCancel, onConfirm }: { open: boolean; safeMode: boolean; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next) onCancel() }}>
      <AlertDialogContent data-testid="confirm-restart">
        <AlertDialogHeader>
          <AlertDialogTitle>Restart the server?</AlertDialogTitle>
          <AlertDialogDescription>Mishu stops the server and starts it again. Agent turns that are running stop, every plugin starts from scratch, and a plugin that held a port or a file lets go of it. Your sessions and saved choices stay.</AlertDialogDescription>
          {safeMode && <AlertDialogDescription>Mishu is in safe mode, so it restarts in safe mode.</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="sm" className="rounded-(--r-sm) px-2.5 text-xs font-medium">Cancel</AlertDialogCancel>
          <Button tone="primary" data-testid="confirm-ok" disabled={busy} onClick={onConfirm}>Restart server</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function AddForm({ onAdd, busy }: { onAdd: (path: string) => Promise<boolean>; busy: boolean }) {
  const [path, setPath] = useState('')
  const submit = (event: SyntheticEvent) => {
    event.preventDefault()
    void onAdd(path.trim()).then((added) => { if (added) setPath('') })
  }
  return (
    <form className="mt-4 flex max-w-[760px] flex-wrap items-center gap-2" onSubmit={submit} data-testid="add-plugin">
      <Input
        className="min-w-60 flex-1 font-mono text-xs/5 md:text-xs/5"
        aria-label="Plugin folder path"
        placeholder="/Users/you/dev/my-plugin"
        value={path}
        onChange={(event) => { setPath(event.target.value) }}
      />
      <Button type="submit" tone="primary" disabled={busy || path.trim() === ''}>Add</Button>
      <p className="m-0 basis-full text-xs/[18px] text-(--warn-label)">The plugin runs inside the Mishu server with the same access you have. Add only folders you trust. Mishu keeps the path and never copies or deletes the folder.</p>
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
    <div className="relative flex min-h-0 flex-1 flex-col bg-background" data-testid="plugins-page" data-server={value?.server.id}>
      <div className="scroll min-h-0 flex-1 overflow-auto px-8 pt-14 pb-8">
        <div className="flex max-w-[760px] items-center justify-between gap-4">
          <h1 className="m-0 flex items-center gap-2 text-lg/[26px] font-medium [&_svg]:size-[18px] [&_svg]:text-muted-foreground"><Puzzle aria-hidden /> Plugins</h1>
          <Button data-testid="add-plugin-toggle" aria-expanded={adding} className="[&_svg]:size-3.5" onClick={() => { setAdding(!adding) }}>
            <Plus aria-hidden /> Add local folder
          </Button>
        </div>
        <p className="mt-1 mb-0 max-w-[560px] text-[13px]/5 text-muted-foreground">Everything Mishu can do beyond the core comes from a plugin. Turning one off stops it at once and is remembered across restarts.</p>
        {adding && <AddForm busy={busy !== null} onAdd={(path) => run('add', () => plugins.add(path)).then((added) => { if (added) setAdding(false); return added })} />}
        {value?.safeMode === true && (
          <Alert role="status" className={NOTICE} data-testid="safe-mode-banner">
            <span>
              Safe mode. Only core plugins are running and your saved choices are unchanged.
              {value.server.startCrashes !== undefined && <span data-testid="start-crashes"> The server stopped {String(value.server.startCrashes)} times while it was starting, so the desktop app started it in safe mode.</span>}
            </span>
            <span className="flex flex-none items-center gap-2">
              {restartControl(value.server)}
              <Button data-testid="safe-mode-leave" disabled={busy !== null} onClick={() => { void run('safe-mode', () => plugins.setSafeMode(false)) }}>Restart normally</Button>
            </span>
          </Alert>
        )}
        {value?.crashLoop !== undefined && (
          <Alert className={NOTICE} data-testid="crash-loop-banner">
            <span>Mishu stopped without closing {String(value.crashLoop.count)} times in the last {String(value.crashLoop.windowSeconds / 60)} minutes. A plugin may be the cause.</span>
            <Button tone="primary" data-testid="safe-mode-enter" disabled={busy !== null} onClick={() => { void run('safe-mode', () => plugins.setSafeMode(true)) }}>Start in safe mode</Button>
          </Alert>
        )}
        {value?.configError !== undefined && (
          <Alert variant="destructive" className={BANNER} data-testid="plugins-config-error">
            plugins.json cannot be read ({value.configError}). Only core plugins run. Fix or delete the file, then restart Mishu.
          </Alert>
        )}
        {value?.warnings.map((warning) => <Alert key={warning} variant="destructive" className={BANNER}>{warning}</Alert>)}
        {restarting !== null && <Alert role="status" className={NOTICE} data-testid="restarting">Restarting the server. This page reconnects by itself.</Alert>}
        {gaveUp && <Alert variant="destructive" className={BANNER} data-testid="restart-gave-up">The server has not come back after a minute. Look at server.log in the Mishu data folder, or quit Mishu and open it again.</Alert>}
        {problem !== null && <Alert variant="destructive" className={BANNER} data-testid="plugins-error">{problem}</Alert>}
        {streamProblem !== null && restarting === null && <Alert variant="destructive" className={BANNER} data-testid="plugins-stream-problem">{streamProblem}</Alert>}
        {value === null && streamProblem === null ? (
          <div className="py-6 text-[13px] text-muted-foreground">Loading plugins</div>
        ) : (
          <ul className="m-0 mt-4 flex max-w-[760px] list-none flex-col gap-2 p-0" aria-label="Plugins">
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
      <RestartDialog open={askRestart} safeMode={value?.safeMode === true} busy={busy !== null} onCancel={() => { setAskRestart(false) }} onConfirm={() => void restartServer()} />
      <ConfirmDialog confirm={confirm} busy={busy !== null} onCancel={() => { setConfirm(null) }} onConfirm={() => void confirmed()} />
    </div>
  )
}
