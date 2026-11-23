# Gates

A run stops for the user only at a defined point: the reviewer asked for new data, a budget is spent, or an input changed after it was pinned. The run's `status` is `waiting` and `gates` names the open decision. The answer goes through one route and the run goes on.

## Sub-features

- `gate-new-data` opens on `ask_authors` with the pass, round, task ids and the planner's `tasks.json`, takes one text per task, writes it to `<dir>/<task>.md` as `ask_authors` named it, and refuses a task the gate did not name.
- `gate-budget` opens when `next` is done with a `budget` (`budget-spent` with `meta_refinements`, or `no-good-idea` with `evolution_rounds`, which `scenarios` reaches with `ideas` `none`), names that budget, and raises it through `pipeline.py extend --budget <name> --by <n> --reason`.
- `gate-input-changed` opens on `invalid` with kind `inputs`, names the changed files, and repins through `pipeline.py repin`.

## How to get to it (user POV)

- `GET /api/paper/runs/:id`: `status` `waiting`, `gates[0]` with `kind` and `id`.
- `POST /api/paper/runs/:id/gates/:gate` with the answer for that kind: `{"kind":"new-data","responses":{"t2":"..."}}`, `{"kind":"budget","by":1,"reason":"..."}`, `{"kind":"input-changed","reason":"..."}`.
- The rail entry's badge counts the open gates of all runs.

## Driving it with curl helpers

Preconditions: baseline.

- **New data.** `$S/drive.sh new-data`. Scenario `review` `rebuttal`: the planner writes `t1` (existing data) and `t2` (new data). The gate is `new-data-0-0` for `t2`; after the answer the run finishes, `pass-0/07-paper/rounds/0/author_responses/t2.md` holds the text, a coder ran `t1` and none ran `t2`.
- **Budget.** `$S/drive.sh budget`. Scenario `meta` `refine-always`: after one meta refinement the gate `budget` names `meta_refinements`. After `{"by":1}` the run goes on for a third pass and spends it again; `run.json` `budget_log` ends with the reason and `meta_refinements` is 2. The flow stops the run there.
- **Changed input.** `$S/drive.sh inputs`. While the first reviewer is held, the flow appends a line to the file `best.results` names. The next `next` is `invalid` with kind `inputs`, the gate `input-changed` names that file, and after the answer `pass-0/07-paper/inputs.lock.json` logs the reason and the file.

## Gotchas

- A gate is derived from `next` every time the driver ticks; it is not stored. After a restart it opens again from the same files.
- Answering a gate that is not open, or with the wrong kind, answers 404 or 400 and changes nothing.
