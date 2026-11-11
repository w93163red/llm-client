# Prompt streaming

A user sends a message and watches the agent's reply arrive as events: the user message, a running status, text deltas, the finished assistant message, usage, and an idle status with the stop reason.

## Sub-features

- `prompt-stream` streams `assistant.delta` frames, then one `assistant` frame with the full text.
- `prompt-status` shows `status` running at the start and idle with `stopReason` at the end.
- `prompt-cancel` stops a slow turn with `stopReason` `cancelled`.
- `prompt-fail` ends a failing prompt with an `error` frame and then an idle status with `stopReason` `failed`, never `cancelled`.
- `prompt-open-tool` closes a tool the agent left open, with exactly one `tool.end` that has `ok` false.
- `prompt-big-output` cuts a long tool output to 2000 characters and records `fullOutputLength`.
- `prompt-busy` refuses a second prompt while one runs, with a 409.

## How to get to it (user POV)

- `POST /api/sessions/:id/prompt` with `{"text"}`.
- `POST /api/sessions/:id/cancel`.
- `GET /api/sessions/:id/events`.

## Driving it with curl helpers

Preconditions:

- A fresh session `$ID` created as in `sessions.md`.

- **Stream.** Run `$S/call.sh POST /api/sessions/$ID/prompt '{"text":"pong"}'` (status 202, `{"ok":true}`), then `$S/wait-status.sh $ID idle`, then `$S/sse.sh $ID prompt-stream 2`. The transcript has frames with `"kind":"user"` and text `pong`, two `assistant.delta` frames whose texts join to `pong`, one `"kind":"assistant"` frame with text `pong`, a `usage` frame, and a final `status` frame with `"state":"idle","stopReason":"end_turn"`. Ids read `<epoch>.1`, `<epoch>.2` and so on with no gap. The last frame is `event: synced`.
- **Cancel.** In a new session run `$S/call.sh POST /api/sessions/$ID2/prompt '{"text":"slow"}'`, wait about 0.5 s with `$S/sse.sh $ID2 cancel-live 1`, then `$S/call.sh POST /api/sessions/$ID2/cancel`, `$S/wait-status.sh $ID2 idle 5`, and `$S/sse.sh $ID2 cancel-final 1`. The last `status` frame has `"stopReason":"cancelled"`, and fewer than ten `assistant.delta` frames arrived.
- **Failure.** In a new session run `$S/call.sh POST /api/sessions/$ID3/prompt '{"text":"please fail"}'`, `$S/wait-status.sh $ID3 failed`, and `$S/sse.sh $ID3 prompt-failed 1`. The last two frames are an `error` frame (`"source":"prompt"`) and a `status` frame with `"state":"idle","stopReason":"failed"`.
- **Open tool.** In a new session send `{"text":"orphan"}`, wait for `idle`, and run `$S/sse.sh $ID3 orphan 1`. Then `grep '"kind":"tool\.' $MISHU_VERIFY_EVID/sse-orphan.txt | sed 's/^data: //' | jq -c '[.kind,.ok]'` prints `["tool.start",null]` and `["tool.end",false]`, and the idle status comes after them.
- **Big output.** Send `{"text":"big"}`. The `tool.end` frame has `"fullOutputLength":2500` and an `output` of 2000 characters. Check with `grep '"kind":"tool.end"' $MISHU_VERIFY_EVID/sse-big.txt | sed 's/^data: //' | jq '.output | length'`, which prints `2000`.
- **Busy.** Send `{"text":"slow"}`, then at once `EXPECT=409 $S/call.sh POST /api/sessions/$ID3/prompt '{"text":"again"}'`. The message is `session is running; "prompt" is not allowed`. Cancel afterwards.

## Gotchas

- `prompt` answers 202 when the turn has started, not when it ends. Wait for the status or read the stream.
- The assistant message closes after `usage`, because it closes when the turn ends.
- `slow` takes about 2 s without a cancel. Do not use a wait shorter than 4 s for a full run.
