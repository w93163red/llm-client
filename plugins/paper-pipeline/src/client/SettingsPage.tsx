import { useEffect, useState } from 'react'
import type { AgentId, PaperSettings, PaperSettingsPatch } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import { fetchAgents, fetchSettings, messageOf, saveSettings } from './api.ts'
import { agentName, ROLE_LABELS, roleLabel, stageTitle } from './labels.ts'
import styles from './settings.module.css'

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

  if (loaded === undefined) return <p className={styles['note']}>{error ?? 'Loading'}</p>
  const { settings, agents } = loaded
  const options = (current: AgentId): AgentId[] => (agents.includes(current) ? [...agents] : [...agents, current])
  return (
    <div className={styles['page']} data-testid="paper-settings">
      <h2>Paper pipeline</h2>
      <p className={styles['note']}>Each role of the pipeline runs in its own session on the agent chosen here. A run uses the table as it stands when a step starts.</p>
      {error !== undefined && <p className={styles['error']} role="alert">{error}</p>}
      {saved !== undefined && error === undefined && <p className={styles['saved']} role="status">{`Saved ${saved}.`}</p>}

      <section className={styles['block']}>
        <h3>Upstream folder</h3>
        <p className={styles['note']}>The folder of the paper-auto-research checkout that holds skills/research-pipeline, as a path on the machine that runs this server. Mishu reads it and never writes to it. To use another copy, such as one you keep current by hand, type its absolute path and save. A run keeps the folder it started with.</p>
        <div className={styles['row']}>
          <ui.Input value={upstream} onChange={(event) => { setUpstream(event.target.value) }} aria-label="Upstream folder" data-testid="paper-upstream" />
          <ui.Button disabled={upstream.trim() === '' || upstream.trim() === settings.upstream} onClick={() => { void save({ upstream: upstream.trim() }, 'the upstream folder') }}>Save</ui.Button>
        </div>
      </section>

      <section className={styles['block']}>
        <h3>Agents</h3>
        <label className={styles['pick']}>
          <span>
            Run chat
            <small>The session you ask about a run</small>
          </span>
          <ui.Select value={settings.runAgent} onChange={(event) => { void save({ runAgent: event.target.value as AgentId }, 'the run chat agent') }} aria-label="Run chat agent">
            {options(settings.runAgent).map((agent) => <option key={agent} value={agent}>{agentName(agent)}</option>)}
          </ui.Select>
        </label>
        {sections(Object.keys(settings.roles)).map((group) => (
          <div key={group.stage} className={styles['group']}>
            <h4>{group.stage === 'other' ? 'Other roles' : stageTitle(group.stage)}</h4>
            {group.roles.map((role) => {
              const current = settings.roles[role]
              return current === undefined ? null : (
                <label key={role} className={styles['pick']}>
                  <span>{roleLabel(role)}</span>
                  <ui.Select value={current} onChange={(event) => { void save({ roles: { [role]: event.target.value as AgentId } }, roleLabel(role)) }} aria-label={`Agent for ${roleLabel(role)}`} data-role={role}>
                    {options(current).map((agent) => <option key={agent} value={agent}>{agentName(agent)}</option>)}
                  </ui.Select>
                </label>
              )
            })}
          </div>
        ))}
      </section>
    </div>
  )
}
