# Size of a Codex request

How many tokens the first request of a Codex session holds, and how many of them Mishu adds. The tool starts Mishu with the real Codex adapter, points Codex at a local capture server that refuses every request, and counts the tokens of the request body, so no model runs and no quota is used.

## Sub-features

- `total` is the token count of the first request body for three setups: Mishu with the user's Codex setup, the same with agent comms disabled, and an empty Codex setup with agent comms disabled.
- `parts` splits each request into tool declarations, skills list, Codex base instructions, multi-agent notes, environment, permissions, AGENTS.md and the user message.
- `mishu` says whether the Mishu comms tools appear in the request at all, and what their four declarations cost alone.

## How to get to it (user POV)

- A user sees the number as `Requested N` in a rate-limit error.

## Driving it with curl helpers

Preconditions: Codex installed through `bunx` (the registry entry), network for the first `bunx` fetch only, and the tokenizer: `mkdir -p .scratch/tokenizer && echo '{}' > .scratch/tokenizer/package.json && bun add --cwd .scratch/tokenizer js-tiktoken`.

- **Run.** `node $S/codex-request-size.ts`. It takes about a minute.
- **Evidence.** `sizes.json` in `.work/verify-evidence/server/codex-request-size-<stamp>/`. The raw request bodies stay in the gitignored `.scratch/codex-request-size/` because they hold the user's AGENTS.md and skill list.

## Gotchas

- The tool copies the user's `config.toml` (without `notify`), `AGENTS.md`, and links `skills` and `plugins` into a scratch `CODEX_HOME`. It never reads or copies `auth.json`.
- The count uses the `o200k_base` vocabulary. Against a real error it came within 3 percent (18054 counted, 18451 reported).
- Codex 0.167 defers MCP tools in its `exec` tool, so the comms tools are not in the request.
