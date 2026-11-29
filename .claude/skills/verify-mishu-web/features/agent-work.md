# Agent work: task list, subagents and delegated sessions

The user sees at a glance what the agent has delegated and what it plans: a task list, its subagents (running and finished) and the sessions Mishu itself started for it. Decisions AW1 to AW12 in `docs/decisions.md`.

## Sub-features

- The first side panel tab is `Work`. It shows the task list, subagents, delegated sessions and background shells. The chip counts shells plus running agents, or shells plus open tasks when no agent is running.
- Task list: one row per item (pending, in progress, done, stopped), from the latest plan the agent sent; OpenCode's `todowrite` calls are read the same way.
- Subagents: type, description, state (running, done, failed, stopped), `background` tag, steps, tokens, duration and the result. Running subagents appear first. A background subagent stays visible after its Task call returns. Click a subagent to open its session view. See [Subagent session](./subagent-session.md).
- Delegated sessions: the sessions this one started with handoff or assign, as links.
- The strip above the composer shows the current task or `Plan`, plus `N left`. It opens Work and disappears when there are no open tasks.
- Stop: a running subagent and an item in progress show as stopped; a reload replays the same.
- Text a background subagent sends after the turn closed gets its closing event, so no caret sticks (GWF2).

## How to get to it (user POV)

Ask the agent for work that needs subagents or a task list. With the fake agent: `run-agent-work`, with options `hold` (both subagents stay running until Stop), `late` (the background subagent reports after the turn ended), `todowrite` (OpenCode's shape) and `codex` (Codex's Start, wait and Complete subagent calls).

## Drive

```bash
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-agent-work
```

Needs a real run (fake agent). The unit tests are `apps/web/test/agent-work.test.ts` and `agent-work-ui.test.tsx`.

## Done when

The checks pass and the screenshots (`a-done`, `b-running`, `b-subagent-session`, `b-stopped`, `c-late`, in light, dark and at 360 px) were looked at.
