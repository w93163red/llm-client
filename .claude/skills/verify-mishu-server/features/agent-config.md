# Agent config options

A client reads the config options an agent advertises from the session (`configOptions`: id, category, type, current value, the values on offer), changes one with `POST /api/sessions/:id/config`, gets the full options back, and finds the confirmed choices again after a server restart. A new session starts on the last confirmed choices, an effort carries between agents by category, and a permission mode is never inherited.

## Sub-features

- `options-stored` lists the options in the agent's order with their categories; a boolean stays a boolean because Mishu advertises `session.configOptions.boolean`.
- `confirmed` saves the value the agent reports, not the one sent: `fast` true on `fake-fast` is saved as false.
- `validation` answers 400 for an unknown setting or a value the agent does not offer.
- `restore-order` saves `thinking_level` before `model`, restarts the server and gets model, then effort, then fast mode back with no error event.
- `inherit` starts a new session on the confirmed model, effort and fast mode.
- `carry` shows Codex's options and a custom `collaboration_mode` category, no error for an effort Codex does not offer, and an effort chosen in Codex carrying to the other agent whose effort has another id.
- `mode` keeps an explicit mode, saves a changed mode as `agentMode`, never inherits it, and sets and restores a mode that is only a session mode.

- `model-before-session` reads the models of an agent that already ran from `GET /api/agents/:id/model` (null for an agent that never ran, 404 for an unknown one), creates a session with `model`, checks the create reply, the stored session and the agent itself, a model the agent does not offer (the remembered one stays, no error), an empty model (400), and the route after a restart.

## How to get to it (user POV)

- `GET /api/agents/:id/model` (the select option with `category: "model"` of the newest session of that agent, current on the remembered value, or `null`), `POST /api/sessions` with an optional `model`, `GET /api/sessions` (`configOptions`, `config`, `agentMode`) and `POST /api/sessions/:id/config {"configId","value"}`, where `value` is a string or a boolean.

## Driving it with curl helpers

Preconditions: launch with both fake profiles: `MISHU_DEV_FAKE_CODEX=1 MISHU_DEV_FAKE_MODES=1 $S/launch.sh`. `launch.sh` records them and `restart.sh` reuses them.

- **Run.** `$S/agent-config.sh`, then `$S/cleanup.sh`. Expect `0 failed`.
- **Evidence.** `agent-config-summary.txt` has one `PASS` or `FAIL` line per check, with the numbered request and response files and the `sse-*.txt` frames of the sessions.
- **By hand.** `$S/call.sh POST /api/sessions/$ID/config '{"configId":"fast","value":true}'` returns `{"ok":true,"options":[...]}`.

## Gotchas

- The fake agent offers `high` and `max` only on `fake-smart`, and keeps Fast mode off on `fake-fast`.
- The defaults live in `agent-defaults.json` in the data dir, so a launch with a fresh data dir starts from the agent defaults.
- `crash` and a restart both reset the fake agent's settings on `session/load`; the restart is the stronger proof because nothing from the old process survives.
