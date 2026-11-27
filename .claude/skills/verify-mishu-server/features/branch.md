# Edit, rewind and retry

A user edits an earlier message, rewinds the conversation (and the files) to before a message, or retries the last reply. Each makes a new session that holds everything before that message, so the agent's memory matches what the screen shows, and the original session stays as it was.

## Sub-features

- `branch-edit` sends `POST /api/sessions/:id/branch` with `action` `edit` and the new `text`: a new session, `201`, with `session.branch` naming the source, the carried events flagged `carried`, one `branch` event, then the edited message. The agent in the new session remembers the messages before it and not the replaced one.
- `branch-rewind` with `action` `rewind` sends nothing and returns the original text as `draft`. With `files` `restore` it also puts the working folder back to the snapshot taken before that message, and `session.branch.undoSnapshot` names the folder as it was before the restore.
- `branch-retry` with `action` `retry` sends the same text and attachments again.
- `branch-preview` is `GET /api/sessions/:id/branch-preview?userId=`: how the agent's memory would be rebuilt (`forked`, `replayed`, `fresh`) and the files a restore would change.
- `branch-undo-files` is `POST /api/sessions/:id/branch/undo-files`: allowed until the branch gets its next message.
- `branch-refusals` answers 409 while the source runs ("stop the turn first") or is a sub-session, 404 for a message that is not in the session, 400 for an edit with no text, a message an agent sent, or a file restore with no snapshot.
- `branch-resume` keeps the carried events, their seq numbers and the stream cursor across a server restart, and the forked agent session loads again with no repeated message.

## How to get to it (user POV)

- The hover bar and the context menu of a message in the transcript: Edit, Rewind to before this message, Retry (under the last reply).

## Driving it with curl helpers

Preconditions: a launched run (`$S/launch.sh`). For the fake agent launch with `MISHU_FAKE_FORK=1` (the fake agent then cuts its memory at a message like Claude Code and Codex do).

`$S/branch.sh fake` runs every sub-feature above and prints `PASS` or `FAIL` per check. Real agents: `MISHU_REAL_CLAUDE=1 $S/branch.sh claude` after `MISHU_VERIFY_REAL_AGENTS=1 $S/launch.sh` (the same for `codex` and `opencode`); `pi` needs a launch without `MISHU_VERIFY_REAL_AGENTS` and `MISHU_REAL_PI=1`, and copies `models.json` and `settings.json` of `~/.pi/agent` into the scratch HOME. For a real agent the script asks "list every code word I asked you to remember" after an edit, after a rewind and after a restart, and checks the answer.

## Gotchas

- The checkpoint event after each user message holds the snapshot taken before the agent starts. A folder such as `/tmp` or the home folder is refused and writes no event.
- Claude Code, Codex and Pi cut their memory at a message (`context` `forked`); OpenCode cannot, so its branch is `replayed`: a new agent session that is sent the earlier messages as text with its first prompt.
