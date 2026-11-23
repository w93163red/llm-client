# Gates

A run stops for the user only at a defined point: the reviewer asked for new data, the round budget is spent, or an input changed after it was pinned. The run's `status` is `waiting` and `gates` names the open decision. The answer goes through one route and the run goes on.

## Sub-features

- `gate-new-data` opens on `ask_authors`, takes one text per task, writes it to `rounds/<k>/author_responses/<task>.md`, and refuses a task the gate did not name.
- `gate-budget` opens when `next` is done with `round budget spent`, and extends through the upstream `extend`, which logs the reason in `run.json`.
- `gate-input-changed` opens when `next` reports `inputs.lock.json` changed, names the changed files, and repins through the upstream `repin`.

## How to get to it (user POV)

- `GET /api/paper/runs/:id`: `status` `waiting`, `gates[0]` with `kind` and `id`.
- `POST /api/paper/runs/:id/gates/:gate` with the answer for that kind: `{"kind":"new-data","responses":{"n1":"..."}}`, `{"kind":"budget","rounds":1,"reason":"..."}`, `{"kind":"input-changed","reason":"..."}`.
- The rail entry's badge counts the open gates of all runs.

## Driving it with curl helpers

Preconditions: baseline.

- **New data.** `$S/drive.sh new-data`. Scenario tasks `n1` (new data) and `t1`. The gate is `new-data-0` for `n1`; after the answer the run finishes, `n1.md` holds the text, and no role session ran `n1`.
- **Budget.** `$S/drive.sh budget`. Scores 3, 4, 5 spend the two rounds; the gate `budget` reads `round budget spent`. After `{"rounds":1}` the fourth review scores 9 and the run finishes; `run.json` `round_budget_log` ends with the reason.
- **Changed input.** `$S/drive.sh inputs`. While the first reviewer is held, the flow appends a line to `<run dir>.inputs/results.md`. The next `next` is invalid on `inputs.lock.json`, the gate `input-changed` names that file, and after the answer `inputs.lock.json` logs the reason and the file.

## Gotchas

- A gate is derived from `next` every time the driver ticks; it is not stored. After a restart it opens again from the same files.
- Answering a gate that is not open, or with the wrong kind, answers 404 or 400 and changes nothing.
