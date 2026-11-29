# Working in Mishu

Develop each change in an isolated subsession and Git worktree. Run the checks for that feature before treating it as ready to integrate.

| Recurring mistake | How to catch it |
| --- | --- |
| Middle dot in source, markup, styles, or fixtures | Run `npm run lint` and `npm test -- test/banned-characters.test.ts`. Use a comma or separate elements. |
| A work group hides replies or its header cannot be clicked again after expanding | Run `npm test -- apps/web/test/work-group.test.tsx` and the `real-work-group` browser scenario. Start at the bottom of a chat, expand a group taller than the viewport, and click the same header to collapse it. |
| A subagent row opens the wrong transcript or loses the child's steps | Run `npm test -- apps/web/test/subagent-session.test.ts` and the `real-subagent-session` browser scenario. |
| A visual change is approved from code or an unmatched screenshot | Capture, inspect, and share before and after screenshots of the same state, theme, and viewport for review. Include affected desktop and narrow layouts. |

Use the repo's [browser verification harness](.claude/skills/verify-mishu-web/SKILL.md) for the browser scenarios.
