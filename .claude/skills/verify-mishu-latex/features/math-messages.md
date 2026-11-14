# Math in messages

User and assistant messages draw `$...$`, `$$...$$`, `\(...\)` and `\[...\]` with KaTeX, loaded on first use. Code stays raw, and a dollar sign used as a price stays a dollar sign (Pandoc's rule: no space after the opening dollar, no space before the closing one, no digit after it).

## Sub-features

- `math-inline` and `math-display` draw both kinds in both message types.
- `math-currency` leaves `$5 or $10` alone.
- `math-code` leaves inline code and fenced code raw.
- `math-invalid` leaves a formula KaTeX rejects as written.
- `math-switch` turns the drawing off and on from Settings, Writing.

## How to get to it (user POV)

- Send a message with a formula, or read an agent message that has one.

## Driving it with drive.ts

Preconditions: a run with a real server.

- **Run.** `node scripts/drive.ts "$RUN" math-messages`; the switch is covered by `writing-settings`.
- **Send.** The composer takes a line with `$e^{i\pi}+1=0$`, a `\[ ... \]` block, `$5 or $10`, `` `$x$` `` and `$\undefinedcmd{x}$`. The fake agent echoes it.
- **Check.** Each bubble holds two `.katex` elements, one of them `.katex-display`. The text keeps `costs $5 or $10`; the `code` element reads `$x$` with no formula inside; the bad formula stays as written; `document.fonts.check("16px KaTeX_Main")` is true. Screenshots `math-in-messages-light.png` and `-dark.png`.

## Gotchas

- The user bubble is plain text, so backticks show in it; code is only raw in the sense that no formula is drawn inside.
- A formula never spans a blank line.
