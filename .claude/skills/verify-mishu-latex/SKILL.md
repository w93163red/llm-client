---
name: verify-mishu-latex
description: Drive Mishu's PDF viewer, LaTeX build and preview, math in messages and the Writing settings page in headless Chrome against the real built server with the fake ACP agent and a tiny scratch paper (title, citation, figure, one deliberate error). Proves the build and its error with file and line, the PDF in the panel with text selection, search, zoom, page and scroll kept across a rebuild, SyncTeX from a double-click to a source line, the fake-agent edit that triggers a rebuild, KaTeX in user and assistant messages, opening a .pdf from the transcript or a tool row, the settings, the no-TeX hint with the viewer still working, and the path gate (no route serves a file outside the session folder, with a password, without a session). Use after any change under plugins/writing, apps/server/src/writing.ts, the PDF, LaTeX and math code in apps/web, or the writing types in packages/protocol.
---

# Verify the Mishu PDF, LaTeX and math features

The surface is the right panel's PDF and LaTeX tabs, math in the transcript and Settings, Writing. A run is a real `npm run start` server (the web app is built first) with the fake ACP agent, an isolated HOME and data dir, on a loopback port. The paper is a scratch folder inside this worktree, `.scratch/verify-latex/<run>/paper`, written by `scripts/paper.ts`: a title, an abstract-free three page body, `\cite` with a `.bib`, a PNG figure and one deliberate error (`\undefinedmacro{oops}`). `run.json` carries the paper facts (`paper.errorLine`, `paper.introLine`).

All commands run from the repo root (or worktree root). Evidence goes to `<main checkout>/.work/verify-evidence/latex/<run>/`; override the root with `MISHU_VERIFY_EVIDENCE_ROOT`.

## Isolation

Launch goes through `isolated_run` of `scripts/verify/common.sh`: `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `ZDOTDIR` and the `XDG_*` folders point at `<scratch>/home`, so nothing is written to the real `~/.claude`, `~/.codex` or `~/.agents`. The server binds `127.0.0.1` only. Papers are built only in the scratch folder. A run never touches a running Mishu app or a headless server of the user.

## Launch

```bash
RUN=$(.claude/skills/verify-mishu-latex/scripts/launch.sh)
RUN_NOTEX=$(MISHU_VERIFY_TEX=hidden .claude/skills/verify-mishu-latex/scripts/launch.sh)
```

The first run has TeX on PATH. The second builds the paper once with the TeX that is installed, then starts a server whose PATH has no TeX folder (`/texbin`, `texlive`, `TeX` removed), so the viewer has a PDF and the build has no tool. `launch.sh` picks a free port itself, writes `run.json` and prints the run directory as its last line. Without TeX installed, only the hidden run works.

## Doctor

```bash
.claude/skills/verify-mishu-latex/scripts/doctor.sh "$RUN"
```

Read-only. Checks the server pid and port group, loopback binding, the built page, the writing plugin's settings route, that the data dir and skill folders are inside the scratch folder, that the paper folder is inside the worktree's `.scratch`, and `latexmk`, `pdflatex` and `synctex` on PATH (or, for the hidden run, absent from the server's PATH with a prebuilt PDF in place). Exit 0 means the run is worth driving.

## Drive

```bash
node .claude/skills/verify-mishu-latex/scripts/drive.ts "$RUN" latex-build math-messages math-stream math-fence pdf-viewer writing-settings headless-gate
node .claude/skills/verify-mishu-latex/scripts/drive.ts "$RUN_NOTEX" no-tex
```

`math-fence` streams one message of `math`, `latex` and `tex` fences (and three that must stay code) in 5-character chunks, then clicks Source, Formula and Copy. `math-stream` streams one fake-agent message (thinking, plan and text) in 5-character chunks and samples the DOM on every update. `drive.ts` reuses the CDP helpers and scenario helpers of `verify-mishu-web` (`scripts/cdp.ts`, `scripts/scenario.ts`) and runs the scenarios in `scripts/scenarios/`. Each scenario prints `PASS` or `FAIL` lines, saves screenshots under `$RUN/<scenario>/` (light and dark where the UI matters) and `$RUN/result.json` holds every check. `no-tex` prints `SKIP` on a run with TeX. A scenario resets the paper first, so it can run again on the same run. The feature map in `features/README.md` lists what each scenario covers.

Stable handles: `panel-tab-preview`, `preview-format`, `latex-panel`, `latex-root-name`, `latex-root`, `latex-engine`, `latex-build`, `latex-cancel`, `latex-show-pdf`, `latex-status` (with `data-state`), `latex-issue` (with `data-level`, `data-file`, `data-line`), `latex-boxes`, `latex-output`, `tex-missing`, `latex-no-project`, `source-peek`, `source-reference`, `quote-reference`, `pdf-panel`, `pdf-viewport`, `pdf-file`, `pdf-page`, `pdf-pages`, `pdf-zoom`, `pdf-find`, `pdf-find-count`, `pdf-problem`, `pdf-empty`, `synctex-hit`, `synctex-reference`, `synctex-show`, `synctex-quote`, `synctex-none`, `math` (a formula in a user bubble), `writing-settings`, and the class `md-pdf` on a `.pdf` code span in the transcript.

### WebKit

The desktop app serves the page through the shell's proxy in a WKWebView. `scripts/webkit-math.ts` proves the math there: start the shell with `.claude/skills/verify-mishu-shell/scripts/launch.sh` (it builds `apps/shell/build/Mishu.app` of this worktree when needed, never the main checkout's), run `node .claude/skills/verify-mishu-latex/scripts/webkit-math.ts`, and stop the shell with `.claude/skills/verify-mishu-shell/scripts/cleanup.sh`. Evidence goes to `<evidence root>/<timestamp>-webkit/`. The details are in `features/math-messages.md`.

## Evidence

- Exercise the real user path: click Build, click an error row, double-click in the PDF, type in the composer. The only API calls a scenario makes itself are reads of the build state and the `headless-gate` requests, which are the point of that scenario.
- The fake agent edits the paper the way an agent would: the composer message `run-shell sed -i.bak ... <paper>/main.tex` runs a command, and the watcher in the writing plugin sees the file change and rebuilds.
- Proof is the action and the resulting state: the error row has file and line, the source line under it is the one with the mistake, the PDF text changes after the rebuild while the page and the scroll offset stay, SyncTeX names the line of the heading that was clicked.
- Screenshots are 1440x900 with the Mishu brand visible. Look at the light and dark pair of each UI scenario.

## Break each guard once

`node .claude/skills/verify-mishu-latex/scripts/breaks-math.ts [name-or-test]` does it for the math code (find.ts, render.ts, macros, copy, the blocks and the rows) with one break at a time. It needs the files it touches committed.

`node .claude/skills/verify-mishu-latex/scripts/breaks-markdown.ts web|server [test-file-or-name]` does it for the Markdown preview: 28 breaks of the web code (paths, links, images, polling, scroll, chat paths) and 20 of the plugin and routes (the .gitignore matcher, the walk, the read gates, the image headers, the tab slot), each checked against the test that guards it. Like the math script it needs the files it touches committed.

The unit tests under `plugins/writing/test`, `apps/server/test/writing.test.ts` and `apps/web/test` guard the parser, the path gate, the math rules and the panels. After changing them, break the guarded line by hand, confirm the test goes red, and restore it (skill `break-by-hand-check`).

## Cleanup

```bash
.claude/skills/verify-mishu-latex/scripts/cleanup.sh "$RUN"
```

Stops Chrome (by the pid file) and the server group, confirms the port is free and that no TeX process of the run survives, copies `main.tex`, `main.log` and the server log into the evidence folder, and removes the scratch folder (only when it is under `.scratch/verify-latex`). It never kills by process name and never deletes the evidence.

## Gotchas

- A failed LaTeX run stops before bibtex, so the first build still warns about the citation. The rebuild after the fix has no warnings.
- XeLaTeX and LuaLaTeX write no PDF when the run has an error. The viewer keeps showing the last good one.
- The fake agent answers a message containing `settings` with its own settings line; the scenarios avoid that word in the first message.
- Two sessions on one folder build one after the other, never at the same time, but a session whose tab was opened earlier keeps watching its folder.
- The PDF.js worker is a separate chunk of about 1.2 MB, and KaTeX a chunk of 260 KB with 20 woff2 fonts. Both load on first use.
