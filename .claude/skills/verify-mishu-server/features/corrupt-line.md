# Corrupt line

One damaged line in a session's event file does not hide the conversation. The server lists the session, serves every other event with its old seq number, shows the damaged line as an error marker, saves the original file next to it, and reports the repair once.

## Sub-features

- `corrupt-line-listed` lists the session as `closed` after a restart over a file with one damaged middle line.
- `corrupt-line-events` serves the same number of events over the API and SSE, with seq `1..N`, the damaged line as `{"kind":"error","source":"app"}` and every other event unchanged.
- `corrupt-line-resume` resumes an SSE stream from the seq before the marker and delivers the marker and everything after it.
- `corrupt-line-backup` leaves `<id>.events.jsonl.corrupt-<timestamp>` holding the file as it was, and logs `repaired <path>: line N could not be read and was replaced by a marker; the original is saved as <backup>` once, with no `skipped` line.
- `corrupt-line-continue` appends the next turn from seq `N + 1`.

## How to get to it (user POV)

- Opening Mishu after a disk fault or an editor changed one line of a conversation's `.events.jsonl`. The chat shows the conversation with one error row where the line was.

## Driving it with curl helpers

Preconditions:

- `launch.sh` and `doctor.sh` passed. `S` and `current.env` are loaded.

- **Run it all.** `$S/corrupt-line.sh`. It creates a session, runs two `pong` turns, saves the events over SSE, stops the server with `$S/restart.sh <command>` (which runs the command while the server is down), damages line 3 of `<id>.events.jsonl`, lets `restart.sh` start the server again, then checks every sub-feature above and prints one `PASS` or `FAIL` line each. It exits 1 on any `FAIL`. Evidence is `corrupt-line-summary.txt`, `events-before.jsonl`, `events-after.jsonl`, `events-resume.jsonl`, the file before and the saved `.corrupt-*` copy, and the numbered call files.
- **By hand.** With `export ID`: `$S/restart.sh bash -c 'sed -i "" "3s/.*/{\"seq\":3,/" "$MISHU_VERIFY_DATA/sessions/$ID.events.jsonl"'`, then `$S/call.sh GET /api/sessions` and `$S/sse.sh $ID after 2`.

## Gotchas

- This is the one recipe that writes into the data dir, and only while the server is stopped. The damage stands for a disk fault; no route can make it.
- The marker takes the damaged line's seq. If two lines were glued into one by a lost newline, the marker stands for both and the next event's seq is higher by one.
- A torn last line (no newline) is not damage: it is cut off silently, with no marker and no backup.
- A second run on the same data dir makes a second backup only if the file is damaged again.
