import { join } from 'node:path'
import { SessionsService } from '@mishu/acp-runtime'
import { defineService } from '@mishu/plugin-host'
import type { BuiltinPlugin } from '@mishu/plugin-host'
import { WritingService } from './service.ts'

export { ConfineError, confine } from './confine.ts'
export { WritingError, WritingService } from './service.ts'
export { parseLatexLog, parseLatexmkFailure, unwrap } from './log-parser.ts'
export { hasDocumentClass, parseMagicComments } from './magic.ts'
export { isIgnored, parseGitignore } from './gitignore.ts'
export { detectProject, rcOutDir } from './project.ts'

export const WritingKey = defineService('writing', (value): value is WritingService => value instanceof WritingService)

export interface WritingPluginOptions {
  readonly dataDir: string
  readonly env?: NodeJS.ProcessEnv
  readonly debounceMs?: number
}

export const SETTINGS_ROUTE = '/api/writing/settings'

export function writing({ dataDir, env = process.env, debounceMs }: WritingPluginOptions): BuiltinPlugin {
  return {
    description: 'Previews PDFs and Markdown files and builds LaTeX papers next to the conversation, and renders math in messages.',
    provides: [WritingKey],
    inject: [SessionsService],
    async apply(ctx) {
      const sessions = ctx.use(SessionsService)
      const service = await WritingService.open({
        sessions,
        settingsPath: join(dataDir, 'writing', 'settings.json'),
        env,
        ...(debounceMs === undefined ? {} : { debounceMs }),
      })
      ctx.provide(WritingKey, service)
      ctx.contribute('panel.tab', { id: 'pdf', order: 4, payload: { label: 'PDF' } })
      ctx.contribute('panel.tab', { id: 'latex', order: 5, payload: { label: 'LaTeX' } })
      ctx.contribute('panel.tab', { id: 'markdown', order: 6, payload: { label: 'Markdown' } })
      ctx.contribute('settings.section', {
        id: 'settings',
        order: 30,
        payload: { title: 'Writing', page: { id: 'writing', label: 'Writing', icon: 'pen-line' }, routes: { settings: SETTINGS_ROUTE } },
      })
      ctx.effect(() => sessions.onSessionRemoved((id) => { service.forget(id) }))
      ctx.effect(() => () => void service.close())
    },
  }
}
