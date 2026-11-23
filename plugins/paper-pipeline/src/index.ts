import { SessionsService } from '@mishu/acp-runtime'
import { AgentCommsService } from '@mishu/agent-comms'
import { defineService } from '@mishu/plugin-host'
import type { BuiltinPlugin, PluginContext } from '@mishu/plugin-host'
import type { Driver } from './driver.ts'
import { PaperRuns } from './service.ts'
import type { Fetch } from './service.ts'
import { pythonUpstream } from './upstream.ts'
import type { Upstream } from './upstream.ts'

export { MAX_FILE_BYTES, openRunFile } from './files.ts'
export type { RunFile } from './files.ts'
export { ATTEMPTS_BEFORE_STALLED, headOf, keyLine, keyOf, parseKey } from './driver.ts'
export { MAX_TARGET_BYTES, PaperError, PaperRuns } from './service.ts'
export type { Fetch } from './service.ts'
export { defaultRoleAgents, ROLES, STAGE_ORDER, STAGES } from './stages.ts'
export { readTrajectory } from './trajectory.ts'
export { CONTRACT, parseNext, PIPELINE_SKILL, pipelinePath, pythonUpstream, UpstreamError } from './upstream.ts'
export type { NextStep, Upstream, UpstreamSession } from './upstream.ts'

export const PaperRunsKey = defineService('paperRuns', (value): value is PaperRuns => value instanceof PaperRuns)

export const SETTINGS_ROUTE = '/api/paper/settings'

export interface PaperPipelineOptions {
  readonly dataDir: string
  readonly env?: NodeJS.ProcessEnv
  readonly upstream?: Upstream
  readonly fetch?: Fetch
}

function railEntry(ctx: PluginContext, openGates: number): () => Promise<void> {
  return ctx.contribute('rail.entry', { id: 'runs', order: 20, payload: { label: 'Paper runs', icon: 'file-text', ...(openGates > 0 ? { badge: { kind: 'count', value: openGates } } : {}) } })
}

export function paperPipeline({ dataDir, env = process.env, upstream, fetch }: PaperPipelineOptions): BuiltinPlugin {
  let previous: Driver | undefined
  return {
    description: 'Runs the ScientistTwo research pipeline on a target paper, each role and critic in its own agent session.',
    inject: [SessionsService, AgentCommsService],
    provides: [PaperRunsKey],
    async apply(ctx) {
      let shown = 0
      let removeRail = railEntry(ctx, 0)
      let badge = Promise.resolve()
      const service = await PaperRuns.open({
        dataDir,
        sessions: ctx.use(SessionsService),
        comms: ctx.use(AgentCommsService),
        upstream: upstream ?? pythonUpstream(env),
        ...(fetch === undefined ? {} : { fetch }),
        previous,
        onGates: (open) => {
          if (open === shown) return
          shown = open
          badge = badge.then(async () => {
            await removeRail()
            removeRail = railEntry(ctx, open)
          })
        },
      })
      previous = service.driver
      ctx.provide(PaperRunsKey, service)
      ctx.contribute('panel.tab', { id: 'run', order: 30, payload: { label: 'Run', visibleFor: 'team' } })
      ctx.contribute('settings.section', {
        id: 'settings',
        order: 40,
        payload: { title: 'Paper pipeline', page: { id: 'paper-pipeline', label: 'Paper pipeline', icon: 'file-text' }, routes: { settings: SETTINGS_ROUTE } },
      })
      ctx.effect(() => async () => {
        await service.dispose()
        await badge
      })
      void service.start()
    },
  }
}
