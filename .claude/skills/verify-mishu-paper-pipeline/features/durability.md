# Restart and disable

A run lasts for days and must not start a step twice. Each role session carries its step key, so after a server restart or after the plugin is enabled again the driver finds the session for the step instead of starting another one. A session cut by a restart counts as one ended attempt.

## Sub-features

- `restart-cut` counts a role session that a SIGKILL cut as one attempt (`state` `cut`) and starts one fresh session for the step after the restart.
- `restart-once` leaves every other step with one session.
- `reapply-watch` keeps watching a working role session across disable and enable of `paper-pipeline`, without starting a second one.
- `reapply-404` answers the paper routes with 404 while the plugin is off.

## How to get to it (user POV)

- The server dies or restarts; the next start reads `<data dir>/paper-pipeline/runs.json`, the session store and the comms queue.
- `POST /api/plugins/paper-pipeline/disable` and `POST /api/plugins/paper-pipeline/enable` from loopback, or the plugin manager.

## Driving it with curl helpers

Preconditions: baseline. `restart` kills the server, so run it last.

- **Disable and enable.** `$S/drive.sh reapply`. While the first limitation extractor is held, disable answers `disabled`, `GET /api/paper/runs/:id` answers 404 `the paper-pipeline plugin is not running`, enable answers `active`, the extractor is `working` again and there is one child with its key. After the release the verifier starts next.
- **Restart.** `$S/drive.sh restart`. While the first extractor is held, `crash.sh` and `relaunch.sh`. Round 0 of 3.1 lists two extractor sessions, `cut,working`. After the release the keys start with the extractor twice, then the verifier.

## Gotchas

- Agent comms is a dependency: disabling it needs `{"cascade":true}`, which stops paper-pipeline too, and enabling it with `{"cascade":true}` starts both again.
- A second cut of the same step opens the stalled gate; the unit test `driver.test.ts` covers that case, this skill does not.
