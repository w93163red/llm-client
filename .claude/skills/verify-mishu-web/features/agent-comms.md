# Agent comms

Agents talk to each other through the agent-comms plugin, and this UI shows it. A child session created by `handoff` or `assign` has one home, the sidebar Active list, and one name, its own title. The parent row shows a child-count chip. The parent's tool row and the child's header link to each other. Two right-panel tabs, Tasks and Messages, appear when the session's team has more than one member. There is no Agents tab, tray or team popover.

## Sub-features

- `active-child` lists a running or unseen child in Active with the second line `<Agent>, from <parent title>`. Clicking it opens that child's own transcript.
- `child-chip` shows the child count on the parent row with a tooltip of states. Children are not nested in the sessions list.
- `links` connects a handoff or assign tool row (`child-link`) to the child, and the child's header (`parent-link`, text `from <parent>`) back to the parent.
- `tasks` lists each delegated session of the team with agent, title, status, elapsed time and caller. It is read from `GET /api/comms/teams`. The server has no shared task board, so Tasks shows delegated sessions only.
- `messages` lists the queue for the session from `GET /api/comms/messages?session=` with the states `queued`, `blocked`, `delivered` and `failed`, and the sender and receiver.
- `live` updates both tabs and the Active list from the session list poll (2 s) and the session event stream, with no reload.

## How to get to it (user POV)

- Open a session, ask the agent to hand work to another agent, or to assign it. The child appears under Active in the sidebar.
- The parent's row in the folder list gets a chip with the child count. Clicking it opens the Tasks tab.
- In the chat, the `Handoff to <Agent>` or `Assign to <Agent>` row has an `Open session` link.

## Driving it with drive.ts

Preconditions: `MISHU_VERIFY_MODE=real` or `built`, doctor exit 0. `launch.sh` sets `MISHU_FAKE_AGENT_SLOW_CHUNK_MS` (default 1200) so a `slow` prompt keeps a child busy for about 12 s. Each scenario gives its parent a unique title, so reruns on the same server are safe. Keystrokes go through the composer; the fake agent's `call <tool> <json>` directive makes it call the real MCP tool.

- **Run.** `node scripts/drive.ts "$RUN" real-handoff real-assign real-queue real-blocked`.
- **handoff.** Directive `call handoff {"agent":"fake","prompt":"pong"}`. Exactly one Active row says `Fake agent, from <parent>` in group `unseen`. The parent session row has `child-chip` text `1` and the title `1 subagents: 0 running, 1 done, 0 failed`, and the child has no `session-row`. The tool row has a `child-link` to `#/sessions/<child>`. The tabs read `Shells|Review|Files|Tasks1|Messages`. The Tasks row names `Handoff: pong`, `handoff`, the caller and `done`. Clicking the Active row opens the child, whose `parent-link` reads `from <parent>` and whose first user bubble starts `Task from agent session`. The parent link and the tool row link navigate back and forth.
- **assign.** Directive `call assign {"agent":"fake","prompt":"slow"}`. The child shows in group `running`. Tasks shows it `running`. About 12 s later Messages gets a `delivered` row `Assignment: slow -> <parent>` with the child's text, the parent shows a user bubble starting `Result of a task you assigned`, and the Tasks row turns `done`, all without a reload.
- **queue.** Assign `slow`, read the child id from its Active row, then `call send_message {"to":"<id>","message":"second thing"}`. The Messages row is `queued` with `Queued until Assignment: slow is idle` and the tab chip counts 1. It turns `delivered` when the child goes idle, and the child's transcript has a user bubble that starts `Message from agent session`.
- **blocked.** Assign `edit notes.txt please`. The child is in group `needs-you` with status text `needs you`. A message to it is `blocked` with `Held while <child title> waits for your approval`. The approval card is on the child, not the parent. After `permission-allow_once` in the child, the message is `delivered`.
- **Proof.** Screenshots in both themes (the theme is switched by setting `data-theme`, with no reload): `real-handoff/active-list-{light,dark}.png`, `real-handoff/tasks-{light,dark}.png`, `real-handoff/child-transcript.png`, `real-assign/active-running-{light,dark}.png`, `real-assign/messages-{light,dark}.png`, `real-queue/queued-{light,dark}.png`, `real-blocked/blocked.png`, `real-blocked/delivered-after-approval.png`. The mock run covers the same views in `panel-tabs/tasks.png` and `panel-tabs/messages.png`.

## Gotchas

- Keep one scenario's theme switching free of `page.goto` with a new `?theme=`. Repeated full reloads in one headless Chrome left stale connections and made `fetch` hang in later scenarios.
- A tool row links to its child by matching mode (`handoff` or `assign`) and the exact `prompt` of the call against the child's recorded delegation. After a server restart the delegation record is gone, so the link and the `handoff`/`assign` tag disappear while the session and chip stay.
- The Tasks tab and the chip need the agent-comms plugin to serve `panel.tab` and `sessions.children`. When `GET /api/comms/teams` answers 404 the tabs stay hidden.
- Do not message the fake agent with text that contains `edit`, `slow`, `pong` or the other prompt keywords unless you mean the scripted behavior; a delivered message is a prompt too.
