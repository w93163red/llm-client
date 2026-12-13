# Folder picker

The New session screen shows the project folder as a selector in the composer bar, after the attach button and before the agent settings control. It opens a popover with a Folder path input, a Recent list of the folders of existing sessions, and a Browse row. Browse opens the native macOS folder panel inside the Mishu app. In a plain browser, or in a shell with no panel, it opens an in-page browser that lists folders from the server. Typing a path still works.

## Sub-features

- `folder-trigger` is the selector in the composer bar: a folder icon, the folder name (the last two path parts when two recent folders share a name), a chevron. Its `aria-label` is `Folder: <full path>` and its title is the full path. With no folder it reads `Choose folder`. A path that is not absolute shows the name in the error color, and the title adds the reason beside the failure line above the bar.
- `folder-popover` opens below the selector. It holds `folder-path-input` (labelled `Folder path`, Enter closes the popover), the `Recent` header with its rows, and `folder-browse`.
- `browse` is the Browse row (`folder-browse`, text `Browse…`). It closes the popover, then the page asks `POST /__mishu/pick-folder`, passing the typed folder as the start when it is absolute. A chosen path becomes the folder, Cancel leaves it, and any other answer (missing route, 501, a page, a network failure) opens the in-page browser.
- `folder-browser` is the in-page dialog (`folder-browser`). It starts at the server's home folder, lists directory names only (`folder-entry`), opens a subfolder on a click, goes up (`folder-up`) and home (`folder-home`), hides hidden folders until the `folder-hidden` switch (`role=switch`) is on, and chooses the folder it shows (`folder-choose`). Tab and Shift+Tab stay inside it (Base UI focus guards; the scenario presses the real key). Cancel, Escape and a click on the mask close it and leave the folder as it was, and focus returns to the selector.
- `recent` is a list of up to five rows (`recent-folder`, in `recent-folders`), the folders of existing sessions, newest first, including the current one. A row shows the name, the full path as a caption, and a check (`aria-checked`) on the current folder. A click sets the folder and closes the popover. With no sessions the section is absent.
- `typing` still works: the path input is a plain input.

## How to get to it (user POV)

- Open `#/new`, click the folder name in the composer bar, then Browse.

## Driving it with drive.ts

- Mock run: `node scripts/drive.ts "$RUN" folder-picker`. The mock server has no shell, so Browse opens the in-page browser on a fixed tree under a demo home folder. It checks light and dark, the selector and its title, no folder row or chip above the composer, the popover, the Recent rows and their check, the hidden toggle, subfolders, up, home, choose, Cancel, Escape, focus return to the selector, a recent pick that closes the popover, typing, and the error color of a relative path. Screenshots: `folder-picker/{light,dark}-welcome.png` (popover closed), `-popover.png` (open), `-browser.png`, `dark-subfolder.png`, `typed.png`.
- Real run: `bun run --cwd apps/web build`, launch with `MISHU_VERIFY_MODE=real`, then `node scripts/drive.ts "$RUN" real-folder-picker`. It starts the real server behind the shell stand-in with a fixture HOME (`Documents`, `Projects/app`, `Projects/.git`, `.ssh`, `notes.txt`). With the stand-in answering the route it checks a chosen path, the typed start passed to the shell, a cancel, the Recent list showing the new default once with its check, and a session started in the chosen folder. With the stand-in answering 501, and with the route unanswered, it checks that the in-page browser lists the real home with folders only, then hidden folders, subfolders, up, an empty folder, choose and Cancel, and that a file path is refused with no content in the answer.
- The native panel itself is checked in the shell skill: `$S/drive.sh folder-dialog`.

## Gotchas

- The in-page browser starts at the home folder on purpose, not at the typed folder.
- Do not point a drive at the real HOME of the machine: the real scenario sets its own HOME so screenshots show fixture folder names only.
- `real-folder-picker` needs a built `apps/web/dist` because the stand-in serves it.
