# Codex failure events

A Codex failure that arrives as text, with the transport warning repeating the error inside it, is stored as one `error` event. The event carries the error once, the id of the assistant message it quotes, the warning as a separate notice, and, for a token limit, a `pick-model` retry hint. The agent's own text stays in the transcript as one `assistant` event.

## Sub-features

- `one-error` is one `error` event whose message holds `Limit 10000, Requested 18451` once and has no `Falling back` in it.
- `quotes` is `messageId: "message-1"`, the id of the assistant event that holds the raw text.
- `notice` is `notices: ["Falling back from WebSockets to HTTPS transport."]`.
- `hint` is `retry: {"action":"pick-model"}` for a token limit and none for another failure.
- `replay` is the same events after a server restart.
- `silent` is one error `The agent reported a system error.` when the flag came with no text.

## How to get to it (user POV)

- `GET /api/sessions/:id/events` after a prompt to a Codex session that hits the limit.

## Driving it with curl helpers

Preconditions: launch with the fake Codex, `MISHU_DEV_FAKE_CODEX=1 $S/launch.sh`.

- **Run.** `$S/codex-failure.sh`, then `$S/cleanup.sh`. Expect `0 failed`.
- **Evidence.** `codex-failure-summary.txt`, `events-before.jsonl`, `events-after.jsonl`.

## Gotchas

- The fake agent answers the prompt `ratelimit` with the sequence taken from a real session; `syserr` and `silenterr` stay as before.
- The organization id of the real error is replaced by `org-PLACEHOLDER` everywhere.
