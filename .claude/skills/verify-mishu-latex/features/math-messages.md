# Math in messages

User and assistant messages, the thinking row and the plan row draw `$...$`, `$$...$$`, `\(...\)` and `\[...\]` with KaTeX, loaded on first use, and also a bare `\begin{equation|align|gather|multline|cases|pmatrix|...}` written without `$$`. Code stays raw, a dollar sign used as a price stays a dollar sign (Pandoc's rule: no space after the opening dollar, no space before the closing one, no digit after it), and a formula KaTeX cannot read keeps its source with a quiet error mark.

## Sub-features

- `math-inline` and `math-display` draw both kinds in both message types.
- `math-environments` draw a bare environment as display math (a matrix or `cases` inside a sentence is inline), never inside code, an unknown environment or across a blank line.
- `math-places` draw math in a list item, a block quote, a heading, a link, a pipe-table cell, the user bubble, the thinking row (summary and opened text) and the plan row.
- `math-streaming` holds an unclosed `$$`, `\[`, `\(` or `\begin{env}` as quiet pending source until it closes, never draws a closing single dollar before the next character is known, treats an unclosed backtick as code, and rebuilds only the last block of a message per chunk.
- `math-currency` leaves `$5 or $10` alone.
- `math-code` leaves inline code and fenced code raw, except the fences of `math-fence`.
- `math-fence` draws a closed ```` ```math ```` fence as display math, and a closed ```` ```latex ```` or ```` ```tex ```` fence when its whole body is display math (`\[..\]`, `$$..$$` or a top-level display environment, nothing else). A full document, a body with prose, a preamble or a comment, an inline-only body, an unclosed fence, a fence inside a list item or a quote, a formula KaTeX cannot read and the Writing setting off all keep the normal code block. A drawn fence has a Source/Formula toggle and a Copy button that copies the body as written. While streaming, a fence stays code until its closing line is complete and ends with a line break.
- `math-invalid` leaves a formula KaTeX rejects as written, underlined with a dotted line, with a title.
- `math-copy` copies the LaTeX source, delimiters as written, for a selection that holds a formula.
- `math-macros` accepts `\mathbb`, `\operatorname`, `\text`, `\boldsymbol`, `\tag`, `\label`, `\ref`, `\eqref`, `\mathbbm`, `\argmax` and the environments `multline`, `flalign`, `eqnarray`.
- `math-switch` turns the drawing off and on from Settings, Writing.
- `math-webkit` draws the same page in WebKit through the shell's proxy, with the KaTeX woff2 fonts loaded.

## How to get to it (user POV)

- Send a message with a formula, or read an agent message that has one. The fake agent streams a message in small chunks when the prompt is `stream-chunks <size> <pause ms> <thought,plan,message>` followed by a line break and the text.

## Driving it with drive.ts

Preconditions: a run with a real server (`launch.sh`).

- **Static.** `node scripts/drive.ts "$RUN" math-messages`; the composer takes a line with `$e^{i\pi}+1=0$`, a `\[ ... \]` block, `$5 or $10`, `` `$x$` `` and `$\undefinedcmd{x}$`; the fake agent echoes it. Each bubble holds two `.katex` elements, one of them `.katex-display`; the text keeps `costs $5 or $10`; the `code` element reads `$x$`; the bad formula stays as written; `document.fonts.check("16px KaTeX_Main")` is true. Screenshots `math-in-messages-light.png` and `-dark.png`.
- **Streaming.** `node scripts/drive.ts "$RUN" math-stream`; the composer sends `directive('thought,plan,message')` from `scripts/math-fixture.ts` (5-character chunks, 40 ms apart, 17 formulas). A MutationObserver samples the last assistant message on every DOM update. Proof: the formula count never drops between two updates, a pending block appears while a `$$` is open and is gone at the end, no `.katex-error`, no `<em>` made of half-written math, blocks two or more places before the last are never touched again, then the final state (every formula in order from the MathML annotation, six display formulas, one `.math-error`, code raw, price kept, list, quote, heading, link and table cell drawn, user bubble, thinking row and plan row drawn, fonts loaded), and a real Cmd+C of the whole message puts the source of every formula on the clipboard with no rendered glyphs. Screenshots in `math-stream/`: `math-stream-pending-light.png` (a `$$` block held while it streams), `-process-`, `-message-top-`, `-message-middle-`, `-message-end-` in light and dark.
- **Fences.** `node scripts/drive.ts "$RUN" math-fence`; the composer sends `fenceDirective('thought,message')` from `scripts/fence-fixture.ts`: the exact Codex answer in a `latex` fence, a `math` fence, a `tex` fence with a `$$` formula and an `align`, then a full document, an unreadable formula and a python block, which must stay code. An observer samples the last message on every DOM update. Proof: neither the fence count nor the formula count drops between two updates, a fence was code on screen while it was open, no `.katex-error`, then the final state (three `.math-fence`, four formulas in order from the MathML annotation, three code blocks with their text, each fence starting on the formula), a real click on Source (the source shows, the formula hides, the label offers Formula) and back, a real click on Copy (Chrome's clipboard holds the Codex body, the label says Copied), the opened thinking row and the user bubble drawing the same fences. Screenshots in `math-fence/`: `math-fence-formula-`, `-source-`, `-thinking-`, `-user-bubble-`, `-message-top-`, `-message-middle-` in light and dark.
- **WebKit.** Start the shell headless with `.claude/skills/verify-mishu-shell/scripts/launch.sh`, then `node scripts/webkit-math.ts`. It creates a fake-agent session through the shell's proxy with the shell cookie, streams the same message, and loads the page in an off-screen WKWebView (`scripts/webkit-math.swift`, a non-persistent data store, HOME in the scratch folder) at 1x, light and dark. It also streams the fence message into a second session and screenshots it into `<evidence>/<stamp>-webkit/fence/` (three fences, three code blocks, the source hidden at first, the ring as wide as `--hairline` resolves to at 1x, no sideways scroll). It checks every formula, the font faces (`document.fonts` status `loaded`, none `error`), that the woff2 requests went to the proxy's origin, no sideways scroll, and that a font file is served with the cookie and refused (403) without it. Screenshots `webkit-*.png` and `facts.json` go to `<evidence>/<stamp>-webkit/`. Stop the shell with `verify-mishu-shell/scripts/cleanup.sh`.
- **Hand breaks.** `node scripts/breaks-math.ts` applies each of 55 breaks to the source, runs the test that guards it and reports RED, GREEN or MISSING; every line must be RED.

## Gotchas

- The user bubble is plain text, so backticks show in it; code is only raw in the sense that no formula is drawn inside.
- A formula never spans a blank line, and neither does a pending one: at the first blank line an unclosed delimiter becomes text.
- A single `$x$` at the very end of a streaming message is drawn once the next character arrives (a digit would cancel it) or when the message ends. An unclosed single `$` is never held, because it may be a price.
- Plan entries are separate texts, so the fenced line of the fixture is an entry of its own and its two formulas draw there; display math in an entry is shown inline.
- The equation numbers KaTeX counts with CSS restart in every message, user bubble, thinking text and plan (class `math-scope`); a `\tag` is shown as written.
- `\label` is dropped, `\ref` and `\eqref` show the key (`(key)` for `\eqref`), because there is no numbering across messages.
- `\tag` in inline math is a KaTeX error and shows the source with the error mark.
- This WebKit does not report `responseStatus` for font requests, so the font proof is the `loaded` status of each face plus the request list; the second theme loads the fonts from the cache (`decodedBodySize` 0).
- `.tex` preamble macros (`\newcommand` from the session's paper) are not read.
