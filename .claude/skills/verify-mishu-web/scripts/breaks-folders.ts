import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak } from '../../../../scripts/verify/breaks.ts'

type Guard =
  | { readonly kind: 'vitest'; readonly target: string }
  | { readonly kind: 'go'; readonly target: string }
  | { readonly kind: 'scenario'; readonly mode: 'mock' | 'real'; readonly target: string }

interface Break extends BaseBreak {
  readonly guard: Guard
}

const FOLDERS = 'apps/server/src/folders.ts'
const SERVER_TEST: Guard = { kind: 'vitest', target: 'apps/server/test/folders.test.ts' }
const WEB_TEST: Guard = { kind: 'vitest', target: 'apps/web/test/folder-picker.test.tsx' }
const PROXY = 'apps/shell/internal/proxy/proxy.go'
const PROXY_TEST: Guard = { kind: 'go', target: './internal/proxy' }
const SHELL_TEST: Guard = { kind: 'go', target: '.' }
const FIELD = 'apps/web/src/components/FolderPicker.tsx'
const BROWSER = 'apps/web/src/components/FolderBrowser.tsx'

const BREAKS: readonly Break[] = [
  { name: 'hidden folders are listed by default', file: FOLDERS, from: 'showHidden || !entry.name.startsWith', to: 'true || !entry.name.startsWith', guard: SERVER_TEST },
  { name: 'files are listed as folders', file: FOLDERS, from: 'if (!entry.isSymbolicLink()) return false', to: 'if (!entry.isSymbolicLink()) return true', guard: SERVER_TEST },
  { name: 'a symlink to a file is listed as a folder', file: FOLDERS, from: 'return (await stat(resolve(entry.parentPath, entry.name))).isDirectory()', to: 'return true', guard: SERVER_TEST },
  { name: 'the listing ignores the loopback guard', file: 'apps/server/src/server.ts', from: "registerFolderRoutes(router, env['HOME'] ?? homedir(), mayOperate)", to: "registerFolderRoutes(router, env['HOME'] ?? homedir(), () => true)", guard: SERVER_TEST },
  { name: 'a relative path is accepted', file: FOLDERS, from: '!isAbsolute(requested) || requested.includes', to: 'requested.includes', guard: SERVER_TEST },
  { name: 'the folders are not sorted', file: FOLDERS, from: '.sort(collator.compare)', to: '', guard: SERVER_TEST },
  { name: 'the root of the disk has a parent', file: FOLDERS, from: 'path === dirname(path) ? null : dirname(path)', to: 'dirname(path)', guard: SERVER_TEST },
  { name: 'an unreadable folder is an internal error', file: FOLDERS, from: "code === 'EACCES' || code === 'EPERM'", to: 'false', guard: SERVER_TEST },
  { name: 'the shell route accepts a foreign Origin', file: PROXY, from: '	if !loopbackOrigin(r.Header.Get("Origin")) {\n		http.Error(w, "forbidden", http.StatusForbidden)\n		return\n	}\n	var body struct {\n		Start string', to: '	if false {\n		return\n	}\n	var body struct {\n		Start string', guard: PROXY_TEST },
  { name: 'two choosers can open at once', file: PROXY, from: 'if !g.picking.TryLock() {', to: 'if false {', guard: PROXY_TEST },
  { name: 'a cancel is answered as an empty path', file: PROXY, from: 'map[string]any{"path": nil}', to: 'map[string]any{"path": ""}', guard: PROXY_TEST },
  { name: 'a chooser failure leaks its detail', file: PROXY, from: 'map[string]string{"error": "the folder chooser failed"}', to: 'map[string]string{"error": err.Error()}', guard: PROXY_TEST },
  { name: 'a shell without a chooser answers a cancel', file: PROXY, from: 'if g.pick == nil {', to: 'if g.pick == nil && false {', guard: PROXY_TEST },
  { name: 'the shell opens the panel at a relative start', file: 'apps/shell/folderdialog.go', from: 'if !filepath.IsAbs(start) {', to: 'if false {', guard: SHELL_TEST },
  { name: 'the shell opens the panel inside a file', file: 'apps/shell/folderdialog.go', from: 'err != nil || !info.IsDir()', to: 'err != nil || !info.IsDir() && false', guard: SHELL_TEST },
  { name: 'the window-less shell has a chooser', file: 'apps/shell/folderdialog.go', from: 'return "", false, proxy.ErrNoPicker', to: 'return "", false, nil', guard: SHELL_TEST },
  { name: 'no in-page browser when the shell has no chooser', file: FIELD, from: "else if (choice.kind === 'unavailable') setBrowsing(true)", to: '', guard: WEB_TEST },
  { name: 'a cancel puts the empty path in the field', file: FIELD, from: "if (choice.kind === 'chosen') onChange(choice.path)", to: "if (choice.kind !== 'unavailable') onChange(choice.kind === 'chosen' ? choice.path : '')", guard: WEB_TEST },
  { name: 'the current folder has no check in Recent', file: FIELD, from: 'aria-checked={path === current}', to: 'aria-checked={false}', guard: WEB_TEST },
  { name: 'picking a recent folder leaves the popover open', file: FIELD, from: 'onChange(path); nav.close()', to: 'onChange(path)', guard: WEB_TEST },
  { name: 'the selector shows the folder name instead of Choose folder when there is none', file: FIELD, from: "current === '' ? 'Choose folder' : (labels", to: "current === '' ? '' : (labels", guard: WEB_TEST },
  { name: 'Up goes home', file: BROWSER, from: 'open(shown.parent, showHidden)', to: 'open(shown.home, showHidden)', guard: WEB_TEST },
  { name: 'the hidden switch is not sent', file: BROWSER, from: 'api.listFolders(path, hidden)', to: 'api.listFolders(path, false)', guard: WEB_TEST },
  { name: 'the browser starts with hidden folders shown', file: BROWSER, from: 'open(undefined, false)', to: 'open(undefined, true)', guard: WEB_TEST },
  { name: 'Escape and a click outside do not close the browser', file: BROWSER, from: 'onClose={onCancel}', to: 'onClose={() => undefined}', guard: WEB_TEST },
  { name: 'the browser is not a named dialog', file: BROWSER, from: 'title="Choose a folder"', to: 'title="Folders"', guard: WEB_TEST },
  { name: 'closing the browser does not return the focus to the selector', file: BROWSER, from: 'if (before instanceof HTMLElement) before.focus()', to: '', guard: WEB_TEST },
  { name: 'a failed listing drops the last good one', file: BROWSER, from: "setView((current) => ({ state: 'failed', message, previous: current.state === 'ready' ? current.listing : current.previous }))", to: "setView({ state: 'failed', message, previous: null })", guard: WEB_TEST },
  { name: 'the recent folders are oldest first', file: 'apps/web/src/sessions/newSession.ts', from: 'b[1].localeCompare(a[1])', to: 'a[1].localeCompare(b[1])', guard: WEB_TEST },
  { name: 'the typed folder is not passed as the start', file: 'apps/web/src/api/client.ts', from: 'JSON.stringify(start === undefined ? {} : { start })', to: 'JSON.stringify({})', guard: WEB_TEST },
  { name: 'a null path is read as no chooser', file: 'apps/web/src/api/client.ts', from: "picked.data.path === null ? { kind: 'cancelled' }", to: "picked.data.path === null ? { kind: 'unavailable' }", guard: WEB_TEST },
  { name: 'the mock folder tree is not sorted', file: 'apps/web/src/api/mock-folders.ts', from: '.sort(collator.compare)', to: '', guard: { kind: 'scenario', mode: 'mock', target: 'folder-picker' } },
  { name: 'the real server lists files as folders (scenario)', file: FOLDERS, from: 'if (!entry.isSymbolicLink()) return false', to: 'if (!entry.isSymbolicLink()) return true', guard: { kind: 'scenario', mode: 'real', target: 'real-folder-picker' } },
  { name: 'the page has no in-page fallback (scenario)', file: FIELD, from: "else if (choice.kind === 'unavailable') setBrowsing(true)", to: '', guard: { kind: 'scenario', mode: 'real', target: 'real-folder-picker' } },
  { name: 'the native choice is dropped (scenario)', file: FIELD, from: "if (choice.kind === 'chosen') onChange(choice.path)", to: "if (choice.kind === 'chosen') onChange(cwd)", guard: { kind: 'scenario', mode: 'real', target: 'real-folder-picker' } },
]

const root = resolve(import.meta.dirname, '../../../..')
const runs = { mock: process.env['RUN_MOCK'], real: process.env['RUN_REAL'] }
const needsRuns = BREAKS.some((b) => b.guard.kind === 'scenario' && process.argv.slice(2).length === 0)
if (needsRuns && (runs.mock === undefined || runs.real === undefined)) {
  console.error('set RUN_MOCK and RUN_REAL to the directories printed by launch.sh in mock and real mode, or name the breaks to run')
  process.exit(2)
}
const driver = join(root, '.claude/skills/verify-mishu-web/scripts/drive.ts')

const rebuild = () => spawnSync('bun', ['run', '--cwd', 'apps/web', 'build'], { cwd: root, encoding: 'utf8' })
const built = { web: false }

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => b.guard.target,
  test: (b) => {
    const { guard } = b
    if (guard.kind === 'vitest') {
      const run = spawnSync('bunx', ['vitest', 'run', guard.target], { cwd: root, encoding: 'utf8' })
      const line = /^\s*(?:×|✗|FAIL).*$/m.exec(run.stdout)?.[0]?.trim() ?? ''
      return { red: run.status === 1 && line !== '', line: line.slice(0, 200) }
    }
    if (guard.kind === 'go') {
      const run = spawnSync('go', ['test', guard.target], { cwd: join(root, 'apps/shell'), encoding: 'utf8' })
      const line = /^\s*(?:--- FAIL.*|fatal error:.*)$/m.exec(`${run.stdout}${run.stderr}`)?.[0]?.trim() ?? ''
      return { red: run.status === 1 && line !== '', line: line.slice(0, 200) }
    }
    if (guard.mode === 'real' && b.file.startsWith('apps/web/')) {
      const build = rebuild()
      built.web = true
      if (build.status !== 0) return { red: false, line: 'the web build failed, so the break was not tested' }
    }
    const run = spawnSync('node', [driver, runs[guard.mode] ?? '', guard.target], { cwd: root, encoding: 'utf8' })
    const firstFail = /^FAIL .*$/m.exec(run.stdout)?.[0] ?? ''
    return { red: run.status === 1 && firstFail !== '', line: firstFail.slice(0, 200) }
  },
})
if (built.web) rebuild()
