import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak } from '../../../../scripts/verify/breaks.ts'

interface Break extends BaseBreak {
  readonly test: string
}

const ADOPT = 'plugins/skill-review/src/adopt.ts'
const PUBLISH = 'plugins/skill-review/src/publish.ts'
const SNAPSHOTS = 'plugins/skill-review/src/snapshots.ts'
const LIBRARY = 'plugins/skill-review/src/library.ts'
const TRACKER = 'plugins/skill-review/src/tracker.ts'
const REVIEWER = 'plugins/skill-review/src/reviewer.ts'
const SETTINGS = 'plugins/skill-review/src/settings.ts'
const SKILLS_UI = 'apps/web/src/components/settings/SkillsSettings.tsx'
const ADOPT_UI = 'apps/web/src/components/settings/AdoptedSkills.tsx'
const SOURCES = 'plugins/skill-review/src/sources.ts'
const GIT = 'plugins/skill-review/src/git.ts'
const PROMPT = 'plugins/skill-review/src/prompt.ts'
const REQUIREMENTS = 'plugins/skill-review/src/requirements.ts'
const T = 'plugins/skill-review/test'

const BREAKS: readonly Break[] = [
  { name: 'adopt accepts a relative path', file: ADOPT, from: 'await realSkillFolder(expandHome(input))', to: 'await realSkillFolder(resolve(expandHome(input)))', test: `${T}/adopt.test.ts` },
  { name: 'adopt replaces a different skill of the same name', file: ADOPT, from: "if (entry.kind !== 'absent') throw new SkillReviewError('bad-request', `${link} is already taken by a different skill`)", to: "if (entry.kind === 'never') throw new SkillReviewError('bad-request', `${link} is already taken by a different skill`)", test: `${T}/adopt.test.ts` },
  { name: 'adopt allows a folder that holds the library', file: ADOPT, from: 'if (inside(realLibrary, real) || inside(real, realLibrary))', to: 'if (inside(realLibrary, real))', test: `${T}/adopt.test.ts` },
  { name: 'release deletes a skill that lives in the library', file: ADOPT, from: "if (entry.kind === 'folder') throw new SkillReviewError('bad-request', `${name} lives in the library; it was not adopted from another folder`)", to: '', test: `${T}/adopt.test.ts` },
  { name: 'a link to the same folder counts as occupied', file: PUBLISH, from: "return there !== null && there === wanted ? 'same-folder' : 'occupied'", to: "return 'occupied'", test: `${T}/publish.test.ts` },
  { name: 'a stale sweep removes a link of the user', file: PUBLISH, from: "=== 'ours') await rm(link)", to: "!== 'missing') await rm(link)", test: `${T}/publish.test.ts` },
  { name: 'restore leaves files the review added', file: SNAPSHOTS, from: 'const stale = [...present].filter(([path, kind]) => wanted.get(path) !== kind).map(([path]) => path)', to: 'const stale: string[] = []', test: `${T}/snapshots.test.ts` },
  { name: 'restore takes no copy of the folder first', file: SNAPSHOTS, from: "{ session: null, reason: 'before-restore' })", to: "{ session: null, reason: 'review' })", test: `${T}/snapshots.test.ts` },
  { name: 'snapshots are never pruned', file: SNAPSHOTS, from: 'mine.slice(KEPT_PER_SKILL)', to: 'mine.slice(KEPT_PER_SKILL + 5)', test: `${T}/snapshots.test.ts` },
  { name: 'a snapshot id may climb out of the folder', file: SNAPSHOTS, from: 'if (!ID.test(id)) throw', to: 'if (false) throw', test: `${T}/snapshots.test.ts` },
  { name: 'a snapshot keeps a link as the file it points at', file: SNAPSHOTS, from: 'await cp(source, join(folder, COPY_DIR), { recursive: true, verbatimSymlinks: true })', to: 'await cp(source, join(folder, COPY_DIR), { recursive: true, dereference: true })', test: `${T}/snapshots.test.ts` },
  { name: 'the snapshot walk follows a link inside a skill', file: LIBRARY, from: 'const info = await entryStats(path, linksAreAdoptedSkills)', to: 'const info = await entryStats(path, true)', test: `${T}/adopt.test.ts` },
  { name: 'the app registry wins over the user registry', file: LIBRARY, from: 'merged[name] = { ...own[name], ...entry }', to: 'merged[name] = { ...entry, ...own[name] }', test: `${T}/adopted-review.test.ts` },
  { name: 'a missing auto_update counts as on', file: LIBRARY, from: 'auto_update ?? false', to: 'auto_update ?? true', test: `${T}/adopted-review.test.ts` },
  { name: 'the user registry is not read', file: REVIEWER, from: 'const user = await loadUserRegistry(this.#settings.userRegistry)', to: 'const user = await loadUserRegistry(null)', test: `${T}/adopted-review.test.ts` },
  { name: 'the switch can flip a skill the registry sets', file: REVIEWER, from: 'if (name in registry.user) throw', to: 'if (false) throw', test: `${T}/adopted-review.test.ts` },
  { name: 'a session gets a second copy of a skill', file: REVIEWER, from: '(await this.#snapshots.hasReviewSnapshot(name, session))', to: 'false', test: `${T}/adopted-review.test.ts` },
  { name: 'a copy of an unchanged skill is kept', file: REVIEWER, from: 'if (!applied.includes(snapshot.skill)) await this.#snapshots.discard', to: 'if (false) await this.#snapshots.discard', test: `${T}/adopted-review.test.ts` },
  { name: 'a review goes on when the copy failed', file: REVIEWER, from: 'failure = `could not save a copy of an adopted skill, so nothing was changed: ${errorText(error)}`', to: 'failure = null', test: `${T}/adopted-review.test.ts` },
  { name: 'every session gets the writing text', file: REVIEWER, from: '...(tracker.academicWriting ? this.#writingSkill(before, taken) : {}),', to: '...this.#writingSkill(before, taken),', test: `${T}/adopted-review.test.ts` },
  { name: 'a restore runs while a review writes', file: REVIEWER, from: "if (this.#running !== null) throw new SkillReviewError('bad-request', 'A review is running. Restore after it ends.')", to: '', test: `${T}/adopted-review.test.ts` },
  { name: 'a write into the real folder is not a skill write', file: REVIEWER, from: 'roots: [library, ...publishTo, ...this.#adoptedFolders]', to: 'roots: [library, ...publishTo]', test: `${T}/adopted-review.test.ts` },
  { name: 'a .tex edit does not mark a writing session', file: TRACKER, from: 'EDITING_KINDS.has(event.toolKind) && PAPER_FILE.test(text)', to: 'false', test: `${T}/tracker.test.ts` },
  { name: 'a word boundary is not needed after the extension', file: TRACKER, from: 'const PAPER_FILE = /\\.(?:tex|bib)\\b/', to: 'const PAPER_FILE = /\\.(?:tex|bib)/', test: `${T}/tracker.test.ts` },
  { name: 'a review turn marks the session as writing', file: TRACKER, from: "        if (this.#inReview) return null\n        if (isAcademicWritingEvent(event, writingSkill)) this.#academicWriting = true", to: "        if (isAcademicWritingEvent(event, writingSkill)) this.#academicWriting = true\n        if (this.#inReview) return null", test: `${T}/tracker.test.ts` },
  { name: 'a write under an agent folder does not reset the count', file: TRACKER, from: 'roots.some((root) => text.includes(`${root}/`))', to: 'roots.slice(0, 1).some((root) => text.includes(`${root}/`))', test: `${T}/tracker.test.ts` },
  { name: 'an unedited older prompt is kept', file: SETTINGS, from: 'OLD_DEFAULT_PROMPT_SHA256S.includes(', to: 'false && OLD_DEFAULT_PROMPT_SHA256S.includes(', test: `${T}/settings.test.ts` },
  { name: 'a settings save stores the default prompt', file: SETTINGS, from: 'return prompt === DEFAULT_PROMPT ? rest : settings', to: 'return settings', test: `${T}/settings.test.ts` },
  { name: 'a pull fast-forwards a clone with local changes', file: SOURCES, from: 'inspection.branch === null || inspection.dirty || inspection.ahead > 0 || inspection.behind === 0', to: 'inspection.branch === null || inspection.behind === 0', test: `${T}/sources.test.ts` },
  { name: 'a pull merges a clone that has local commits', file: SOURCES, from: 'inspection.branch === null || inspection.dirty || inspection.ahead > 0 || inspection.behind === 0', to: 'inspection.branch === null || inspection.dirty || inspection.behind === 0', test: `${T}/sources.test.ts` },
  { name: 'a skill that vanished upstream stays linked', file: SOURCES, from: 'if (path === undefined || resolve(link.target) !== path) await rm(join(library, link.name))', to: 'if (false) await rm(join(library, link.name))', test: `${T}/sources.test.ts` },
  { name: 'a sync removes links that belong to the user', file: SOURCES, from: "if (link.source !== record.name) continue\n      const path", to: 'const path', test: `${T}/sources.test.ts` },
  { name: 'removing a source unlinks every skill', file: SOURCES, from: 'if (link.source === name) await rm(join(library, link.name))', to: 'await rm(join(library, link.name))', test: `${T}/sources.test.ts` },
  { name: 'a URL with a token is accepted', file: SOURCES, from: "if (parsed.password !== '' || (web && parsed.username !== ''))", to: 'if (false)', test: `${T}/sources.test.ts` },
  { name: 'a subfolder may leave the repository', file: SOURCES, from: "cleaned.split(/[/\\\\]/).includes('..')", to: 'false', test: `${T}/sources.test.ts` },
  { name: 'the server does not sync when it starts', file: SOURCES, from: '    void this.syncAll().catch((error: unknown) => {\n      this.#options.onProblem(`skill-review: could not sync the skill sources: ${errorText(error)}`)\n    })\n  }\n\n  schedule', to: '  }\n\n  schedule', test: `${T}/sources.test.ts` },
  { name: 'the interval counts minutes, not hours', file: SOURCES, from: 'hours * 3_600_000', to: 'hours * 60_000', test: `${T}/sources.test.ts` },
  { name: 'git may push', file: GIT, from: "  clean: exactly(['clean', '-fd']),\n", to: "  clean: exactly(['clean', '-fd']),\n  push: () => true,\n", test: `${T}/sources.test.ts` },
  { name: 'git may merge without ff-only', file: GIT, from: "merge: (args) => args[1] === '--ff-only' && args.length === 3,", to: "merge: () => true,", test: `${T}/sources.test.ts` },
  { name: 'the clone keeps a push address that works', file: GIT, from: "'-c', `remote.origin.pushurl=${NO_PUSH_URL}`, ", to: '', test: `${T}/sources.test.ts` },
  { name: 'git may ask for a password on a terminal', file: GIT, from: "GIT_TERMINAL_PROMPT: '0',", to: "GIT_TERMINAL_PROMPT: '1',", test: `${T}/git.test.ts` },
  { name: 'ssh may prompt', file: GIT, from: '-o BatchMode=yes', to: '-o BatchMode=no', test: `${T}/git.test.ts` },
  { name: 'a tool that is not executable counts as found', file: REQUIREMENTS, from: 'await access(candidate, constants.X_OK)', to: 'await Promise.resolve()', test: `${T}/sources.test.ts` },
  { name: 'a source skill can be switched to auto-update', file: REVIEWER, from: "for (const name of sources.keys()) merged[name] = { ...merged[name], createdBy: 'user', autoUpdate: false }", to: '', test: `${T}/reviewer-sources.test.ts` },
  { name: 'the review prompt leaves out the source skills', file: PROMPT, from: '...(source.length === 0 ? []', to: '...(true ? []', test: `${T}/settings.test.ts` },
  { name: 'a fork review may write into a source skill', file: REVIEWER, from: "    if (this.#readOnlyRoots.some((root) => text.includes(`${root}/`))) return 'reject_once'\n", to: '', test: `${T}/reviewer-sources.test.ts` },
  { name: 'a source skill can be released', file: REVIEWER, from: "    if (source !== undefined) throw new SkillReviewError('bad-request', `${name} comes from the skill source ${source}. Remove the source to stop using it; the next sync would link it again.`)\n", to: '', test: `${T}/reviewer-sources.test.ts` },
  { name: 'a pull is applied while a review runs', file: REVIEWER, from: 'while (this.#running !== null || this.#sourceBusy)', to: 'while (this.#sourceBusy)', test: `${T}/reviewer-sources.test.ts` },
  { name: 'a review starts while a pull is applied', file: REVIEWER, from: 'this.#closed || this.#sourceBusy || this.#sourceWaiting > 0', to: 'this.#closed', test: `${T}/reviewer-sources.test.ts` },
  { name: 'the interval of the settings is not scheduled', file: REVIEWER, from: '      this.#sources.schedule(merged.data.sourceSyncHours)\n', to: '', test: `${T}/reviewer-sources.test.ts` },
  { name: 'the server resets without the confirm', file: 'apps/server/src/server.ts', from: '    await readJson(req, ResetSourceRequest)\n', to: '', test: 'apps/server/test/skill-sources.test.ts' },
  { name: 'the frame carries no sources', file: 'apps/server/src/skill-review-topic.ts', from: ', sources: await service.sources() }', to: ' }', test: 'apps/server/test/skill-sources.test.ts' },
  { name: 'the source card offers Reset for a current source', file: 'apps/web/src/components/settings/SourceCard.tsx', from: "const RESETTABLE: readonly SourceStatus[] = ['dirty', 'diverged', 'ahead']", to: "const RESETTABLE: readonly SourceStatus[] = ['dirty', 'diverged', 'ahead', 'current']", test: 'apps/web/test/skill-sources.test.tsx' },
  { name: 'the source card shows a long commit', file: 'apps/web/src/components/settings/SourceCard.tsx', from: 'source.commit.slice(0, SHORT_COMMIT)', to: 'source.commit', test: 'apps/web/test/skill-sources.test.tsx' },
  { name: 'the client posts a reset without the confirm', file: 'apps/web/src/api/skill-review.ts', from: "/reset`, 'POST', { confirm: true })", to: "/reset`, 'POST', {})", test: 'apps/web/test/skill-sources-api.test.ts' },
  { name: 'the client syncs one source with the route of all', file: 'apps/web/src/api/skill-review.ts', from: "`${BASE}/sources/${encodeURIComponent(name)}/sync`", to: '`${BASE}/sources/sync`', test: 'apps/web/test/skill-sources-api.test.ts' },
  { name: 'the Claude adapter keeps CLAUDE_SKILL_REVIEW', file: 'plugins/acp-runtime/src/agents.ts', from: ", 'CLAUDE_SKILL_REVIEW']", to: ']', test: 'plugins/acp-runtime/test/child-env.test.ts' },
  { name: 'the switch stays usable for a registry skill', file: SKILLS_UI, from: "disabled={skill.ownerFrom !== 'mishu'}", to: 'disabled={false}', test: 'apps/web/test/settings.test.tsx' },
  { name: 'Stop using does nothing', file: SKILLS_UI, from: 'api.skillReview.release(name).catch', to: 'Promise.resolve().catch', test: 'apps/web/test/settings.test.tsx' },
  { name: 'Adopt drops the name', file: ADOPT_UI, from: "api.skillReview.adopt(path.trim(), name.trim() === '' ? undefined : name.trim())", to: 'api.skillReview.adopt(path.trim(), undefined)', test: 'apps/web/test/settings.test.tsx' },
  { name: 'Restore asks for no confirmation', file: ADOPT_UI, from: "onClick={() => { setRestored(false); setAsking(true) }}", to: 'onClick={restore}', test: 'apps/web/test/settings.test.tsx' },
  { name: 'the registry path may be relative', file: 'apps/web/src/components/settings/Controls.tsx', from: "const invalid = absolute && next !== null && !next.startsWith('/')", to: 'const invalid = false', test: 'apps/web/test/settings.test.tsx' },
  { name: 'the client posts the restore to the wrong route', file: 'apps/web/src/api/skill-review.ts', from: '`${BASE}/snapshots/restore`', to: '`${BASE}/snapshot/restore`', test: 'apps/web/test/client.test.ts' },
  { name: 'the server restores without refreshing the page', file: 'apps/server/src/server.ts', from: "    const result = await skillReview().restore(skill, id)\n    await skillReviewTopic.poke()", to: "    const result = await skillReview().restore(skill, id)", test: 'apps/server/test/skill-review.test.ts' },
  { name: 'the frame carries no snapshots', file: 'apps/server/src/skill-review-topic.ts', from: 'snapshots: await service.snapshots(), sources', to: 'snapshots: [], sources', test: 'apps/server/test/skill-review.test.ts' },
]

const root = resolve(import.meta.dirname, '../../../..')

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => b.test,
  test: (b) => {
    const run = spawnSync('bunx', ['vitest', 'run', b.test], { cwd: root, encoding: 'utf8' })
    const firstFail = /^ *(?:FAIL|×).*$/m.exec(run.stdout + run.stderr)?.[0] ?? ''
    return { red: run.status !== 0 && firstFail !== '', line: firstFail.trim().slice(0, 200) }
  },
})
