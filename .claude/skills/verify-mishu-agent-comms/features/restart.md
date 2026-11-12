# Restart

Waiting messages and lost assign results survive a crash of the server. A message is final once the receiver's transcript holds a `user` event carrying the message id. A restart never prompts such a message again, so no transcript holds a message twice and the agent gets each message at most once.

## Sub-features

- `restart-queued` delivers a message that was waiting when the server got SIGKILL, once, after the restart.
- `restart-commit` marks a message delivered without prompting it again when the server died after the transcript write and before the prompt.
- `restart-assign` sends the caller one `result` message, `session <child> (fake) was interrupted by a server restart before it answered.`, for an assign whose child was running when the server died. A second restart sends no second one.
- `restart-gone` fails a message whose receiver was deleted while the server was down, with `reason` `receiver-gone`.

## How to get to it (user POV)

- The server dies or is restarted. The next start reads `<data dir>/comms/messages.jsonl`.
- `GET /api/comms/messages?session=<id>` shows `delivered` or `failed` with `reason`.
- The receiver's SSE transcript has one `user` event with `commsId` set to the message id.

## Driving it with curl helpers

Preconditions: baseline. Each flow kills the server, so run them after the other flows (`drive.sh all` does).

- **Run it.** `scripts/drive.sh restart`, or one of `restart-queued`, `restart-commit`, `restart-assign`, `restart-gone`.
- **Kill and start again.** `scripts/crash.sh` sends SIGKILL to the node server and its process tree and waits until the port is free. `scripts/relaunch.sh [NAME=value ...]` starts `npm run dev:server` on the same data dir and port with those extra variables. `scripts/relaunch.sh --expect-exit NAME=value` waits for the server to die instead of answering.
- **Queued.** A child prompts `call send_message {"message":"..."}` while its root runs `slow`. The message is `queued`. `crash.sh`, `relaunch.sh`: the root is reopened and the message turns `delivered`. A second crash and relaunch change nothing, and the root's transcript holds the text once.
- **Commit.** As above, then `crash.sh` and `relaunch.sh --expect-exit MISHU_DEV_FAILPOINT=comms-before-prompt`. The failpoint kills the server with SIGKILL right after the user event is on disk and before `session/prompt` goes out. `relaunch.sh` again: the message is `delivered`, the transcript has one `user` event with that `commsId` and no assistant event after it, and the root stays `closed`.
- **Assign.** A root prompts `call assign {"agent":"fake","prompt":"slow"}`. While the child runs, `crash.sh` and `relaunch.sh`. One `result` message from the child arrives, `delivered`, and the team node of the child has `endedAt`.
- **Gone.** As in Queued, then `crash.sh`, `rm <data dir>/sessions/<root>.json`, `relaunch.sh`. The root is absent from `GET /api/sessions` and the message reads `failed`, `receiver-gone`.

## Gotchas

- Deleting the session file is the one write into the data dir that this skill makes. Mishu has no delete route, and a session whose file is gone or unreadable is the case `receiver-gone` covers.
- `MISHU_DEV_FAILPOINT` is read only by `acpRuntime` and kills the server at the first comms delivery. Never set it for a run you want to keep.
- The agent of a session that was running when the server died gets no second prompt. Its turn is cut like any user turn cut by a crash.
