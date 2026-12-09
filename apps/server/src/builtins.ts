import { a2ui } from '@mishu/a2ui'
import { acpRuntime } from '@mishu/acp-runtime'
import { agentComms } from '@mishu/agent-comms'
import { paperPipeline } from '@mishu/paper-pipeline'
import type { BuiltinRegistry } from '@mishu/plugin-host'
import { skillReview } from '@mishu/skill-review'
import { terminals } from '@mishu/terminal'
import { writing } from '@mishu/writing'

export function builtins(options: { dataDir: string; env: NodeJS.ProcessEnv }): BuiltinRegistry {
  return {
    'acp-runtime': acpRuntime(options),
    a2ui: a2ui(),
    'agent-comms': agentComms({ dataDir: options.dataDir }),
    'paper-pipeline': paperPipeline(options),
    'skill-review': skillReview(options),
    terminal: terminals({ env: options.env }),
    writing: writing({ dataDir: options.dataDir, env: options.env }),
  }
}
