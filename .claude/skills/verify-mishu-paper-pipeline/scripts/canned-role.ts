// The fake agent's prompt hook for this skill: hands the prompt to canned-role.py, which plays the role with the
// canned artifacts of the upstream research-pipeline's canned_run.py. The fake agent runs hooks with node.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ran = spawnSync(process.env['MISHU_PYTHON'] ?? 'python3', ['-I', '-B', join(import.meta.dirname, 'canned-role.py')], { input: readFileSync(0), stdio: ['pipe', 'inherit', 'inherit'] })
process.exit(ran.status ?? 1)
