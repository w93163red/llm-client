import type { AgentId } from '@mishu/protocol'

export const AGENT_NAMES: Record<AgentId, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  dsh: 'DeepSeek Harness',
}

export const AGENT_LETTERS: Record<AgentId, string> = {
  claude: 'C',
  codex: 'X',
  opencode: 'O',
  dsh: 'D',
}
