# Back edges and the canned scenarios

A run turns back twice in the paper. After the Ablation critic or the Meta-review says Refine, the Full-set engineer refines the best idea, the I2 filter checks it, and the Result comparison decides. A refinement that wins starts a new pass with new session keys, from the ablation planner; one that loses goes on (ablation) or ends the run with the earlier outputs (meta). Each back edge runs at most once. Mishu starts every one of these sessions from `next` alone, so a run with any canned scenario starts exactly the sessions the upstream's own driver starts.

## Sub-features

- `ablation-wins` runs the Ablation critic's back edge (`full-set-engineer` refine, `spec-checker` and `result-comparison` critics, in stage `ablation` of pass 0), then pass 1, cause `ablation-refine`, from `p1/ablation/r0/ablation-planner` to the audits, and exports pass 1.
- `meta-loses` runs the Meta-review's back edge in stage `meta` of pass 0; the comparison says not better, no `p1/` key starts, the audits run on pass 0, and the run ends `refinement-lost` with the pass 0 export.
- `back-edge-once` keeps each back edge to one run: with `ablation` `refine-always` the critic refines in both passes and the engineer runs once.
- `scenarios` matches `canned_run.py` for every other option: `ideas` `stuck` (the subset engineer's two rounds) and `none` (the `evolution_rounds` budget gate), `spec` `flag-s0` (the I2 filter drops an idea before selection) and `flag-refine`, `ablation` `refine-loses`, `meta` `refine-wins`, `method` `misaligned` (the method writer's copy is the export), `scores` `mismatch` (I1 fails and the run still exports) and `none`.
- `trajectory` answers `GET /api/paper/runs/:id/trajectory` with the run and `pipeline.py status`: its session keys are the keys Mishu started, and its passes, next step and export are the run view's.

## How to get to it (user POV)

- Start a run as in [run.md](./run.md); the role sessions decide where it goes. The run view's `passes[].cause` reads `start`, then `ablation-refine` or `meta-refine`.
- `GET /api/paper/runs/:id/trajectory` gives `{ run, trajectory }`; the run screen (task V1) reads it.

## Driving it with curl helpers

Preconditions: baseline.

- **Ablation refinement that wins.** `$S/drive.sh ablation-wins`. Scenario `{"ablation":"refine-wins"}`. Passes `0 start limitations,1 ablation-refine ablation`, export `pass-1/07-paper/paper/main.pdf`, the trajectory's `result-comparison` says `better` `true`.
- **Meta refinement that loses.** `$S/drive.sh meta-loses`. Scenario `{"meta":"refine-loses"}`. `finished refinement-lost start 0 pass-0/07-paper/paper/main.pdf`, `better` `false`, the last key `p0/score-audit/r0/score-reproducer`.
- **Every other scenario.** `$S/drive.sh scenarios`. Each run is compared with `python3 -I canned_run.py <dir> <the same option>` in the scratch folder.

## Gotchas

- The comparison is by set; parallel sessions start in the order `next` lists them and can end in any order.
- `canned_run.py` writes `52.0` where Mishu's JSON says `52`; the drive compares numbers after `jq`'s `. + 0`.
- `ideas` `none` ends with a budget gate, not `finished`; the flow waits for either.
