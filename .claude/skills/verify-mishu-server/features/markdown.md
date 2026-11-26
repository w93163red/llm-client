# Markdown preview routes

A client lists the Markdown files in a session's folder, reads one as text and loads the images it shows, all through the session's own routes. The server resolves every path against the real folder of the session, so a path that leads outside it is refused and its bytes are never sent. A client polls with the size and mtime it already holds and gets no text back while nothing changed.

## Sub-features

- `markdown-list` (`GET /api/sessions/:id/markdowns`) lists `.md` and `.markdown` files of any case, newest first, as `{files:[{path,size,mtimeMs}], truncated}`. It honors `.gitignore` files at the root and in folders (negation and folder rules too), skips `node_modules`, `.git`, `.hg`, `.svn`, `.venv` and `__pycache__`, goes six folders deep, does not list a symlink, and returns at most 300 files with `truncated` true past that.
- `markdown-read` (`GET /api/sessions/:id/markdown?path=&known=`) returns `{path,size,mtimeMs,text}` for a relative or absolute path. `text` is null when `known` equals the current `size:mtimeMs`. A file that `.gitignore` hides from the list is still read by name.
- `markdown-limits` answers 400 for a file that is not `.md` or `.markdown`, a folder, a file with a NUL byte and a file over 2 MiB (exactly 2 MiB is read), 404 for a missing file and 400 for a request with no path.
- `markdown-confine` answers 403, with no file bytes in the body, for `..`, `%2e%2e/`, an absolute path outside the folder, a symlink to a file outside it and a symlinked folder that leads outside it.
- `markdown-media` (`GET /api/sessions/:id/media?path=`) serves png, jpg, jpeg, gif, webp, avif, bmp and svg of the folder with their content type, `x-content-type-options: nosniff` and a `content-security-policy` that starts with `sandbox;`. It answers 400 for another extension and 403 outside the folder.
- `markdown-session` answers 404 on all three routes for a session that does not exist.

## How to get to it (user POV)

- Open the Markdown tab of a session in the right panel: the file list comes from `markdowns`, the page from `markdown`, and the images in the page from `media`.
- Edit the file in an editor or let the agent change it; the open page follows because the client asks again with its stamp.
- Click a `.md` path in the transcript to open it in the tab.

## Driving it with curl helpers

Preconditions: a run from `launch.sh`, doctor passing. `S` and `current.env` are loaded.

- **Whole recipe.** `$S/markdown.sh` builds its own folders under the run's scratch dir (`markdown.XXXXXX/md`, `cap` and `secret`, never a path of the user), creates a fake-agent session with `cwd` set to each, prints one `PASS` or `FAIL` per check, writes `markdown-summary.txt` and exits 1 on a failure.
- **List.** `$S/call.sh GET /api/sessions/$ID/markdowns | jq -c '[.files[].path]'` shows the order. The script gives each file its own mtime with `touch -t` so the order is fixed, and builds a root `.gitignore` (`ignored.md`, `build/`, `*.draft.md`, `!keep.draft.md`) and a `sub/.gitignore` (`local.md`).
- **Read and known.** `$S/call.sh GET "/api/sessions/$ID/markdown?path=notes.md"`, then the same with `&known=<size>:<mtimeMs>` for `text: null`. The script rewrites the file to the same size with a later mtime, and then to a longer text, and reads again each time.
- **Confinement.** The script puts `secret/outside.md` and `secret/outside.png` beside the folder, holding a random marker, with `leak.md` and `leak.png` as symlinks to them and `linked` as a symlink to the `secret` folder. Every refusal check greps the response body for the marker.
- **Media.** `curl -D` keeps the headers in `media-png.headers.txt` and `media-svg.headers.txt`.
- **Cap.** 305 files in `cap`, the five oldest by mtime must be the ones left out; after deleting those five, 300 files must give `truncated` false.
- **Evidence.** `markdown-summary.txt`, the `NN-GET-*` request, status and response files, `media-*.headers.txt`.

## Gotchas

- The dev server reads the source at start, so after a change under `plugins/writing` or `apps/server/src/writing.ts` run `cleanup.sh` and `launch.sh` again before `markdown.sh`. The same goes for a deliberate break that proves a check is not vacuous.
- The `known` stamp is the raw `size:mtimeMs`. The script sets mtimes with `touch -t`, which gives whole seconds, so `jq` prints the number exactly as JavaScript does. A file written without `touch` can have a fractional mtime that a stamp built from `jq` output may not match.
- Directories are never listed, and neither is a symlink to a file. The list cannot show a file that lives outside the folder, but a read of a symlink whose target is inside the folder works.
- The 2 MiB file in section 6 puts about 2 MiB of response JSON into the evidence directory.
