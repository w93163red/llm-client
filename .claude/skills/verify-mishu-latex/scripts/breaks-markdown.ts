import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak } from '../../../../scripts/verify/breaks.ts'

interface Break extends BaseBreak {
  readonly test: string
}

const WEB = 'apps/web/src'
const WRITING = 'plugins/writing/src'
const DOC_TEST = 'apps/web/test/markdown-document.test.ts'
const PANEL_TEST = 'apps/web/test/markdown-panel.test.tsx'
const CHAT_TEST = 'apps/web/test/writing-ui.test.tsx'
const IGNORE_TEST = 'plugins/writing/test/gitignore.test.ts'
const FILES_TEST = 'plugins/writing/test/markdown.test.ts'
const ROUTES_TEST = 'apps/server/test/writing.test.ts'
const SLOT_TEST = 'apps/server/test/api.test.ts'
const PANEL = `${WEB}/components/MarkdownPanel.tsx`
const DOCUMENT = `${WEB}/conversation/document.ts`
const DOC_PATH = `${WEB}/lib/docPath.ts`
const HOOKS = `${WEB}/state/useMarkdownFiles.ts`
const MARKDOWN = `${WRITING}/markdown.ts`
const WALK = `${WRITING}/walk.ts`
const GITIGNORE = `${WRITING}/gitignore.ts`

const WEB_BREAKS: readonly Break[] = [
  { name: 'a path may climb above the session folder', file: DOC_PATH, from: 'else if (segments.pop() === undefined) return null', to: 'else segments.pop()', test: DOC_TEST },
  { name: 'a path that starts with a slash is read from the document folder', file: DOC_PATH, from: "ref.startsWith('/') || fromDir === '' ? []", to: "fromDir === '' ? []", test: DOC_TEST },
  { name: 'a heading slug keeps its punctuation', file: DOC_PATH, from: ".replace(/[^\\p{L}\\p{N}\\s_-]/gu, '')", to: '', test: DOC_TEST },
  { name: 'a repeated heading gets the same slug as the first', file: DOC_PATH, from: 'return count === 0 ? slug : `${slug}-${String(count)}`', to: 'return slug', test: DOC_TEST },
  { name: 'a link to the web keeps its opener', file: DOCUMENT, from: 'target="_blank" rel="noopener noreferrer"', to: 'target="_blank"', test: DOC_TEST },
  { name: 'a protocol-relative reference is taken for a local path', file: DOCUMENT, from: '/^(?:[a-z][a-z0-9+.-]*:|\\/\\/)/i', to: '/^(?:[a-z][a-z0-9+.-]*:)/i', test: DOC_TEST },
  { name: 'a link to Markdown is not turned into a path to open', file: DOCUMENT, from: 'if (path !== null && MARKDOWN_PATH.test(path))', to: 'if (path !== null && MARKDOWN_PATH.test(path) && false)', test: DOC_TEST },
  { name: 'an image above the session folder keeps its source', file: DOCUMENT, from: "return path === null ? '<img data-unavailable=\"\"' : ", to: 'return path === null ? `<img src="${escapeAttribute(ref)}"` : ', test: DOC_TEST },
  { name: 'an ampersand in an attribute is escaped twice', file: DOCUMENT, from: ".replace(/&amp;/g, '&')", to: '', test: DOC_TEST },
  { name: 'a .markdown code span is not a button', file: `${WEB}/conversation/markdown.ts`, from: '\\.(pdf|md|markdown))<', to: '\\.(pdf|md))<', test: DOC_TEST },
  { name: 'raw HTML in a document is let through', file: `${WEB}/conversation/markdown.ts`, from: 'const OPTIONS = { extensions:', to: 'const OPTIONS = { allowDangerousHtml: true, extensions:', test: DOC_TEST },
  { name: 'a tool row of any file path offers the Markdown tab', file: `${WEB}/conversation/derive.ts`, from: "if (summary.kind === 'path') return /\\.(?:md|markdown)$/i.test(summary.text) ? summary.text : null", to: "if (summary.kind === 'path') return summary.text", test: DOC_TEST },
  { name: 'the preview polls once an hour', file: HOOKS, from: 'const WATCH_MS = 1000', to: 'const WATCH_MS = 3600000', test: PANEL_TEST },
  { name: 'the poll never tells the server which version it has', file: HOOKS, from: 'api.writing.markdown(sessionId, path, known)', to: 'api.writing.markdown(sessionId, path)', test: PANEL_TEST },
  { name: 'a failed read drops the text on screen', file: HOOKS, from: 'setState((current) => ({ ...current, error: messageOf(failure) }))', to: 'setState(() => ({ text: null, path: null, error: messageOf(failure) }))', test: PANEL_TEST },
  { name: 'the scroll position of a file is not brought back', file: PANEL, from: 'page.current.scrollTop = scrolls.get(key) ?? 0', to: 'page.current.scrollTop = 0', test: PANEL_TEST },
  { name: 'the scroll position is never saved', file: PANEL, from: 'scrolls.set(key, event.currentTarget.scrollTop)', to: 'undefined', test: PANEL_TEST },
  { name: 'a link to another Markdown file does not open it', file: PANEL, from: 'pendingAnchor.current = anchor\n    openMarkdown(path)', to: 'pendingAnchor.current = anchor', test: PANEL_TEST },
  { name: 'a click on a link inside the document is not stopped', file: PANEL, from: 'event.preventDefault()\n      const markdownPath', to: 'const markdownPath', test: PANEL_TEST },
  { name: 'a link to the web is taken over by the panel', file: PANEL, from: "if (link.getAttribute('target') === '_blank') return\n", to: '', test: PANEL_TEST },
  { name: 'a link to a heading names no heading', file: PANEL, from: '.indexOf(anchor.toLowerCase())', to: ".indexOf('no-such-heading')", test: PANEL_TEST },
  { name: 'a .md code span opens the PDF tab', file: PANEL, from: 'if (codeMarkdown !== null) follow(codeMarkdown, \'\')', to: 'if (codeMarkdown !== null) openPdf(codeMarkdown)', test: PANEL_TEST },
  { name: 'the preview jumps to the newest file whenever the list changes', file: PANEL, from: 'const chosen = markdown ?? first ?? newest', to: 'const chosen = markdown ?? newest', test: PANEL_TEST },
  { name: 'a file asked for that is not in the list is left out of the select', file: PANEL, from: ': [current, ...files]', to: ': files', test: PANEL_TEST },
  { name: 'the Markdown tab has no view', file: `${WEB}/components/PanelViews.tsx`, from: "'writing/markdown': {", to: "'writing/markdown-off': {", test: PANEL_TEST },
  { name: 'a .md code span in chat opens nothing', file: `${WEB}/components/Markdown.tsx`, from: 'else if (markdown !== null) openMarkdown(markdown)', to: 'else if (markdown !== null) undefined', test: CHAT_TEST },
  { name: 'a relative .md link in chat opens nothing', file: `${WEB}/components/Markdown.tsx`, from: 'markdownCode ?? (href !== null', to: 'markdownCode ?? (false && href !== null', test: CHAT_TEST },
  { name: 'the tool row of a .md file has no button', file: `${WEB}/components/ToolRow.tsx`, from: ': markdown !== null\n', to: ': false\n', test: CHAT_TEST },
]

const SERVER_BREAKS: readonly Break[] = [
  { name: 'a folder rule matches a file', file: GITIGNORE, from: 'if (rule.dirOnly && !isDirectory) continue', to: '', test: IGNORE_TEST },
  { name: 'a negation does not bring a file back', file: GITIGNORE, from: 'ignored = !rule.negate', to: 'ignored = true', test: IGNORE_TEST },
  { name: 'a pattern with a slash is not anchored', file: GITIGNORE, from: "const anchored = text.includes('/')", to: 'const anchored = false', test: IGNORE_TEST },
  { name: 'a double star folder matches nothing', file: GITIGNORE, from: "out += '(?:.*/)?'", to: "out += '[^/]*'", test: IGNORE_TEST },
  { name: 'a nested .gitignore reads the whole path', file: GITIGNORE, from: 'layer.base === \'\' ? path : path.slice(layer.base.length + 1)', to: 'path', test: IGNORE_TEST },
  { name: 'the list does not honor .gitignore', file: MARKDOWN, from: 'honorGitignore: true', to: 'honorGitignore: false', test: FILES_TEST },
  { name: 'the walk enters an ignored folder', file: WALK, from: 'depth < MAX_DEPTH && !isIgnored(layers, path, true)', to: 'depth < MAX_DEPTH', test: FILES_TEST },
  { name: 'the walk enters node_modules', file: WALK, from: '!SKIPPED_DIRS.has(entry.name) && ', to: '', test: FILES_TEST },
  { name: 'the list is cut at 3000 files', file: MARKDOWN, from: 'const MAX_MARKDOWN_FILES = 300', to: 'const MAX_MARKDOWN_FILES = 3000', test: FILES_TEST },
  { name: 'the version of the caller is never recognised', file: MARKDOWN, from: 'if (known === stampOf(info.size, info.mtimeMs))', to: 'if (known === undefined && false)', test: FILES_TEST },
  { name: 'a file that is not Markdown is read', file: MARKDOWN, from: "  if (!MARKDOWN_NAME.test(requested)) throw new ConfineError('bad-request', 'only .md and .markdown files are previewed')\n", to: '', test: FILES_TEST },
  { name: 'a file of any size is read', file: MARKDOWN, from: 'if (info.size > MAX_MARKDOWN_BYTES)', to: 'if (info.size > MAX_MARKDOWN_BYTES * 1000)', test: FILES_TEST },
  { name: 'a binary file is read as text', file: MARKDOWN, from: '.includes(0)) throw', to: '.includes(255)) throw', test: FILES_TEST },
  { name: 'a byte order mark stays in the text', file: MARKDOWN, from: ".replace(/^\\uFEFF/, '')", to: '', test: FILES_TEST },
  { name: 'a Markdown path is not kept inside the session folder', file: MARKDOWN, from: "const confined = await confine(cwd, requested)\n  const info = await stat(confined.real)\n  if (!info.isFile()) throw new ConfineError('bad-request', 'not a file')\n  if (info.size > MAX_MARKDOWN_BYTES)", to: "const confined = { root: cwd, real: `${cwd}/${requested}`, relative: requested }\n  const info = await stat(confined.real)\n  if (!info.isFile()) throw new ConfineError('bad-request', 'not a file')\n  if (info.size > MAX_MARKDOWN_BYTES)", test: FILES_TEST },
  { name: 'an SVG is not given its type', file: MARKDOWN, from: "  '.svg': 'image/svg+xml',\n", to: '', test: FILES_TEST },
  { name: 'a refusal of the Markdown route is a server error', file: `${WRITING}/service.ts`, from: 'return readMarkdown(this.#cwd(sessionId), path, known).catch((error: unknown) => { throw toWritingError(error) })', to: 'return readMarkdown(this.#cwd(sessionId), path, known)', test: ROUTES_TEST },
  { name: 'an image is served without the sandbox', file: 'apps/server/src/writing.ts', from: `      'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",\n`, to: '', test: ROUTES_TEST },
  { name: 'an image is served without nosniff', file: 'apps/server/src/writing.ts', from: "'cache-control': 'no-cache',\n      'x-content-type-options': 'nosniff',", to: "'cache-control': 'no-cache',", test: ROUTES_TEST },
  { name: 'the plugin adds no Markdown tab', file: `${WRITING}/index.ts`, from: "      ctx.contribute('panel.tab', { id: 'markdown', order: 6, payload: { label: 'Markdown' } })\n", to: '', test: SLOT_TEST },
]

const root = resolve(import.meta.dirname, '../../../..')
const [group, ...filter] = process.argv.slice(2)
const breaks = group === 'web' ? WEB_BREAKS : group === 'server' ? SERVER_BREAKS : null

if (breaks === null) {
  console.error('usage: breaks-markdown.ts web|server [test-file-or-name ...]')
  process.exitCode = 2
} else {
  process.exitCode = await runBreaks({
    repo: root,
    breaks,
    filter,
    key: (b) => b.test,
    test: (b) => {
      const run = spawnSync('npx', ['vitest', 'run', b.test], { cwd: root, encoding: 'utf8' })
      const line = /^\s*(?:×|✗|FAIL).*$/m.exec(run.stdout)?.[0]?.trim() ?? ''
      return { red: run.status === 1 && line !== '', line: line.slice(0, 200) }
    },
  })
}
