# Start and finish a run

A user uploads the target paper and starts a run. Mishu stores the paper, has the upstream `pipeline.py init` start the run directory, opens the run chat session, and then starts every session the upstream `next` names in its own agent session until `next` says done. No request field picks a stage; every run starts at 3.1.

## Sub-features

- `run-upload` takes a PDF through `POST /api/paper/uploads` and refuses anything else.
- `run-start` creates the run directory through the upstream `init`, the run session in it, and the registry entry; the target lands in `<run dir>/target/`.
- `run-no-stage` refuses a `stage` field with 400.
- `run-sessions` starts each session key once, as an assign child of the run session, in the run directory, with the key line and then `next`'s prompt unchanged. The set of keys equals the set `canned_run.py` runs for the same scenario.
- `run-view` places the role sessions by pass, Table 1 stage (sections 3.1 to 3.6, every stage `describe` lists) and round, with each session's side and the review score, and lists the run as `finished` when `next` says `done` and `accepted`.
- `run-audits` runs the I4 method audit and the I1 score audit last, and the run's `step.export.audits` holds both results.
- `run-matches-canned` ends the run as `canned_run.py` ends it alone: the same session keys, and the same reason, budget and export.
- `run-chat` gets each role's final reply as an agent-comms `result` message.

## How to get to it (user POV)

- `POST /api/paper/uploads` with `content-type: application/pdf`, then `POST /api/paper/runs` with `{"target":{"kind":"upload","upload":"<id>","name":"<file>"}}`. The client (task V1) also offers an arXiv id or a URL, which the server fetches.
- `GET /api/paper/runs` and `GET /api/paper/runs/:id` show the run.
- The run session and its children are ordinary sessions in `GET /api/sessions` and `GET /api/comms/teams`.

## Driving it with curl helpers

Preconditions: baseline.

- **Run it.** `$S/drive.sh happy`. It writes the keys in start order to `keys-happy.txt`.
- **Upload.** `printf '%%PDF-1.4 x\n' | curl -fsS -X POST -H 'content-type: application/pdf' --data-binary @- $MISHU_VERIFY_URL/api/paper/uploads` answers `{"upload":"<32 hex>","bytes":11}`.
- **Start.** `$S/call.sh POST /api/paper/runs '{"target":{"kind":"upload","upload":"<id>"}}'` answers 201 with the run, `status` `working`, `step.sessions` `["p0/limitations/r0/limitation-extractor"]`.
- **Finish.** Poll `GET /api/paper/runs/:id` until `status` is `finished`; `step` is `done`, `accepted`, with `export.paper` `pass-0/07-paper/paper/main.pdf` and `export.audits.method.verdict` `aligned`, `export.audits.score.passed` `true`. The last keys are `p0/method-audit/r0/method-auditor p0/score-audit/r0/score-extractor p0/score-audit/r0/score-reproducer`.
- **Compare.** `python3 -I <upstream>/skills/research-pipeline/scripts/canned_run.py <new dir>` prints the keys the upstream's own driver runs; sorted, they equal Mishu's.
- **Chat.** `GET /api/comms/messages?session=<run session>` holds a `result` per role, such as `attempt 1 of p0/meta/r0/meta-reviewer wrote pass-0/08-meta/...`.

## Gotchas

- Parallel sessions (ideas in 3.2, ablations in 3.4) start in the order `next` lists them, and `next` runs again when any one ends, so the start order can differ from `canned_run.py`'s; compare sets.
- The run session's first prompt makes the fake agent echo it; results queue behind that turn. Wait on the run, not on the chat.
- The task the fake agent sees is wrapped by agent comms; the hook finds the key line anywhere in it.
- Role titles read `<Role>, <stage> round <k>[ task <t>]`, for example `Reviewer, review round 1`.
