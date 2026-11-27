# Image attachments

A client uploads an image once, as raw bytes, and then sends a prompt that names it by id. The server stores the file by the sha256 of its bytes under `<data dir>/attachments/`, builds the ACP image block itself when it sends the prompt, and keeps only a reference (`id`, `mimeType`, `bytes`) in the event log. Deleting a session removes the images no other session uses, and the startup sweep removes the rest.

## Sub-features

- `upload` stores a png, jpeg, gif or webp body by its hash and answers `{id, mimeType, bytes}`; `GET /api/attachments/:id` returns the same bytes with the content type and a long cache lifetime.
- `limits` refuses another type, bytes that are not the declared type, an image over 4 MiB (each type has its own cap, the table in `ATTACHMENT_TYPES`; the route reads up to the largest, 25 MiB), and still refuses a 1 MiB JSON prompt.
- `send` takes `{text, images: [id]}` (text may be empty when there is an image). The fake agent says `saw N image: <mime> <bytes> bytes sha256 <id>`, and the log and SSE frames hold no `data:` URL and no base64.
- `reject` makes the agent refuse the image (text `rejectimages`, or `MISHU_FAKE_REJECT_IMAGES=1`): the turn ends `failed` with the agent's reason and the session takes the next prompt.
- `reload` restarts the server and loads the session: one user event still carries the reference and the replay adds no `data:` URL. For a user message the log lacks, the replayed Codex text link `[@image](data:...)` or Claude image block is mapped back to a stored file by hash (`real-images.sh`).
- `delete` (`DELETE /api/sessions/:id`) removes the session files and the images only that session used, keeps a shared one, and answers 409 while the session runs.
- `sweep` removes at startup an unreferenced image older than one hour, keeps a fresh upload, and does nothing the second time.

## How to get to it (user POV)

- Paste, drop or pick an image in the composer, then send.
- Delete is an API route only; the app has no button for it yet.

## Driving it with curl helpers

Preconditions: a run from `launch.sh`, doctor passing.

- **Fake agent.** `$S/attachments.sh` runs every sub-feature, prints one `PASS` or `FAIL` per check to `attachments-summary.txt`, and exits 1 on a failure. `$S/upload.sh FILE MIME` is the single upload helper; `EXPECT=400` requires a status. `node $S/make-png.ts W H R G B OUT` writes a test PNG.
- **Real agents, once.** `MISHU_REAL_CODEX=1 $S/real-images.sh codex` and `MISHU_REAL_CLAUDE=1 $S/real-images.sh claude` send one 41 KB image, record in `real-images-<agent>.txt` what the agent said it saw, then restart and load, and finally drop the user events and the image file from the log and load again to prove the mapping against the real adapter's replay. Launch Codex runs with `CODEX_CONFIG='{"model":"gpt-6-luna","model_reasoning_effort":"low"}'`, or the account's token limit rejects the request. `MISHU_DEV_FAKE_CODEX=1` with `MISHU_CODEX_TARGET=fake` rehearses the script offline.
- **Evidence.** `attachments-summary.txt`, `send.jsonl`, `reject.jsonl`, `reload.jsonl`, `upload-NN.*`, `real-images-*.txt`.

## Gotchas

- The sweep only removes files older than one hour, so a draft upload survives a quick restart. The script backdates one file with `touch -t`.
- `real-images.sh` edits the event log and removes an image file while the server is stopped. That is the only way to make the transcript lack a user message that the agent still remembers.
- The first real Codex run of this feature hit the 10000 tokens per minute limit of the default model; its answer text was the rate-limit message, which contains the word "reduced". The script now requires the whole word `red` and no `error` event.
