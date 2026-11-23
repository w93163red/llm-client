# Mishu as the paper pipeline app

Status: design, 2026-11-23. The build tasks in "Tasks" start from this document. Nothing here is built yet.

## Mission

Mishu runs the ScientistTwo research pipeline (arXiv 2609.19644) on the user's own research problem. The roles come from `ying-selab/paper-auto-research`. The user is the author: Mishu stops at defined points and waits for the user's decision. Everything else in Mishu (ACP sessions, agent comms, skill review, the LaTeX panel, the terminal) exists to serve that run.

## Decided

The user settled these on 2026-11-23. The build tasks follow them and do not reopen them.

- **Take the steps from the paper.** "第一阶段怎么可能是写作？先去提取scientisttwo 当中论文所说的步骤 而不是自己去猜" (a run starts where the paper starts; take the steps from the paper, never guess). The stages are Table 1, in order: groups 3.1 to 3.6, eleven stages, each a candidate, a critic and a refine step. A run always starts at 3.1, Finding limitations, from a target paper. No entry, in the UI or the API, starts a run at writing. The `peer-review-drafting` `next` contract is a test harness for the driver and nothing else.
- **A plugin.** "需要走plugin 去实现，而不是跟app 深度耦合" (build it as a plugin, not deeply coupled to the app). The plugin is `plugins/paper-pipeline`. Its UI ships in `plugins/paper-pipeline/src/client/` behind the `./client` export. The web app gets only the generic loader (O4 to O6).
- **Headless.** "需要支持headless 部署 我准备放到server 上" (it must support headless deployment; the user will run it on a server). No path may need the desktop shell or a local file chooser, and a run of days must survive a server restart. See "Headless deployment".
- **Review across sessions, through ACP.** "可以跨session 进行review 通过acp" (review works across sessions, through ACP). Every role runs in its own ACP session, started through agent-comms `askAgent` as a child of the run session. Critics are role sessions too.
- **Gemini roles run on OpenCode,** set to Gemini 3.6 Flash. There is no Gemini CLI agent.
- **An agent per role, not a model per role.** Each role names an agent, and the session uses that agent's default model. A model per role needs an optional `config` on `askAgent` and `CreateSessionRequest`, applied before the first prompt (CAO's `model` override on `assign`). That is later work.
- **Critics are not read-only.** The upstream critics write their own verdict file, and Mishu reads that file. Running critics read-only, with the verdict as schema'd output (codex-plugin-cc), is later work and needs the upstream to accept a verdict that Mishu writes.
- **Stop points.** A run stops for the user only when new data is needed, an input changed, the round budget is spent, or a session ended without its artifact (`stalled`, on the second time). The paper is fully autonomous, but the user's papers use real data and human judgment the paper does not model. A run does not stop after every review.
- **The run directory is the single source of truth.** Mishu keeps only the run registry and the settings.
- **The upstream stages are written in the upstream repo.** The missing stages (3.1 to 3.4, 3.6, I1, I2, I4) are skills with a `next` contract like `loop.py`, written in a local clone of `ying-selab/paper-auto-research` on branch `mishu-stages`. Agents draft them, the user reviews and pushes, and nobody else pushes. Mishu stays pull-only and runs them after a sync.
- **No middle dot (U+00B7)** anywhere in the repo. A lint rule and a repo test enforce it.

## How the paper's pipeline turns

Source: section 3, Table 1, Figure 4 and Appendix A.2 of the paper. The paper publishes no code and no prompts (the project site, scientist-two.github.io, links only the arXiv page and a demo video).

Every stage is one loop, given in the paper's Figure 4:

```python
def stage(candidate, critic, refine, max_rounds):
    for _ in range(max_rounds):
        verdict, feedback = critic(candidate)
        if verdict == "accept": return candidate
        elif verdict == "refine": candidate = refine(candidate, feedback)
        else: return None
    return None
```

The stages, in order, with the budgets from Appendix A.2:

| § | Stage | Candidate | Critic and its verdicts | Refine step | Budget |
|---|---|---|---|---|---|
| 3.1 | Find limitations | set of limitations of the SOTA paper | Limitation Verifier: sufficient or not | Extractor adds missing limitations | 16 rounds |
| 3.1 | Seed ideas | ideas sorted by novelty | Novelty Checker (two papers from Google Search) | Idea Generator adds more novel ideas | until N_seed ideas |
| 3.2 | Baseline | Baseline Coding Agent reproduces the SOTA result on a benchmark subset | none | none | once |
| 3.2 | Idea on subset | idea, code, results | Subset Critic: Good, Bad, Engineer | Subset Engineering Agent | 2 rounds, then Bad |
| 3.2 | Idea on full set | idea, code, results | Full-Set Critic: better than the original SOTA result? | Full-Set Engineer | not stated |
| 3.3 | Idea evolution | each round: 1 evolved idea and 1 unevaluated seed | each idea goes through 3.2 | Idea Evolver reads every earlier trace, Good and Bad | 4 rounds, stop at 4 Good ideas, end the run at 0 Good |
| 3.3 | Select best | best idea among the Good ones | Selector Agent | none | once |
| 3.4 | Ablation | idea and ablation results | Ablation Critic: Good, Refine | Full-Set Engineer refines; Result Comparison Agent keeps the new idea only if strictly better, then ablation runs again | 1 refinement |
| 3.5 | Draft | manuscript from PaperOrchestra | none | none | once |
| 3.5 | Peer review | manuscript | ScholarPeer, score 1 to 10, accept at 8 | Rebuttal Planner, Rebuttal Coders on the best codebase, Paper Enhancer | 2 rounds |
| 3.6 | Meta-review | manuscript and review | Meta-Review Agent: Accept, Refine | Full-Set Engineer refines the idea; if the Result Comparison Agent finds it strictly better, 3.4, 3.5 and 3.6 run again; if not, the run ends with the previous outputs | 1 refinement |

Two back edges make it a pipeline that turns rather than a straight line. Both start at a critic after the idea is fixed (Ablation Critic, Meta-Review Agent), both send the best idea back to the Full-Set Engineer, both pass through the Result Comparison Agent, and both re-run everything downstream of the idea when the change wins. The run state that every stage reads is the triple `best = (idea, results, codebase)`.

Section 4 (Table 7) adds four integrity checks from the CoE Integrity Audit: I1 every reported score reproduces from the codebase's scripts; I2 a validation filter drops solutions that break the task rules (reward hacking), right after experimentation; I3 a search-augmented model finds invented citations and the writer replaces them; I4 the coding agent audits the code against the method section and the writer fixes the mismatches.

Models (A.2): Gemini 3.6 Flash for every role, except Claude Code with Opus 4.8 for the idea coding agent, the ablation agent, the rebuttal agent and the draft enhancer. Section 4 states the rule more widely: "we leverage Claude Code with Opus 4.8 whenever coding capabilities are required". So every coding role (the baseline, subset and full-set coders and engineers, the ablation coder, the rebuttal coder) and the draft enhancer run on Claude Code, and every other role on Gemini 3.6 Flash.

## The official run viewer (PolarisGo demo)

Source: `scientist-two.github.io/static/videos/polarisgo-demo.mp4` (2 min, 1920x1080), read as one frame every 5 seconds; contact sheets in `.work/scientisttwo/site/sheets/`. The app panes are a screen recording of a working app: the cursor moves, files load, the chat answers with tool calls, and the numbers agree across frames. The caption overlays and the closing 3D shot are edited on top. The site's Applications gallery (the Health entry is `Health_Cartan-DEC-MiAE.pdf`, 11 pages, ICLR 2025 format) holds output papers, not UI.

What the video shows about the real implementation:

- Steps as the code names them: 0 Parse Paper, 1 Search References, 2 Extract Limitations, 3 Baseline Generation, 4 Seed Idea Generation, 5 Implement Seed Ideas, 6 Idea Improvement, 7 Finalize. Finalize holds Select Best Idea, Ablation Study (6 ablations), Ablation Critic, Paper Writing, Paper Review, and Rebuttal & Critic. Parsing the SOTA paper and fetching its references are steps of their own here. The paper does not list them as stages: the target paper is the input G, and the two references are what the Novelty Checker retrieves inside 3.1. Mishu takes its stage list from the paper's Table 1, not from these step names.
- The run directory, one folder per step: `0 parse paper/paper_info/{abstract,introduction,method,experiments,related_works,references}.txt`; `1 references/<arXiv id>/`; `2 limitations/limitations.txt`; `3 baseline/{baseline/result.txt, code_baseline/}`; `4 seed ideas/seed_ideas/{i_idea.txt, i_novelty.txt}`; `5 seed impl/round0_ideas/{i_idea.txt, i_result.txt, i_critic.txt}`; `6 improvement/`; `7 finalize/{ablation_study/{i_ablation.txt, i_result.txt}, code_final/, final_idea/{idea.txt, result.txt, ablation_critic.txt, review_critic.txt, selected_idea.json}, final_paper0..2/, rebuttal0..1/, final_paper0.pdf}`.
- The demo run reviewed three times: R0 3 Reject, R1 3 Reject, R2 6 Accept. It stopped at 6, not at the 8 the paper gives.
- The report page, top to bottom: a verdict line ("Good idea found, Paper Accepted"; 4 good ideas; best is round 0 idea 0; Review 2 Accept 6), totals (388.2M tokens, 388 calls, 109 h 10 m, estimated $1,261 to $5,878), a cumulative good-ideas chart, the run settings (main model, coding agent, breadth 2 by depth 4, 10 seed ideas, 10 attempts with 4 good and 6 bad, 3 models), the pipeline trajectory with tokens, cost and time per step, an evaluation table for I1 to I4 plus relative gain (25.79%), and cost per model and per step.
- Each trajectory step expands in place: the limitations list with reasons, the seed ideas with novelty scores (95 down to 70), each round's ideas marked Good or Bad with the result report and the critic's lesson, the ablation list, the review scores, the critic text. Every expanded item links to its file.
- The left pane is the run's file tree with a "group by stage" switch. Files open as tabs beside the report: text, rendered markdown, and a PDF viewer.
- The right pane is a chat agent scoped to the run. It reads the run's files with tool calls and cites file and line ("final_idea/idea.txt lines 8-10").

What Mishu borrows: the run directory layout, the report page order, the trajectory as one nested tree that expands in place (Step 7 Finalize opens to Ablation Study, which opens to its 6 ablations) with links to files, the evaluation table, and the run-scoped chat as an ordinary Mishu session whose working folder is the run directory. What it does not borrow is the look. PolarisGo uses monospace for all chrome, a green dot on every step, red and green Good and Bad chips, and all-caps section labels, which kill-ai-slop lists as tells 34, 16, 05 and 28. Mishu keeps its own tokens.

## What paper-auto-research covers

Read at `origin/main` 3964612.

| Paper part | In the repo | Where |
|---|---|---|
| 3.1 limitations and seed ideas | no | |
| 3.2 baseline, subset, full set | no | |
| 3.3 evolution and selection | no | |
| 3.4 ablation and its critic | no | |
| 3.5 draft, review, rebuttal, enhance | yes | `skills/peer-review-drafting` (loop), `skills/paper-orchestra` (drafter), `skills/scholar-peer` (reviewer) |
| 3.6 meta-review and its back edge | no | |
| Result Comparison Agent | no | |
| I1 score reproduction | no | |
| I2 rule-violation filter | no | |
| I3 citation check | yes | `paper-orchestra/scripts/lit.py verify`, `scholar-peer/scripts/verify_sources.py` |
| I4 method-code alignment | no | |

So the repo is the paper's last stage with two of its sub-papers. The user does 3.1 to 3.4 by hand and hands the loop an idea, results and ablations.

### Problems found

1. No meta-review, so no back edge. The loop ends when the score reaches the threshold or the round budget runs out. A paper whose weakness is the method, not the writing, cannot go back to engineering. This is the step that makes the paper's pipeline turn.
2. The orchestrator is a language model reading `SKILL.md`. The repo's own rule table lists "Every role runs as a fresh subagent; the orchestrator never writes a role's output" as "Judgment; nothing checks it." The `draft` and `review` steps say "follow `../paper-orchestra/SKILL.md` yourself", so the orchestrator runs both sub-pipelines in its own context.
3. Three of the four integrity checks are missing. Nothing reruns the reported numbers (I1), nothing filters rule-breaking code (I2), nothing checks the method section against the code (I4). For a paper the user will submit, I4 is the cheapest to add and the most likely to catch a real error.
4. The author-in-the-loop parts are not in the paper and are the repo's best additions: `ask_authors` for new-data tasks, author rules, reviewer notes, TODO markers kept as `\todo{}`, input pinning, page checks, `extend` with a logged reason. They exist as stop points a chat must notice. They have no place to wait for the user except a chat message.
5. The run has no view. Its state is the file tree under the run directory plus `next`'s JSON. Scores per round, what changed and why the loop stopped are reported only when the orchestrator writes its final message. The official implementation ships a viewer (PolarisGo, above) with a report page, a file tree by stage and a chat over the run's files. The repo also records no token use or cost per step, which PolarisGo reports.

## What Mishu does

Mishu becomes the orchestrator and the run view, as one plugin. paper-auto-research stays the source of every role prompt, script and stage state machine, and Mishu keeps pulling it read-only.

### Plugin

The pipeline is one built-in plugin, `plugins/paper-pipeline` (package `@mishu/paper-pipeline`, plugin name `paper-pipeline`). It has the same shape as `plugins/writing` (P1) and `plugins/agent-comms`.

| Part | What |
|---|---|
| Files | `src/index.ts` (the `paperPipeline()` builtin), `src/stages.ts` (Table 1 and the role table, as data), `src/upstream.ts` (runs `loop.py next` and parses its JSON at this one boundary), `src/driver.ts` (one loop per run), `src/view.ts` (derives the run view), `src/runs.ts` (the run registry), `src/client/` (the run screen, the Run tab and the settings page, exported as `./client`), `test/` |
| Injects | `sessions` and `agents` from acp-runtime, `agentComms` from agent-comms |
| Provides | `paperRuns`, the service the routes read |
| Slots | `rail.entry` `runs`: label Paper runs, icon `file-text`, badge `count` with the number of open gates. `settings.section` `settings`: page `paper-pipeline`, label Paper pipeline, with the role table and the upstream folder. `panel.tab` `run`: label Run, `visibleFor: team` (shown on a session that has an agent-comms team), shows that session's run, stage, round, role, agent and result with a link back to the run |
| Routes | `GET /api/paper/runs`; `POST /api/paper/runs` (start a run); `GET /api/paper/runs/:id` (the run view); `POST /api/paper/runs/:id/gates/:gate` (answer a gate); `POST /api/paper/runs/:id/stop`; `GET` and `POST /api/paper/settings`; `POST /api/paper/uploads`; `GET /api/paper/runs/:id/trajectory` (the run view and `pipeline.py status`); `GET /api/paper/runs/:id/file?path=` (a file of the run folder, for a browser on another machine) |
| Slots | `rail.entry` `runs`: label Paper runs, icon `file-text`, badge `count` with the number of open gates. `settings.section` `settings`: page `paper-pipeline`, label Paper pipeline, with the role table and the upstream folder. `panel.tab` `run`: label Run, visible on a run session or a role session, shows that session's run, stage, round and role with a link back to the run |
| Routes | `GET /api/paper/runs`; `POST /api/paper/runs` (start a run); `GET /api/paper/runs/:id` (the run view); `GET /api/paper/runs/:id/trajectory` (the run view with `pipeline.py status`, the whole trajectory); `POST /api/paper/runs/:id/gates/:gate` (answer a gate); `POST /api/paper/runs/:id/stop`; `GET` and `POST /api/paper/settings` |
| Own files | `<dataDir>/paper-pipeline/runs.json` (per run: id, run directory, run session id, upstream folder, venue), `<dataDir>/paper-pipeline/settings.json` (role table, upstream folder). Nothing else; the run view is derived |
| Upstream | Read in place from the clone that skill-review keeps pull-only (`<dataDir>/skill-sources/paper-auto-research/`, SS1 to SS3). The folder is a setting. The plugin never writes there |

Changes outside the plugin folder. Registration is O1. O2 and O3 follow the rule every built-in plugin already follows for types and routes. O4 to O6 are generic: they let any plugin ship a page, a panel tab or a settings page from its own folder, and the paper pipeline is their first user. Each row names why the change cannot move into the plugin.

| # | Where | Change | Why it is outside the plugin |
|---|---|---|---|
| O1 | `apps/server/src/builtins.ts`, `apps/server/package.json` | One registry line, `'paper-pipeline': paperPipeline(options)`, and the package dependency | Registration. Every builtin is listed there |
| O2 | `packages/protocol/src/paper.ts`, one export in `index.ts` | zod schemas for the run view (`Run`, `Pass`, `StageRun`, `Round`, `RoleSession`, `Gate`), the gate answer and the settings | The protocol package is the only one that both the server and the web app import. `writing.ts` and `comms.ts` are there for the same reason |
| O3 | `apps/server/src/paper.ts`, one call in `server.ts` | `registerPaperRoutes(router, () => host.service(PaperRunsKey))`, which answers 404 when the plugin is not running | The plugin host has no route slot. Writing (P1) and agent comms (A8) register their routes the same way |
| O4 | `apps/web/src/components/Rail.tsx`, `App.tsx` | The rail renders `rail.entry` contributions after its separator, beside Terminal. Selecting one shows that entry's page through the plugin view loader (O5) | The `rail.entry` slot exists in `@mishu/protocol`, but nothing renders it yet. Generic: any plugin with a page uses it |
| O5 | `apps/web/src/plugins/` (`clients.ts`, `PluginView.tsx`), `state/useSlot.ts` | The plugin view loader: finds each builtin's `./client` module at build time, mounts a slot entry's view by its contribution id, and re-reads slots when plugins change. Panel tabs, rail pages and settings pages fall back to it for any key that is not a core view | The web app has no way to show UI it does not contain. Without the loader every plugin's UI would have to live in `apps/web`, which is the coupling the user ruled out. Generic: the paper pipeline is its first user |
| O6 | `packages/plugin-client` (new, types and one React context) | The contract between the loader and a plugin's client module: `PluginClient`, `ViewProps`, `ClientHost`, `useHost()` | Both the web app and a plugin import it, and a plugin must not import `apps/web`. It holds no app code |

No new slot kind and no new slot field. No change to acp-runtime or agent-comms: the driver uses only methods they already have (`askAgent`, `messages`, `subscribe`, `onStatus`, `rename`, `get`). No new agent: the Gemini roles run on OpenCode.

#### Plugin UI

The run screen, the Run panel tab and the Paper pipeline settings page live in `plugins/paper-pipeline/src/client/`. The package exports them as `./client` (`"./client": "./src/client/index.tsx"`), the export name the bundle manifest already validates (`packages/protocol/src/manifest.ts` lines 47-69). The web app does not load `./client` today, so O5 adds the smallest generic loader. Prior art, with file and line: `.work/paper-pipeline/plugin-ui-loading.md`. Read 2026-11-23:

- Koishi console, https://github.com/koishijs/webui at 1dc5c0e: the server plugin registers its client entry, the browser imports it, and when the server plugin goes away the entry's scope is disposed and its views go with it.
- Backstage frontend system, https://github.com/backstage/backstage at a9b8018, `docs/frontend-system/`: plugins are discovered at build time from the app's dependencies, each page loads lazily through `loader: () => import(...)`, a disabled extension is not instantiated, and plugins get host services as utility APIs instead of importing the app.

The loader takes Backstage's build-time inclusion and Koishi's rule that the server decides which views exist.

- **Finding the module.** `apps/web/src/plugins/clients.ts` holds one `import.meta.glob('../../../../plugins/*/src/client/index.tsx')`. Vite turns it into one lazy chunk per plugin, keyed by folder name, and no list in the web app names the paper pipeline. A test keeps the glob honest: each plugin folder that has the file exports it as `./client` in its `package.json`, and the folder name is the plugin's key in `builtins.ts`. A plugin's chunk is fetched only when the server lists a slot entry from that plugin.
- **Naming the view.** No new payload field. A contribution's id is the name of the view the client module exports: `rail.entry` `runs` mounts `views.runs`, `panel.tab` `run` mounts `views.run`, `settings.section` `settings` mounts `views.settings`. The module's default export is `{ views: Record<string, ComponentType<ViewProps>> }`. `ViewProps` carries `sessionId` for a panel tab and nothing for a page.
- **What the client gets.** One context, `ClientHost`, from `useHost()`: `api` (`get` and `post` on the app's own fetch, with its sign-in, Host and Origin handling and its error type), `ui` (the app's base components: `Button`, `IconButton`, `Input`, `Select`, `Disclosure`, `AgentTile`, `StateDot`, `Markdown`), and `sessionHref(id)`, the one link a role session needs. Design tokens are the app's CSS custom properties on `:root`. They reach the plugin's CSS modules through the cascade, and `@mishu/plugin-client` exports their names as a type so a misspelt token fails the typecheck. The client imports nothing from `apps/web`. React is a peer dependency, so it uses the app's one copy.
- **Isolation.** Each view mounts inside `<PluginView>`, which wraps it in `Suspense` and an error boundary. A failing view shows "The paper-pipeline view failed to load" in its own area, and the rest of the app keeps working.
- **Disabled.** `useSlot` re-reads the slot lists on every `plugins` event, which the app-event stream already sends (`apps/server/src/server.ts`, topic `plugins`). When the plugin is disabled, its entries leave the lists, so its rail entry, Run tab and settings page disappear, and every mounted view unmounts. Unmounting stops the view's polling, and a request still in flight gets a 404 that nobody reads. An open run page falls back to Chat, and an open Run tab falls back to the first tab. When the plugin is enabled again, the entries come back and the cached chunk mounts again.
- **Not now.** Writing and agent-comms keep their views in `apps/web`. Moving them behind `./client` is a follow-up and is not needed for this plugin. Installed bundles that carry UI would need run-time loading from a URL, as Koishi does. That waits until a bundle needs it.

Disabled mid-run, following agent-comms (DQ16):

- Teardown stops the driver from starting sessions. It waits for any `next` call and any `askAgent` in flight, bounded by the host's apply timeout, and then drops its subscriptions. It cancels no role session. Role sessions belong to acp-runtime and keep working, and their results still reach the run session, because agent-comms owns that queue.
- The host removes the rail entry, the Run tab and the settings page. The routes answer 404 ("the paper-pipeline plugin is not running"). The run session and the role sessions stay in the session list as ordinary sessions.
- Enable recovers each unfinished run as a server start does (see Durability below). A role session that ended while the plugin was off has written its artifact, so `next` moves on. A role session that is still working is watched until its turn ends. No step starts twice, because each role session carries the key of the step it runs.
- agent-comms cannot be disabled under a running pipeline by accident. The host refuses it with `has-dependents`, and with cascade it stops paper-pipeline first. paper-pipeline then waits as `missing-service` and starts again when agent-comms is back.

### Driver

One rule replaces problem 2: Mishu, not a model, calls the stage machine, and each step runs in a new ACP session.

```
for each unfinished run, at start, at enable, after a server start, and whenever a role session's task turn ends:
  step = run(`python3 <stage skill>/scripts/loop.py next <run>`)    # existing contract, JSON
  match step.step:
    a role step (today draft | review | plan | code | enhance | finalize | invalid)
        -> key = <run id>/<pass>/<step>/<round>/<task>
           a child of the run session with this key still works?  watch it
           else: child = comms.askAgent(runSession, { agent: roles[role], cwd: runDir,
                                                     prompt: key line + the role line SKILL.md gives today })
                 sessions.rename(child, "<Role>, <stage> round <k>")
                 watch child: the first turn end after the task
    ask_authors -> put a decision in the user's queue, wait
    done        -> mark the run finished
```

`code` tasks run in parallel sessions, as the skill says today. An artifact that fails a check comes back as `invalid`, and Mishu starts a fresh session for that role with the error text, as the skill says today. A session that ends without writing its artifact makes `next` return the same step again. Mishu does not retry that blindly: when two sessions with the same key have ended, it opens a `stalled` gate for the user. Mishu writes no file under the run directory itself, except the author response files the user writes through the decision form.

### Cross-session review

Prior art, with file and line for each claim: `.work/paper-pipeline/cross-session-review.md`. Read 2026-11-23:

- Mishu agent-comms at main a498ef9 (A1 to A10, DQ1 to DQ18): `askAgent`, the keyed durable result, the depth cap and the allow-list, DQ5 and DQ16 for restarts and disable.
- paper-auto-research 3964612, `skills/peer-review-drafting/SKILL.md` lines 58 to 80: two fresh reviewer sessions, Codex and Claude Code, on one frozen packet, archived with both session ids by `review_pair.py`.
- openai/codex-plugin-cc db52e28 (https://github.com/openai/codex-plugin-cc): Claude Code's work reviewed by Codex in Codex's own thread, read-only, with a schema'd verdict (`approve` or `needs-attention`), and the thread id kept so the user can `codex resume` it.
- BeehiveInnovations/pal-mcp-server 7afc7c1 (https://github.com/BeehiveInnovations/pal-mcp-server), `clink`: a role table per CLI (`codereviewer` with a prompt file), and only the final report goes back to the caller.
- awslabs/cli-agent-orchestrator 79aa1a3 (https://github.com/awslabs/cli-agent-orchestrator): a worker profile names its own `provider`, so a supervisor on one agent assigns a reviewer on another. Workers report to the supervisor, not to each other.
- SuperagenticAI/codeoptix 7b19945 (docs at https://superagenticai.github.io/codeoptix/concepts/acp): the one ACP example found. One agent generates, another judges, and the result names both agents.

What Mishu takes: every role is its own session on the agent its role names (CAO, clink), the caller gets the verdict and not the critic's working context (codex-plugin-cc, clink), each round records which agent made the candidate and which judged it (CodeOptiX, `review_pair.py`), and every session stays open to the user (codex-plugin-cc).

**Which roles get a session.** All of them, critics included. A role session is one fresh ACP session for one task, as the upstream rule says ("Every role runs as a fresh subagent"). The critics are the Limitation Verifier, the Novelty Checker, the Subset and Full-Set Critics, the Selector, the Ablation Critic, the Result Comparison Agent, ScholarPeer and the Meta-Review Agent. A critic never runs in the session that made the candidate, so a critic on another agent is a setting, not a code path.

**Topology.** One run session per run, at depth 0. It is the "Ask about this run" chat, with the run directory as its working folder. The driver starts every role session as an assign from the run session, so role sessions sit at depth 1 and the cap still lets a role start its own helper at depth 2. The default allow-list (`callerAndChildren`) lets a role message the run session and lets the run session message any role, but no role can message another. That is the rule the pipeline needs: the driver is the only router between roles (problem 2), as CAO's supervisor is.

**How a critic session starts.** Through agent-comms, not through the session service directly. `askAgent(runSession, { agent, cwd: runDir, prompt })` creates the child with `parent` and `delegation`, prompts it, and returns at once. The prompt is the key line and the role line, with no model text in it, so the "task from the user" framing that `askAgent` gives is true: the user started the run, and the role line is the upstream's fixed text. Going through agent-comms gives, with no new code: the team tree and the Tasks tab, the depth cap, the durable keyed result, the restart rule (DQ5) and the disable rule (DQ16). The session service alone gives none of these.

**How the verdict returns.** Two channels with separate jobs:

1. The verdict of record is the critic's file in the run directory (`review.json`, the ablation critique, the meta-review), as the upstream defines it. `next` validates it; a bad file comes back as `invalid` and gets a fresh critic session.
2. The critic's final text reaches the run session as a durable agent-comms `result` message with key `result:<session>`. The run chat therefore holds every verdict in the order it came, and the user can ask about any of them there.

The driver advances on the first turn end after the task (`subscribe` on the child, as DQ16's `#watchChild` does), then calls `next`. It never parses the result message.

Cost: the run session takes one short turn per delivered result. Its first prompt tells it that the pipeline starts every role and that it answers questions and starts nothing. If it starts a session anyway, the driver ignores that child, because it carries no step key, and the run view lists it under the run session as "started from the run chat".

**Choosing the agent per role.** Settings, Paper pipeline, holds one row per role: role, stage, agent. The defaults are A.2 as read above: Claude Code for the coding roles and the draft enhancer, OpenCode set to Gemini 3.6 Flash for the rest (Mishu has no Gemini agent; OpenCode runs Gemini models). The user can set, for example, Reviewer to Codex. The Reviewer row takes one or two agents. With two, each review round gets two reviewer sessions, and Mishu passes both session ids to `review_pair.py`, which already expects them. A change applies to sessions started after it. The run view shows the agent each session really ran on, read from the session, so history stays true after a change. The model is the agent's default model (AC8). That covers A.2 exactly, because A.2 pairs one model with each agent. A model per role is later work (see Decided).

**Durability.** What survives a server restart, and who owns it:

| What | Where | Owner |
|---|---|---|
| Artifacts, rounds, scores, inputs and their pins | the run directory | the upstream scripts and the role sessions |
| Which runs exist, their run session, upstream folder and venue | `<dataDir>/paper-pipeline/runs.json` | paper-pipeline |
| Each role session: agent, `parent` (the run session), `delegation.prompt` with the step key, `endedAt`, the transcript | the session store | acp-runtime |
| Each role's result to the run session, keyed `result:<session>` | `<dataDir>/comms/messages.jsonl` | agent-comms |

Which session ran which step is not stored by the plugin. It is read from the key in each child's `delegation.prompt`. On a server start the driver reconciles each unfinished run: it calls `next`, finds the children with that step's key, watches one that still works, and starts a fresh session when none does. A restart cuts every running role session (the adapters die with the server). agent-comms then sends the run session the "interrupted by a server restart" result once (DQ5), and the driver counts the cut session as one ended attempt. A second cut of the same step opens the `stalled` gate.

**Opening and talking in a role session.** Every role session is an ordinary Mishu session. On the run page each stage and round names its sessions as links ("Drafter, OpenCode", "Reviewer, Codex"); a link opens the session in Chat, where the Run tab says which run, stage, round and role it serves and links back. The sessions are also in the run session's Tasks tab. The user can type in any role session. The driver waits only for the first turn end after the task, so a later user turn does not move the run; if that turn edits an input, `next`'s input pinning returns `invalid` and the run opens the `input-changed` gate. From the run chat the user can message a role session (`send_message` to a child is allowed). A role session that asks for a permission asks on its own session (A7); the run's status line names the role that waits and links to it.

### Views, as built

`src/client/` is `index.tsx` (the views `runs`, `run` and `settings`), `model.ts` (a pure function from the run view and the `status` trajectory to the rows of the tree, with the live session state joined by session key), `labels.ts` (Table 1's words for each stage, group and role id), `Tree.tsx`, `Decision.tsx`, `RunScreen.tsx`, `RunsPage.tsx` (the list and the page), `NewRun.tsx`, `RunTab.tsx`, `SettingsPage.tsx` and their CSS modules. It imports `@mishu/plugin-client` and `@mishu/protocol` only.

- **The tree is what the server gives.** The rows come from `trajectory.passes[].stages[].rounds[].sessions[]`; Mishu adds the session id and live state of each key, and the gates. A stage or role id the labels do not know is shown by its id, as in the settings (PDR7).
- **Levels.** Group, stage, then a round row only when the stage ran more than one round, then a task row for each parallel item (an idea, an ablation, a rebuttal task), then the session. A critic that answered `refine` or `engineer` holds the sessions that follow it in its round: the back edge is its child.
- **States.** Done is ink, the path to a running session or a waiting one is accent from the group down, what is next is hollow, a stop is hollow with the word Stopped, an invalid artifact is red. Words, not pills.
- **Decisions.** A gate sits on the node that waits (new data on the review round, a stalled gate on the session, changed input on the Scientific problem row, a spent budget on the last stage reached) and its path is accent. A `problem` gate sits under the status sentence.
- **Remote.** A target is an upload (`POST /api/paper/uploads`, through `ClientApi.upload`), an arXiv id or a link. Outputs and the plan of a new-data gate are links to the file route, so nothing needs the server's file system.

### Data shape

The run directory stays the only source of truth. Mishu derives its view from the files, `next`'s output, the run session's children and the comms messages, and stores only the run registry.

```ts
type Verdict = 'accept' | 'refine' | 'reject' | 'engineer'
// The paper's Table 1: five groups, eleven stages, in this order. A run always starts at 'limitations'.
type GroupId = '3.1' | '3.2' | '3.3' | '3.4' | '3.5-3.6'
type StageId =
  | 'limitations' | 'seed-ideas'                    // 3.1
  | 'baseline' | 'subset' | 'full-set'              // 3.2 (subset and full-set run for every idea in 3.3)
  | 'evolution' | 'select'                          // 3.3
  | 'ablation'                                      // 3.4, its critic is the Ablation Critic
  | 'draft' | 'review' | 'meta'                     // 3.5, 3.6
const STAGES: Record<StageId, { group: GroupId; critic?: RoleId; refine?: RoleId }>  // Table 1's columns

// The paper's agents (section 3). `side` is the Table 1 column the role fills.
type RoleId =
  | 'limitation-extractor' | 'limitation-verifier' | 'idea-generator' | 'novelty-checker'
  | 'baseline-coder' | 'subset-coder' | 'subset-critic' | 'subset-engineer'
  | 'full-set-coder' | 'full-set-critic' | 'full-set-engineer'
  | 'idea-evolver' | 'selector'
  | 'ablation-coder' | 'ablation-critic' | 'result-comparison'
  | 'drafter' | 'reviewer' | 'rebuttal-planner' | 'rebuttal-coder' | 'enhancer' | 'meta-reviewer'
const ROLES: Record<RoleId, { stage: StageId; side: 'candidate' | 'critic' | 'refine'; a2: 'claude-code' | 'gemini-3.6-flash' }>
type RoleAgents = Record<RoleId, readonly AgentId[]>  // settings; one agent per role, one or two for 'reviewer'

interface Run {
  dir: string                       // the run directory loop.py owns
  session: SessionId                // the run session: team root, "Ask about this run"
  problem: string                   // the target paper, its code and its benchmark (G)
  venue: string; threshold: number
  passes: Pass[]                    // a new pass starts at each accepted back edge
  gates: Gate[]                     // open decisions for the user
}
interface Pass { cause: 'start' | 'ablation-refine' | 'meta-refine'; stages: StageRun[] }
interface StageRun { stage: StageId; rounds: Round[]; outcome?: Verdict | 'budget' }
interface Round {
  k: number
  verdict?: Verdict; score?: number  // score only for review
  artifacts: string[]                // review.json, tasks.json, results/*.md, changes.md, main.pdf
  sessions: RoleSession[]            // who made, judged and refined this round
}
interface RoleSession {
  role: RoleId
  side: 'candidate' | 'critic' | 'refine'
  agent: AgentId                     // the agent the session ran on, read from the session
  model?: string                     // the model option the session reported
  session: SessionId                 // a child of Run.session; opens like any session
  task?: string                      // a parallel `code` task id
  state: 'working' | 'needs-you' | 'ended' | 'cut'   // cut: ended by a restart or a close before its turn end
}
type Gate =
  | { kind: 'new-data'; round: number; taskIds: string[] }
  | { kind: 'input-changed'; files: string[] }   // `invalid` from input pinning: rerun, then repin
  | { kind: 'budget'; reason: string }           // done on budget: extend or stop
  | { kind: 'stalled'; step: string; sessions: SessionId[] }  // two sessions for one step ended without its artifact
```

`Pass` is how the back edges show: a meta-review that refines and wins starts pass 2, which holds new ablation, review and meta stages. Stages and roles are fixed tables keyed by `StageId` and `RoleId`, not branches spread through the UI code. The view is the same hierarchy: group, stage, round, item.

### Tasks

The build is split into tasks. A task starts when everything it depends on has merged into main. Mishu tasks run in `~/.worktrees/llm-client-<topic>`. U tasks run in worktrees of the `mishu-stages` clone of paper-auto-research, and the release agent merges them there locally.

| Task | Branch | Depends on | Scope |
|---|---|---|---|
| PD | `paper-pipeline` | none | This document |
| L1 | `plugin-ui` | PD | O4 to O6, generic: `packages/plugin-client`, the web loader over `plugins/*/src/client/index.tsx`, the rail rendering `rail.entry`. Proven with a test plugin: a view mounts, a failing view shows its own error, disable unmounts and removes entries, enable brings them back. Plus a headless check of a plugin chunk behind the password |
| D1 | `paper-driver` | PD | `plugins/paper-pipeline`, server side: manifest, services, slots, O1 to O3, `runs.json` and `settings.json`, the role table with A.2 defaults, the driver with every gate, restart and disable recovery. `POST /api/paper/runs` always starts at 3.1. Proven with the `peer-review-drafting` `next` as a test harness, the fake agent, and a TLA+ model of the driver |
| U0 | `upstream-skeleton` | PD | Upstream: one `next` over Table 1 from 3.1 to 3.6 with both back edges, the run directory layout, the `best` state, the A.2 budgets overridable per run, a stub per stage naming its artifact and validator. `peer-review-drafting` is reused unchanged for 3.5 |
| U1 | `stage-limitations` | U0 | Upstream: 3.1, the Limitation Extractor and Verifier loop (16 rounds), the initial idea, the Novelty Checker and the Idea Generator until N_seed |
| U2 | `stage-ideas` | U0 | Upstream: 3.2 and 3.3, baseline, subset and full-set evaluation with their critics and engineers, the Idea Evolver, the Selector, and the I2 filter |
| U3 | `stage-ablation` | U0 | Upstream: 3.4, the Ablation Planner, Coding Agent and Critic, and the Result Comparison Agent |
| U4 | `stage-meta` | U0 | Upstream: 3.6, the Meta-Review Agent and its back edge, the export of P+ and C+, and the I1 and I4 audits |
| V1 | `paper-views` | L1, D1 | `plugins/paper-pipeline/src/client/`: the run screen as the nested tree of Table 1, session links, gates and decisions, the Run tab, the settings page, the run list, and new-run creation from a remote browser (an upload, an arXiv id or a URL) |
| W1 | `wire-pipeline` | D1, U1, U2, U3, U4 | Point the driver at the whole-pipeline `next`. Prove a run from 3.1 to export, an Ablation critic Refine that wins, a Meta-review Refine that loses, and the budget, new-data and stalled gates. Both verification skills and the formal model cover the back edges |
| H1 | `paper-headless` | V1, W1 | The whole pipeline on the headless Debian package: the plugin and its client chunk in the deb, a password sign-in, a run created by upload, a restart in the middle of a run. Extends `headless.sh` and `docs/headless.md` |
| E1 | `paper-smoke` | H1 | One real run with real agents on a small public paper, on a local headless server. Every failure is fixed with a test, or becomes a task with its evidence |

D1 and U0 to U4 are independent of each other until W1, because the driver is proven with the one `next` contract that exists today. That contract, `peer-review-drafting`, is a test harness and nothing more. A user's real run always starts at 3.1, Finding limitations, from the target paper. Mishu has no entry that starts a run at writing, in the UI or in the routes. The U tasks follow the paper's order, because each stage reads what the one before it wrote.

## Headless deployment

Mishu runs on a Linux server with no desktop (`docs/headless.md`), and the paper pipeline runs there the same way. The Debian package (`mishu_<version>_<arch>.deb`, Debian 12 and Ubuntu 24.04) carries the server, the plugin and its client chunk. H1 proves that on the package. The server runs as a Linux user (`mishu-server@<user>`), and every item below belongs to that user.

What the server needs for a paper run:

- **Agents, installed and logged in for the server user.** Claude Code for the coding roles and the enhancer, OpenCode with a Gemini 3.6 Flash credential for every other role, and Codex only when a role row in the settings names it. The unit sets `MISHU_LOGIN_ENV=1`, so agents in `~/.local/bin` or `nvm` are found. Mishu does not install agents and does not log them in.
- **python3 and uv.** The upstream scripts need Python 3.11 or newer. `paper-orchestra` runs its scripts with `uv run --project`, which builds an environment from `uv.lock`, so the first run needs network access to a package index or a warm uv cache. The scripts import `matplotlib`, `numpy`, `pillow`, `pydantic`, `pymupdf`, `pypdf`, `requests` and `thefuzz`, as `skills/paper-orchestra/pyproject.toml` lists them. Stage scripts added by U0 to U4 declare their own imports in the same way. Mishu reads these needs and never installs them (SS8, whose Skill sources card lists each tool as found or missing).
- **TeX Live with latexmk,** for drafting and the page check. On Debian and Ubuntu: `sudo apt install latexmk texlive-latex-recommended texlive-latex-extra texlive-xetex texlive-luatex`. With no `latexmk` on the server's PATH, Mishu's writing plugin reports it and cannot build (P15), and the draft stage fails the same way. `MISHU_LATEXMK` names a latexmk by path.
- **Read access to the upstream repo.** The upstream is the pull-only clone `<dataDir>/skill-sources/paper-auto-research/` (SS1 to SS3). Mishu clones with the server user's own git and never pushes. For a private repo, give the server user a read-only deploy key, for example in `~/.ssh` with a `Host` entry or `core.sshCommand`, with no passphrase, because the clone runs with `BatchMode=yes` and cannot ask. The settings page can also point at another folder, such as a clone that a person keeps current by hand.
- **The data directory.** `MISHU_DATA_DIR`, `/var/lib/mishu-server/<user>` under the unit, owned by the user with mode 0700. It holds `paper-pipeline/runs.json`, `paper-pipeline/settings.json`, the sessions, the comms queue and the upstream clone. The run directories sit under `<dataDir>/paper-pipeline/runs/<run id>` unless a run names another folder the server user can write. A run holds the target's code, benchmarks, baseline and idea code, and the demo run read 388 calls over 109 hours, so plan disk for it. The coding agents run the target's benchmark on this machine, so the server needs whatever that code needs, such as a GPU or a dataset.
- **A target paper without a local file chooser.** The remote browser gives the target in one of two ways. It uploads the paper's PDF, or it gives an arXiv id or a URL that the server fetches. Either way the server stores the paper in the run directory and the run starts at 3.1 from that copy. A run whose target needs a code repository or a benchmark gives them the same way, as a URL the server clones or downloads, or as an upload. No route takes a path on the browser's machine.
- **A password and a reverse proxy,** as `docs/headless.md` describes. The paper routes sit behind the same sign-in as every other route.

Runs survive a restart. The run directory, `runs.json`, the session store and the comms queue are on disk, and the driver reconciles every unfinished run at start (see Durability). A role session that a restart cuts counts as one ended attempt, and a second cut of the same step opens the `stalled` gate. Nothing in a run waits on a browser being open: a gate stays open until the user answers it, from any browser, after any restart.

## Prior art beyond PolarisGo

Full notes with file and line for each claim: `.work/paper-pipeline/prior-art.md` (13 projects). Taken where they do better than PolarisGo or cover what it lacks:

- Decision queue, which PolarisGo lacks: each item carries the actions allowed for it, named as in LangChain's Agent Inbox (approve, edit, reject, respond). A new-data request gets a typed form, as Prefect renders a paused run's input.
- Rounds: a review step reads "round n of max", as Temporal labels a retried activity.
- Back edges: a re-entry starts a new pass, and earlier passes stay reachable, as GitHub Actions keeps earlier run attempts. Rewinding to a stage (data-to-paper's per-stage rewind, LangGraph Studio's "re-run from here") is left for later.

Mockup: `.work/mockup/screens/paper-run.html`, variants `finished` (the end state of the PolarisGo demo run, mind-the-glitch) and `running` (the same run while the full-set engineer works on the ablation critic's refinement). Every number on it is read off the demo video's frames. One label is inferred: the demo's "Rebuttal & Critic" text (`final_idea/review_critic.txt`) is shown as the meta-review. The demo does not say which agent ran each role, so the session links use the A.2 assignment as read above: Claude Code for the coding roles and the enhancer, OpenCode (running Gemini 3.6 Flash) for every other role, and Claude Code for the run session, which A.2 does not cover. The rail entry sits after the rail separator, beside Terminal, where plugin entries go (O4), and the Plugins page lists `paper-pipeline` as a built-in plugin with its slots and its `paperRuns` service.

## UI rules

The run screen follows the kill-ai-slop skill (`~/.agents/skills/kill-ai-slop`), checked with its `scan.mjs`:

- One accent, Mishu's existing `--business` blue, only for the step that is running and the primary button.
- Verdicts and states are words (Accept, Refine, Waiting for you), in label colors. No colored pills, no glowing or pulsing dot.
- One surface per region. Group by spacing and hairline dividers, no card inside a card.
- Scores use tabular numerals. Monospace only for paths and code.
- Numbers on screen are measured values from the run directory, never placeholders.
- Stage numbers (3.1 to 3.6) appear because the stages run in that order.
- The report is one nested tree of the paper's Table 1: groups 3.1 to 3.6, their eleven stages, then each stage's rounds and items. The process and the history are the same tree: every stage is always listed, and this run's result sits on its row. Back edges are children of the critic that sent them (Ablation critic, then Full-set engineer and Result comparison). The path to where the run is takes the accent. Only the current node shows its critic question, budget and text; finished rows show a name and a result.
- Every stage or round that ran names its sessions as links, "<role>, <agent>": the session that made the candidate, then "judged by" and the critic's session. The agent tile (C, X, O) is the one the session list uses. The session that is working now takes the accent and the spinner; the others are plain links.
- The run chat panel is the run session. Results from role sessions appear there as agent-comms result messages, with the role and agent that sent them.
- No middle dot (U+00B7) anywhere; separate items with a comma or a line break.
