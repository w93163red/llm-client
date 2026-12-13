import { useEffect, useState } from 'react'
import type { AgentId, PaperSettings, PaperSettingsPatch } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import { fetchAgents, fetchSettings, messageOf, saveSettings } from './api.ts'
import { agentName, ROLE_LABELS, roleLabel, stageTitle } from './labels.ts'
import { CARD_FLAT, ERROR } from './look.ts'
import { cx } from './cx.ts'

const PICK = 'flex items-center justify-between gap-4 border-b py-2.5 last:border-b-0'

interface Loaded {
  readonly settings: PaperSettings
  readonly agents: readonly AgentId[]
}

function sections(roles: readonly string[]): { readonly stage: string; readonly roles: string[] }[] {
  const stages = [...new Set(Object.values(ROLE_LABELS).map((role) => role.stage))]
  const grouped = stages.map((stage) => ({ stage, roles: roles.filter((role) => ROLE_LABELS[role]?.stage === stage) }))
  const other = roles.filter((role) => ROLE_LABELS[role] === undefined)
  return [...grouped, { stage: 'other', roles: other }].filter((group) => group.roles.length > 0)
}

export function SettingsPage() {
  const { api, ui } = useHost()
  const [loaded, setLoaded] = useState<Loaded>()
  const [error, setError] = useState<string>()
  const [saved, setSaved] = useState<string>()
  const [upstream, setUpstream] = useState('')

  useEffect(() => {
    let live = true
    void Promise.all([fetchSettings(api), fetchAgents(api)]).then(
      ([settings, agents]) => {
        if (!live) return
        setLoaded({ settings, agents: agents.filter((agent) => agent.installed).map((agent) => agent.id) })
        setUpstream(settings.upstream)
      },
      (failure: unknown) => { if (live) setError(messageOf(failure)) },
    )
    return () => { live = false }
  }, [api])

  const save = async (patch: PaperSettingsPatch, what: string): Promise<void> => {
    setError(undefined)
    try {
      const settings = await saveSettings(api, patch)
      setLoaded((previous) => (previous === undefined ? previous : { ...previous, settings }))
      setUpstream(settings.upstream)
      setSaved(what)
    } catch (failure) {
      setSaved(undefined)
      setError(messageOf(failure))
    }
  }

  if (loaded === undefined) return <p className="m-0 text-[13px]/5 text-muted-foreground">{error ?? 'Loading'}</p>
  const { settings, agents } = loaded
  const options = (current: AgentId): AgentId[] => (agents.includes(current) ? [...agents] : [...agents, current])
  return (
    <div className="flex max-w-[640px] flex-col text-[13px]/5 text-foreground" data-testid="paper-settings">
      <h2 className="m-0 mt-0.5 text-lg/[26px] font-medium">Paper pipeline</h2>
      <p className="mt-1 mb-0 max-w-[520px] text-muted-foreground">Each role of the pipeline runs in its own session on the agent chosen here. A run uses the table as it stands when a step starts.</p>
      {error !== undefined && <p className={cx(ERROR, 'mt-3 mb-0')} role="alert">{error}</p>}
      {saved !== undefined && error === undefined && <p className="mt-2 mb-0 text-muted-foreground" role="status">{`Saved ${saved}.`}</p>}

      <section className="mt-[26px]">
        <h3 className="m-0 border-b pb-1.5 text-[13px]/5 font-medium text-muted-foreground">Upstream folder</h3>
        <p className="mt-2 mb-0 max-w-[520px] text-xs/[18px] text-muted-foreground">The folder of the paper-auto-research checkout that holds skills/research-pipeline, as a path on the machine that runs this server. Mishu reads it and never writes to it. To use another copy, such as one you keep current by hand, type its absolute path and save. A run keeps the folder it started with.</p>
        <div className="mt-3 flex gap-2">
          <ui.Input className="min-w-0 flex-1 text-xs" value={upstream} onChange={(event) => { setUpstream(event.target.value) }} aria-label="Upstream folder" data-testid="paper-upstream" />
          <ui.Button disabled={upstream.trim() === '' || upstream.trim() === settings.upstream} onClick={() => { void save({ upstream: upstream.trim() }, 'the upstream folder') }}>Save</ui.Button>
        </div>
      </section>

      <section className="mt-[26px]">
        <h3 className="m-0 border-b pb-1.5 text-[13px]/5 font-medium text-muted-foreground">Agents</h3>
        <div className={cx(CARD_FLAT, 'mt-3 px-4')}>
          <label className={PICK}>
            <span className="flex flex-col">
              <span className="text-sm/[22px]">Run chat</span>
              <small className="text-xs/[18px] text-muted-foreground">The session you ask about a run</small>
            </span>
            <ui.Select value={settings.runAgent} onChange={(event) => { void save({ runAgent: event.target.value as AgentId }, 'the run chat agent') }} aria-label="Run chat agent">
              {options(settings.runAgent).map((agent) => <option key={agent} value={agent}>{agentName(agent)}</option>)}
            </ui.Select>
          </label>
        </div>
        {sections(Object.keys(settings.roles)).map((group) => (
          <div key={group.stage} className="mt-4">
            <h4 className="m-0 mb-1.5 text-xs/[18px] font-medium text-muted-foreground">{group.stage === 'other' ? 'Other roles' : stageTitle(group.stage)}</h4>
            <div className={cx(CARD_FLAT, 'px-4')}>
              {group.roles.map((role) => {
                const current = settings.roles[role]
                return current === undefined ? null : (
                  <label key={role} className={PICK}>
                    <span className="text-sm/[22px]">{roleLabel(role)}</span>
                    <ui.Select value={current} onChange={(event) => { void save({ roles: { [role]: event.target.value as AgentId } }, roleLabel(role)) }} aria-label={`Agent for ${roleLabel(role)}`} data-role={role}>
                      {options(current).map((agent) => <option key={agent} value={agent}>{agentName(agent)}</option>)}
                    </ui.Select>
                  </label>
                )
              })}
            </div>
          </div>
        ))}
      </section>
    </div>
  )
}
