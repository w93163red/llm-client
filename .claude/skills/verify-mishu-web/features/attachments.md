# Image attachments in the composer

The composer's attach control takes images by paste, drag and drop, or a file picker, and PDFs by the file picker or drag and drop. An image is taken only when the session's agent reports image prompts; a PDF needs no agent capability (it reaches the agent as a link to the stored file), so the control stays enabled for it. The PDF side is in [composer-completion.md](./composer-completion.md). Each image is resized in the browser (long edge 1568 px, at most 3.75 MB), uploaded, and shown as a thumbnail with a remove button. After sending, the user message shows the thumbnails, and a click opens one full size.

## Sub-features

- `gating` keeps the attach control enabled for every agent, because a PDF always works. For an agent that has not reported image prompts the control carries the reason (`data-reason`, and `Attach a PDF. <reason>` as its hover text), and a notice with that reason appears when an image is pasted, dropped or picked, with nothing attached. A PDF picked for that agent is attached. For an agent that reports images the control has no reason and the hover text is `Attach images or a PDF`.
- `paste` and `drop` add an image to the tray (a real Cmd+V of a clipboard image, and a real drag of a file from disk).
- `remove` takes an image out of the tray; `viewer` opens a tray or sent thumbnail full size and closes on Escape.
- `send` sends the images by id; the fake agent confirms the mime type and byte count of the stored file.
- `resize` shrinks a 3136 x 2000 image to 1568 x 1000 before upload.
- `reload` still shows the thumbnails, and the event log holds no `data:` URL.
- `rejection` keeps the draft text and the images, with a composer error holding the agent's reason, when the agent refuses the image.
- `welcome` is the same control on the welcome screen: gated by the picked agent, tray, remove, viewer, and the images go with the first prompt (an image alone is enough to start).
- `delete` removes the session and the files only it used.

## How to get to it (user POV)

- On the welcome screen or in a session, press the plus button or paste an image into the message box, or drop an image file on the composer.

## Driving it with drive.ts

Preconditions: a `real` or `built` run for `attachments`; a mock run for `attach-gating` (the mock's Codex has no capability record, its Claude reports images).

- **Run.** `node scripts/drive.ts "$RUN" attachments` in a real run, `node scripts/drive.ts "$RUN" attach-gating` in a mock run.
- **attachments.** Paste uses `Browser.grantPermissions`, `navigator.clipboard.write` and a Cmd+V key event with the `paste` command. Drop uses `Input.dispatchDragEvent` with a file path. The scenario sends two images, reads the stored files from `$RUN/data/attachments`, compares them with the agent's `saw 2 images: ...` line, reloads, sends a large image, triggers a rejection with the text `rejectimages please`, and finally calls `DELETE /api/sessions/:id` and looks at the data dir. Screenshots `tray.png`, `sent.png`, `rejected.png`.
- **attach-gating.** Opens `s-review` (Codex) and `s-fix-flaky` (Claude) in the mock, then the welcome screen with Claude and with Codex picked. For Codex it checks that the control is enabled with the image reason kept, that a pasted image and a picked image file are refused with that reason, and that `fixtures/secret.pdf` picked through `attach-input` is attached. Screenshots `disabled.png`, `pdf-for-codex.png`, `enabled.png`, `welcome-disabled.png`, `welcome-pdf.png`.
- **welcome-attach.** Real run. Picks the fake agent on `#/new`, pastes, removes, pastes again, drops a file, opens the viewer, sends with text, compares the agent's `saw 2 images` line with the files in `$RUN/data/attachments`, reloads, then starts a second session from an image alone. Screenshots `welcome-tray.png`, `welcome-sent.png`.

## Gotchas

- Fixtures use a random tint per run so a content hash never collides with an earlier run in the same data dir.
- The page needs `Emulation.setFocusEmulationEnabled`, which `launchChrome` sets, or clipboard writes fail with "Document is not focused".
- An image-only message has no text bubble. Wait for `[data-testid="user-images"]`, not `user-bubble`.
