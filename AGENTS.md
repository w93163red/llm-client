# Working in Mishu

Develop each change in an isolated subsession and Git worktree. Run the checks for that feature before treating it as ready to integrate.

| Recurring mistake | How to catch it |
| --- | --- |
| Middle dot in source, markup, styles, or fixtures | Run `bun run lint` and `bun run test test/banned-characters.test.ts`. Use a comma or separate elements. |
| A work group hides replies or its header cannot be clicked again after expanding | Run `bun run test apps/web/test/work-group.test.tsx` and the `real-work-group` browser scenario. Start at the bottom of a chat, expand a group taller than the viewport, and click the same header to collapse it. |
| A subagent row opens the wrong transcript, loses steps, or changes identity when it resumes | Run `bun run test apps/web/test/subagent-session.test.ts` and the `real-subagent-session` and `real-agent-work` browser scenarios. |
| Directory hover misses part of the row, a chat attachment link replaces the chat, or New Session context values include units | Run `shell-layout` for directory hover, `attachments` for links, and `bun run test apps/web/test/new-session.test.tsx` for the context picker. |
| A visual change is approved from code or an unmatched screenshot | Capture and inspect before and after screenshots with the same state, theme, and viewport. Include affected desktop and narrow layouts. Show these screenshots to the user and wait for their visual confirmation before merging. |

Use the repo's [browser verification harness](.claude/skills/verify-mishu-web/SKILL.md) for the browser scenarios.
