# Mishu PDF, LaTeX and math verification map

This directory is the maintained source for verifying the PDF viewer, the LaTeX build and preview, math in messages and the Writing settings. Read this index, then use the matching feature file.

## Baseline preconditions

- Launch with `scripts/launch.sh` (or with `MISHU_VERIFY_TEX=hidden` for the no-TeX run) and require `scripts/doctor.sh` to exit 0.
- The run has an isolated HOME and data dir, binds loopback only and uses the fake agent.
- The paper is the scratch folder from `scripts/paper.ts` inside the worktree. Never drive a paper of the user.
- Never drive an instance this run did not start.

## Driving conventions

- Use `scripts/drive.ts <run-dir> <scenario>`. The scenario named in each feature file is the recipe.
- Prefer `data-testid` and `aria-label` handles over coordinates. Double-clicks in the PDF aim at the text-layer span of a known word.
- Treat quoted labels as literal.

## Proof and skip reporting

- Capture the action and the resulting state. UI proof includes a 1440x900 screenshot with the Mishu brand visible, in light and dark.
- Record the feature file and scenario name with every artifact.
- Report an unreachable path with the attempted command. Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 and one paragraph. It then uses exactly four H2 sections: `Sub-features`, `How to get to it (user POV)`, `Driving it with drive.ts`, `Gotchas`.

## Features

- [LaTeX build and rebuild](./latex-build.md) covers project detection, Build, the parsed log with file and line, the source line of an error, Send to composer, the fake-agent edit that rebuilds by itself and the PDF that reloads. Scenario `latex-build`.
- [PDF viewer](./pdf-viewer.md) covers opening a PDF from the transcript or a tool row, zoom, page navigation, search, text selection and SyncTeX. Scenarios `pdf-viewer` and `latex-build`.
- [Math in messages](./math-messages.md) covers KaTeX in user and assistant messages, the thinking and plan rows, bare environments, streaming, copy, macros, currency dollars, code, fenced `math`, `latex` and `tex` blocks, unreadable formulas and WebKit. Scenarios `math-messages`, `math-stream` and `math-fence`, scripts `webkit-math.ts` and `breaks-math.ts`.
- [Writing settings](./writing-settings.md) covers the five settings and their effect. Scenario `writing-settings`.
- [No TeX installed](./no-tex.md) covers the install hint with the viewer still working. Scenario `no-tex` on a hidden-TeX run.
- [File gate](./file-gate.md) covers the rule that no route serves a file outside the session folder, with and without a password and a session. Scenario `headless-gate`.
