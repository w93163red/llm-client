# Subagent session

Clicking a subagent opens that subagent's own session view. In the parent transcript a subagent is one row (type, description, state, step count, elapsed); its steps are not drawn there. Decisions SS1 to SS12 in `docs/decisions.md`.

## Sub-features

- The row sits outside any work group. A failed or waiting step inside a subagent never opens or reddens a group of the parent; only the parent's own steps do.
- A click on the row, or on a subagent row in the Work tab, opens `#/sessions/<id>/subagent/<toolCallId>`. For Codex, both rows open the child thread recorded by the spawn. The view reads its messages and tool calls from Codex and refreshes while the subagent runs.
- The view: a header (back link named after the parent session, type, description, state, `background`, step count, elapsed), the Task prompt as the opening message, the steps grouped as in a session, and the report (`SubagentHandback`, or the result of a foreground Task) as the answer. Read only: a note replaces the composer; an approval for a step of the subagent shows its approval card.
- It follows the parent's live stream: a running subagent shows `running` and its steps arrive while the view is open. A reload on the address replays it.
- Back: the header link, or the browser back button.
- A search hit on a step inside a subagent opens the view at that step; going back does not pull the user in again.

## How to get to it (user POV)

With the fake agent: `run-agent-work fail` (two reads of the parent, a failed step in each subagent), `run-agent-work slow` (the subagents work for 4 s before their steps arrive), `run-agent-work hold`.

## Drive

```bash
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-subagent-session
```

Needs a real run (fake agent). The scenario exports `chrome = {}`, so it gets its own Chrome; two scenarios in one Chrome after `real-agent-work` hung the browser in this work (see the decision log), and `real-agent-work` and `real-work-group` own theirs for the same reason. The unit tests are `apps/web/test/subagent-session.test.ts` (with a fixture cut from a real Claude Code log) and `subagent-session-ui.test.tsx`.

## Done when

The checks pass and the screenshots (`a-parent`, `b-subagent`, in light, dark and at 360 px, `c-from-work-tab`, `d-search-hit`, `e-running`, `e-done`, `f-stopped`) were looked at.
