# Work groups and subagents in the transcript

The transcript shows assistant replies in order, with collapsible work groups between them. A subagent has its own row and its steps appear in its session view (`subagent-session.md`). See decisions GW1 to GW10 in `docs/decisions.md`.

## Sub-features

- Consecutive thinking, tool calls, and plans can share a collapsible group. Every assistant reply stays visible in transcript order.
- The header shows the current step while a group runs. A finished group shows counts by kind, such as "Thought, read 3 files, ran 4 commands".
- A tool waiting for approval opens its group by default. The user can collapse it while the approval card stays visible. The header says `failed` (error tone) only when the last tool of the group failed, so the agent did not recover. A failed tool followed by a successful one leaves the header quiet, and the failed row keeps its own red marker inside the open group. A failed tool never changes whether the group is open.
- Manually expanding a work group pauses automatic scrolling so the same header stays in view for collapsing it again.
- A search jump into a collapsed group opens it and lands on the row.
- A row the user opened or closed (work group, tool row with its diff, thinking, plan) keeps that choice when the user switches to another session, the Plugins page or Settings and comes back. The choice lives in memory for the page's life, so a reload returns every row to its default. Scenario `real-keep-collapsed`.
- Subagent steps (Claude Code `parentToolUseId`, OpenCode child session) are not drawn in the transcript; the Task row is one row outside any group, and a failure inside a subagent does not open a group of the parent.

## How to get to it (user POV)

Send any prompt that makes the agent use tools. With the fake agent: `run-work`, `run-work fail`, `run-work retry` (a failed command, then the same command succeeding), `run-work ask`, `run-work hold`, `run-work long`, `run-subagents`, `run-subagents hold`.

## Drive

```bash
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-work-group real-keep-collapsed
MISHU_REAL_WORK_GROUPS=1 node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-agent-work-groups
```

`real-work-group` needs a real run (fake agent). `real-agent-work-groups` needs a run launched with `MISHU_VERIFY_REAL_AGENTS=1` and spends Claude Code, Codex and OpenCode quota. `.claude/skills/verify-mishu-server/scripts/subagents.sh` checks the event log side.

## Done when

The checks of both scenarios pass and the screenshots (collapsed, expanded, light, dark, 360 px) were looked at.
