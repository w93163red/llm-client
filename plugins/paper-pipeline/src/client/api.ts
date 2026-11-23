import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { AgentsResponse, PaperRunResponse, PaperRunsResponse, PaperSettingsResponse, PaperTrajectoryResponse } from '@mishu/protocol'
import type { PaperGateAnswer, PaperRun, PaperSettings, PaperSettingsPatch, PaperTarget, PaperTrajectoryResponse as Trajectory } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import type { ClientApi } from '@mishu/plugin-client'

export const runPath = (id: string): string => `/api/paper/runs/${encodeURIComponent(id)}`

export const fileHref = (id: string, path: string): string => `${runPath(id)}/file?path=${encodeURIComponent(path)}`

export const runHref = (id?: string): string => (id === undefined ? '#/page/paper-pipeline/runs' : `#/page/paper-pipeline/runs/${encodeURIComponent(id)}`)

export const fetchRuns = async (api: ClientApi): Promise<PaperRun[]> => PaperRunsResponse.parse(await api.get('/api/paper/runs')).runs

export const fetchTrajectory = async (api: ClientApi, id: string): Promise<Trajectory> => PaperTrajectoryResponse.parse(await api.get(`${runPath(id)}/trajectory`))

export const fetchSettings = async (api: ClientApi): Promise<PaperSettings> => PaperSettingsResponse.parse(await api.get('/api/paper/settings')).settings

export const saveSettings = async (api: ClientApi, patch: PaperSettingsPatch): Promise<PaperSettings> => PaperSettingsResponse.parse(await api.post('/api/paper/settings', patch)).settings

export const fetchAgents = async (api: ClientApi): Promise<AgentsResponse['agents']> => AgentsResponse.parse(await api.get('/api/agents')).agents

export const answerGate = async (api: ClientApi, id: string, gate: string, answer: PaperGateAnswer): Promise<PaperRun> => PaperRunResponse.parse(await api.post(`${runPath(id)}/gates/${encodeURIComponent(gate)}`, answer)).run

export const stopRun = async (api: ClientApi, id: string): Promise<PaperRun> => PaperRunResponse.parse(await api.post(`${runPath(id)}/stop`)).run

export interface StartRun {
  readonly file?: File
  readonly target?: PaperTarget
  readonly title?: string
  readonly venue?: string
}

export async function startRun(api: ClientApi, { file, target, title, venue }: StartRun): Promise<PaperRun> {
  let chosen = target
  if (file !== undefined) {
    const uploaded = await api.upload('/api/paper/uploads', new Blob([file], { type: 'application/pdf' }))
    const upload = typeof uploaded === 'object' && uploaded !== null && 'upload' in uploaded && typeof uploaded.upload === 'string' ? uploaded.upload : undefined
    if (upload === undefined) throw new Error('The server did not return an upload id.')
    chosen = { kind: 'upload', upload, name: file.name }
  }
  if (chosen === undefined) throw new Error('Choose a paper first.')
  return PaperRunResponse.parse(await api.post('/api/paper/runs', { target: chosen, ...(title === undefined ? {} : { title }), ...(venue === undefined ? {} : { venue }) })).run
}

export interface Polled<T> {
  readonly data: T | undefined
  readonly error: string | undefined
  readonly reload: () => void
}

const PlanTasks = z.array(z.object({ id: z.string(), goal: z.string() }))

export async function fetchTaskGoals(api: ClientApi, id: string, planPath: string): Promise<Readonly<Record<string, string>>> {
  const tasks = PlanTasks.safeParse(await api.get(fileHref(id, planPath)))
  return tasks.success ? Object.fromEntries(tasks.data.map((task) => [task.id, task.goal.trim()])) : {}
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export function usePolling<T>(load: () => Promise<T>, every: (data: T | undefined) => number, key: string): Polled<T> {
  const [state, setState] = useState<{ data: T | undefined; error: string | undefined }>({ data: undefined, error: undefined })
  const [kick, setKick] = useState(0)
  const loadRef = useRef(load)
  const everyRef = useRef(every)
  const keyRef = useRef(key)
  loadRef.current = load
  everyRef.current = every
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let latest: T | undefined
    if (keyRef.current !== key) {
      keyRef.current = key
      setState({ data: undefined, error: undefined })
    }
    const tick = async (): Promise<void> => {
      if (!document.hidden) {
        try {
          latest = await loadRef.current()
          if (!stopped) setState({ data: latest, error: undefined })
        } catch (error) {
          if (!stopped) setState((previous) => ({ data: previous.data, error: messageOf(error) }))
        }
      }
      if (!stopped) timer = setTimeout(() => { void tick() }, everyRef.current(latest))
    }
    void tick()
    return () => {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [key, kick])
  const reload = useCallback(() => { setKick((n) => n + 1) }, [])
  return { ...state, reload }
}

export function useApi(): ClientApi {
  return useHost().api
}
