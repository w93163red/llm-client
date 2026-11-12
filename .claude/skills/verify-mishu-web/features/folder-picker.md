# Folder picker

Next to the folder field of the New session screen, Browse lets the user choose a folder. Inside the Mishu app it opens the native macOS folder panel. In a plain browser, or in a shell with no panel, it opens an in-page browser that lists folders from the server. Folders of existing sessions are offered as one-click chips, and typing a path still works.

## Sub-features

- `browse` is the Browse button (`folder-browse`). The page first asks `POST /__mishu/pick-folder`, passing the typed folder as the start when it is absolute. A chosen path fills the field, Cancel leaves it, and any other answer (missing route, 501, a page, a network failure) opens the in-page browser.
- `folder-browser` is the in-page dialog (`folder-browser`). It starts at the server's home folder, lists directory names only (`folder-entry`), opens a subfolder on a click, goes up (`folder-up`) and home (`folder-home`), hides hidden folders until `folder-hidden` is ticked, and chooses the folder it shows (`folder-choose`). Cancel, Escape and a click on the mask close it and leave the field as it was.
- `recent` is a row of up to five chips (`recent-folder`), the folders of existing sessions, newest first, without the one already in the field. Two folders with the same name show their last two path parts. The full path is the title.
- `typing` still works: the field is a plain input.

## How to get to it (user POV)

- Open `#/new` and click Browse.

## Driving it with drive.ts

- Mock run: `node scripts/drive.ts "$RUN" folder-picker`. The mock server has no shell, so Browse opens the in-page browser on a fixed tree under a demo home folder. It checks light and dark, the hidden toggle, subfolders, up, home, choose, Cancel, Escape, focus return, recent chips and typing. Screenshots: `folder-picker/{light,dark}-welcome.png`, `-browser.png`, `dark-subfolder.png`, `typed.png`.
- Real run: `npm -w apps/web run build`, launch with `MISHU_VERIFY_MODE=real`, then `node scripts/drive.ts "$RUN" real-folder-picker`. It starts the real server behind the shell stand-in with a fixture HOME (`Documents`, `Projects/app`, `Projects/.git`, `.ssh`, `notes.txt`). With the stand-in answering the route it checks a chosen path, the typed start passed to the shell, a cancel, and a session started in the chosen folder. With the stand-in answering 501, and with the route unanswered, it checks that the in-page browser lists the real home with folders only, then hidden folders, subfolders, up, an empty folder, choose and Cancel, and that a file path is refused with no content in the answer.
- The native panel itself is checked in the shell skill: `$S/drive.sh folder-dialog`.

## Gotchas

- The in-page browser starts at the home folder on purpose, not at the typed folder.
- Do not point a drive at the real HOME of the machine: the real scenario sets its own HOME so screenshots show fixture folder names only.
- `real-folder-picker` needs a built `apps/web/dist` because the stand-in serves it.
