# Composer: PDF attachment, `/` commands and `@` files

The composer takes a PDF through the attach control, completes the agent's commands after a `/` that starts the message, and completes files of the session folder after an `@`. A picked file becomes a chip, a sent PDF or mention shows as a chip in the transcript, and the agent receives a link to the file. It works the same for every agent; the scenarios use the fake agent and, in a mock run, the in-browser mock.

## Sub-features

- `pdf` a PDF picked through the file input shows in the tray as a chip with its name, size and a remove button; a file that is neither an image nor a PDF is refused with a notice and adds nothing; remove and re-add work; after Send the user message shows a PDF chip and the tray is empty.
- `viewer` clicking the sent chip opens the PDF tab, whose file select names the PDF and whose viewport holds a rendered page; the chip and the viewer survive a page reload (real run).
- `slash` a `/` at the start of the message opens a menu of the agent's announced commands (name, description, input hint); typing filters it; ArrowDown and ArrowUp wrap; Enter or Tab or a click picks and inserts `/name `; Escape closes it and keeps the text; Enter with the menu open sends nothing; the input hint of the picked command shows as ghost text until the user types; a `/` in the middle of a sentence or of a word opens nothing; an agent with no announced commands gets no menu.
- `slash-welcome` the welcome composer shows the menu of the chosen agent's last announced commands (from `GET /api/agents/:id/commands`), none for an agent that never announced any.
- `refresh` after the fake agent is told `refresh commands`, the menu lists `ship` and `status` (real run).
- `at` an `@` opens a menu of files of the session folder, best match first, and typing narrows it; Enter picks and inserts `@path ` and shows a mention chip above the text; removing the chip removes the token; editing the token so it no longer names the file drops the chip; a query with no match shows `No matching files`; an `@` inside an email address opens nothing.
- `ignored` (real run) a scratch git repo with an ignored file, an ignored folder and a symlink out of the folder: none of them is ever listed, by the menu or by `GET /api/files`.
- `send-mention` the sent text keeps `@path`, the transcript shows the mention chip, and the agent quotes the file's first line (real run: `first line: Mishu mention fixture`, and the `link mention.txt <bytes> bytes sha256 <hex>` line with the real size and hash).
- `at-welcome` the welcome composer shows the file menu once a folder is typed, none without one, and a first prompt with a mention reaches the agent with the file (real run).
- `views` every state above is saved in light and dark, at 1440 px and at 360 px, and is checked for a menu that sits clear of the text field and inside the window.

## How to get to it (user POV)

- In a session or on the welcome screen, press the plus button and pick a PDF, or drop one on the composer.
- Type `/` as the first character of the message. Type `@` at the start of a word.

## Driving it with drive.ts

Preconditions. Every scenario runs in a mock run (`launch.sh` default) and in a real run. A real run for `composer-slash` is launched with `MISHU_FAKE_COMMANDS=1` (`launch.sh` exports it as `0` otherwise and records `fakeCommands` in `run.json`); `composer-slash-none` needs a real run launched without it. The mock session `s-fix-flaky` announces five commands (`compact`, `review`, `init`, `model`, `help`), `s-review` announces none, and the mock file tree is the one in `apps/web/src/api/mock-composer.ts`. The fake agent announces `review` (hint `what to review`), `init`, `compact`, and `ship` (hint `version`) and `status` after `refresh commands`.

- **Run.** `node scripts/drive.ts "$RUN" composer-pdf composer-slash composer-at` in a mock run, and the same in a real run launched with `MISHU_FAKE_COMMANDS=1`. `node scripts/drive.ts "$RUN" composer-slash-none` in a real run launched without it. A scenario that does not fit the run prints one `SKIP` line.
- **composer-pdf.** Picks `fixtures/secret.pdf` (659 bytes) with `Input.setFileInputFiles` on `attach-input`, checks the tray chip, refuses `notes.txt`, removes and re-adds, sends, opens the chip, waits for `[data-testid=pdf-viewport] .page[data-loaded=true] canvas`, checks `pdf-file` shows `secret.pdf` and `pdf-pages` is `/ 1`. Real run: also the agent's `link secret.pdf 659 bytes sha256 <hex>` reply and a reload (`goto`) that keeps the chip. Screenshots `tray`, `refused`, `sent`, `viewer`, `reloaded`.
- **composer-slash.** Real keys (`Input.dispatchKeyEvent`) for the arrows, Tab, Escape and Enter. The menu rows are checked against the announced order. Screenshots `slash-open`, `slash-filtered`, `slash-ghost`, `slash-none` (mock) or `slash-refreshed` (real), `slash-welcome`, `slash-welcome-none` (real), `slash-mid-sentence`.
- **composer-slash-none.** Real run without the flag: a session and the welcome composer open no menu, and `GET /api/agents/fake/commands` is empty. Screenshots `slash-none-session`, `slash-none-welcome`.
- **composer-at.** Real run: builds `$RUN/mention-repo` (git init, `.gitignore` with `ignored.log` and `build/`, `mention.txt` with the fixture line, a symlink to a file outside) and starts a fake session in it. Mock run: the mock tree. Screenshots `at-open`, `at-chip`, `at-empty`, `at-sent`, `at-welcome`, `at-welcome-no-folder`, `at-welcome-sent` (real).
- **Views.** Each `slash-*`, `at-*` and `tray`, `refused`, `viewer` shot is taken by `snapEveryView` in `scripts/composer.ts` as `<label>-light.png`, `<label>-dark.png`, `<label>-narrow-light.png` and `<label>-narrow-dark.png`. At 360 px it hides the sidebar (and the side panel, except for `viewer`), then checks the page is no wider than the shell was before anything was typed (`measureShell`), the composer is no wider than the window, and the menu is inside the window and above the text field.

## Gotchas

- Moving to the narrow view clicks a button, which blurs the text field and closes the menu. `snapEveryView` puts the focus back and waits for the menu to return, which for `@` costs the 120 ms debounce plus a request.
- `Page.navigate` to a URL that differs only in its hash keeps the React state, so a scenario that starts from the welcome screen opens it through `gotoFresh` (about:blank first). Otherwise the previous scenario's text prefixes the first message.
- The shell has no narrow layout. At 360 px the page is about 410 to 450 px wide with nothing typed, the header chips overlap, and with the side panel open (the PDF viewer) the main column shrinks to a few pixels and the composer wraps its placeholder one letter per line. These are baseline findings, not checks.
- The menu is a cmdk list (`Command`): `completion-menu` is the listbox, `completion-option` rows highlight on `pointermove`, not `mousemove`. The ids that the textarea points to come from cmdk.
- A menu reopened for the same query starts on the row that was highlighted last time, not on the first row (stale cursor, `composer-slash` and `composer-at` report it as one failing check each). The scenarios pick by reading the active row so that later steps do not depend on it.
- The file list is cached for 3 seconds per folder, so create the files before the first `@`.
- The fixture PDF lives in `fixtures/secret.pdf`; the fake agent reports its size, and the scenario checks the 659 bytes first so a replaced fixture fails loudly.
