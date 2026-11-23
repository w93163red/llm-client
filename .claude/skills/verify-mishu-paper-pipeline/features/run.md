# Start and finish a run

A user uploads the target paper and starts a run. Mishu stores the paper, has the upstream pipeline start the run directory, opens the run chat session, and then runs every step the upstream `next` names in its own agent session until `next` says done. No request field picks a stage.

## Sub-features

- `run-upload` takes a PDF through `POST /api/paper/uploads` and refuses anything else.
- `run-start` creates the run directory through the upstream `init`, the run session in it, and the registry entry; the target lands in the run directory.
- `run-no-stage` refuses a `stage` field with 400.
- `run-steps` starts each step once, as an assign child of the run session, in the run directory, with the role line of the upstream's step table and the step key on its first line.
- `run-view` places the role sessions by pass, Table 1 stage and round, with the review scores, and lists the run as `finished` when `next` says `done` and `accepted`.
- `run-chat` gets each role's final reply as an agent-comms `result` message.

## How to get to it (user POV)

- `POST /api/paper/uploads` with `content-type: application/pdf`, then `POST /api/paper/runs` with `{"target":{"kind":"upload","upload":"<id>","name":"<file>"}}`. The client (task V1) also offers an arXiv id or a URL, which the server fetches.
- `GET /api/paper/runs` and `GET /api/paper/runs/:id` show the run.
- The run session and its children are ordinary sessions in `GET /api/sessions` and `GET /api/comms/teams`.

## Driving it with curl helpers

Preconditions: baseline.

- **Run it.** `$S/drive.sh happy`.
- **Upload.** `printf '%%PDF-1.4 x\n' | curl -fsS -X POST -H 'content-type: application/pdf' --data-binary @- $MISHU_VERIFY_URL/api/paper/uploads` answers `{"upload":"<32 hex>","bytes":11}`.
- **Start.** `$S/call.sh POST /api/paper/runs '{"target":{"kind":"upload","upload":"<id>"}}'` answers 201 with the run, `status` `working`, `step` `draft`.
- **Finish.** Poll `GET /api/paper/runs/:id` until `status` is `finished` and `step` is `{"step":"done","reason":"accepted","scores":[5,8]}`. The keys in start order are `1/draft/-/- 1/review/0/- 1/plan/0/- 1/code/0/t1 1/enhance/0/- 1/review/1/-`.
- **Files.** `<run dir>/rounds/1/review.json` has score 8, `inputs.lock.json` exists (the real `next` pinned the inputs) and `<run dir>/target/` holds the uploaded bytes.
- **Chat.** `GET /api/comms/messages?session=<run session>` holds a `result` with `attempt 1 of review/1/- wrote rounds/1/review.json`.

## Gotchas

- The harness steps are peer-review-drafting's, so the view shows only 3.5-3.6. That is the harness, not the start of a real run.
- The run session's first prompt makes the fake agent echo it; results queue behind that turn. Wait on the run, not on the chat.
- Role titles read `<Role>, <stage> round <k>`, for example `Reviewer, review round 1`.
