---------------------------- MODULE SkillReview ----------------------------
(***************************************************************************)
(* The skill-review runner of plugins/skill-review/src/reviewer.ts and the *)
(* side turn it drives (plugins/acp-runtime/src/side-turn.ts), against the *)
(* user's own turns in SessionService (plugins/acp-runtime/src/sessions.ts)*)
(*                                                                         *)
(* One action is the synchronous JavaScript between two awaits.  The whole *)
(* state is one record `x` so that a step can apply the code's statements  *)
(* in their order, for example "append the idle status, observe it, then   *)
(* #pump" in TurnEnd.  Each action names the function it stands for.       *)
(*                                                                         *)
(* Break selects a code variant: "none" is the code at the sync commit in  *)
(* the verify-mishu-formal-skill-review skill; every other value is one    *)
(* edit of reviewer.ts, used to show that a property can fail.             *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Sessions, Threshold, MaxCount, Break, Exclude

Breaks == {"none", "reset-after-snapshot", "restore-at-end", "no-cancel-after-start",
           "no-restore-agent-cancel", "no-running-guard", "no-timer", "keep-timer-on-close"}

\* Exclude names reported findings whose interleavings the regression run
\* leaves out, so that it still checks every other interleaving.
Findings == {"inline-runs-after-interruption", "inline-failure", "message-during-conclude",
             "job-queued-during-review", "close-before-side-turn"}

ASSUME Break \in Breaks /\ Threshold \in 1..MaxCount /\ Exclude \subseteq Findings

\* An #execute call.  Two slots, so that a variant without the #running guard
\* in #pump can start a second review while the first one runs.
Runs == {1, 2}
NoRun == 0

Pcs == {"none", "snapshot", "inlinePrompt", "inlineDone", "sideStart", "awaitDone", "conclude"}
Counts == 0..MaxCount
Cap(n) == IF n > MaxCount THEN MaxCount ELSE n
Min(S) == CHOOSE i \in S : \A j \in S : i <= j
Range(q) == {q[i] : i \in 1..Len(q)}
RemoveAt(q, i) == SubSeq(q, 1, i - 1) \o SubSeq(q, i + 1, Len(q))

NoneRun == [pc |-> "none", s |-> CHOOSE s \in Sessions : TRUE, n |-> 0, style |-> "inline",
            interruption |-> "none", hasSide |-> FALSE]

VARIABLE x

(* status      SessionService live status of each session (needs-permission is folded into running)
   reviewTurn  the running turn of a session is an inline review (tracker #inReview)
   count       SessionTracker #count
   queue       the keys of Reviewer #jobs, in Map insertion order
   jobCalls    #jobs.get(s).toolCalls
   expired     #jobs.get(s).queuedAt + idleFallbackMs has passed
   run         the closure of each #execute call
   cur         Reviewer #running, as the run it points at
   sideLive    the side turn of a run has a session/prompt in flight at the agent
   sideCancel  session/cancel was sent for that side turn
   timer       Reviewer #timer is armed
   enabled, style   ReviewSettings (waitUntilIdle is fixed to true); style "fork" is a side
                    turn, which #execute runs as fork or fresh by the agent's capabilities
   updating    an update() call has assigned the settings and not yet reached #pump
   closed      Reviewer #closed
   unreviewed  ghost: tool calls of the session not covered by a review that
               the log records as run (any outcome but cancelled or failed)
   since       ghost: tool calls since the latest review of the session began *)
TypeOK ==
  /\ x.status \in [Sessions -> {"idle", "running", "failed"}]
  /\ x.reviewTurn \in [Sessions -> BOOLEAN]
  /\ x.count \in [Sessions -> Counts]
  /\ x.queue \in Seq(Sessions) /\ Len(x.queue) = Cardinality(Range(x.queue))
  /\ x.jobCalls \in [Sessions -> Counts]
  /\ x.expired \in [Sessions -> BOOLEAN]
  /\ x.run \in [Runs -> [pc : Pcs, s : Sessions, n : Counts, style : {"inline", "fork"},
                         interruption : {"none", "user", "agent"}, hasSide : BOOLEAN]]
  /\ x.cur \in Runs \cup {NoRun}
  /\ x.sideLive \in [Runs -> BOOLEAN] /\ x.sideCancel \in [Runs -> BOOLEAN]
  /\ x.timer \in BOOLEAN /\ x.enabled \in BOOLEAN /\ x.style \in {"inline", "fork"}
  /\ x.updating \in BOOLEAN /\ x.closed \in BOOLEAN
  /\ x.unreviewed \in [Sessions -> Counts] /\ x.since \in [Sessions -> Counts]

Init ==
  \E st \in {"inline", "fork"} :
    x = [status |-> [s \in Sessions |-> "idle"], reviewTurn |-> [s \in Sessions |-> FALSE],
         count |-> [s \in Sessions |-> 0], queue |-> <<>>, jobCalls |-> [s \in Sessions |-> 0],
         expired |-> [s \in Sessions |-> FALSE], run |-> [r \in Runs |-> NoneRun], cur |-> NoRun,
         sideLive |-> [r \in Runs |-> FALSE], sideCancel |-> [r \in Runs |-> FALSE],
         timer |-> FALSE, enabled |-> TRUE, style |-> st, updating |-> FALSE,
         closed |-> FALSE, unreviewed |-> [s \in Sessions |-> 0], since |-> [s \in Sessions |-> 0]]

Busy(y) == \E s \in Sessions : y.status[s] = "running"

(***************************************************************************)
(* Reviewer.#execute, the synchronous part before `await snapshot(...)`:   *)
(* pick the style and, for a side turn, tracker.reset().                   *)
(***************************************************************************)
Begin(y, i, r) ==
  LET s == y.queue[i]
      y1 == [y EXCEPT !.queue = RemoveAt(y.queue, i), !.expired[s] = FALSE, !.cur = r,
                      !.run[r] = [pc |-> "snapshot", s |-> s, n |-> y.jobCalls[s], style |-> y.style,
                                  interruption |-> "none", hasSide |-> FALSE]]
  IN IF y.style = "fork" /\ Break # "reset-after-snapshot"
       THEN [y1 EXCEPT !.count[s] = 0, !.since[s] = 0]
       ELSE y1

(***************************************************************************)
(* Reviewer.#pump.  waitUntilIdle holds, so a fork job waits while any      *)
(* session runs, until its deadline.  The first job in Map order that need *)
(* not wait starts; otherwise the timer is armed for the earliest deadline.*)
(***************************************************************************)
Pump(y) ==
  IF (y.cur # NoRun /\ Break # "no-running-guard") \/ y.closed THEN y
  ELSE IF ~y.enabled THEN [y EXCEPT !.queue = <<>>, !.expired = [s \in Sessions |-> FALSE]]
  ELSE LET waits == y.style = "fork" /\ Busy(y)
           ready == {i \in 1..Len(y.queue) : ~waits \/ y.expired[y.queue[i]]}
           free == {r \in Runs : y.run[r].pc = "none"}
       IN IF ready # {} /\ free # {}
            THEN Begin([y EXCEPT !.timer = FALSE], Min(ready), Min(free))
            ELSE [y EXCEPT !.timer = Len(y.queue) > 0 /\ Break # "no-timer"]

\* #jobs.set(id, {toolCalls: tracker.count, queuedAt: old queuedAt ?? now})
Enqueue(y, s) ==
  IF s \in Range(y.queue) THEN [y EXCEPT !.jobCalls[s] = y.count[s]]
  ELSE [y EXCEPT !.queue = Append(y.queue, s), !.jobCalls[s] = y.count[s], !.expired[s] = FALSE]

(***************************************************************************)
(* The tail of #execute after the turn settles: the restore rule, then the *)
(* call to #conclude, whose interruption and failure decide the log line.  *)
(* A run the log records as run covers the tool calls before it began.     *)
(***************************************************************************)
Settle(y, r, failure) ==
  LET R == y.run[r]
      s == R.s
      restore == IF Break = "restore-at-end"
                   THEN R.interruption # "none" \/ (failure /\ R.style # "inline")
                 ELSE IF Break = "no-restore-agent-cancel"
                   THEN R.interruption = "none" /\ failure /\ R.style # "inline"
                 ELSE R.interruption # "user" /\ (R.interruption = "agent" \/ (failure /\ R.style # "inline"))
      logged == ~failure /\ R.interruption = "none"
      y1 == IF restore THEN [y EXCEPT !.count[s] = R.n] ELSE y
  IN [y1 EXCEPT !.run[r].pc = "conclude",
                !.unreviewed[s] = IF logged THEN y.since[s] ELSE y.unreviewed[s]]

(***************************************************************************)
(* Reviewer.#cancelRunning, called from #observe on a user event that the  *)
(* reviewer did not send, for the session #running points at.             *)
(***************************************************************************)
CancelRunning(y, s) ==
  LET r == y.cur IN
  IF r = NoRun \/ y.run[r].s # s THEN y
  ELSE LET y1 == [y EXCEPT !.run[r].interruption = "user"]
           y2 == IF Break = "restore-at-end" THEN y1 ELSE [y1 EXCEPT !.count[s] = y.run[r].n]
       IN IF y.run[r].hasSide THEN [y2 EXCEPT !.sideCancel[r] = y.sideLive[r] \/ y.sideCancel[r]] ELSE y2

-----------------------------------------------------------------------------
(* The user and the session's agent. *)

\* POST /api/sessions/:id/prompt -> SessionService.prompt: the status goes to
\* running (it refuses a busy session), then the user event reaches #observe.
UserSend(s) ==
  /\ x.status[s] \in {"idle", "failed"}
  /\ ~("message-during-conclude" \in Exclude /\ \E r \in Runs : x.run[r].pc = "conclude" /\ x.run[r].s = s)
  /\ ~("inline-runs-after-interruption" \in Exclude
       /\ \E r \in Runs : x.run[r].pc \in {"snapshot", "inlinePrompt"} /\ x.run[r].style = "inline" /\ x.run[r].s = s)
  /\ LET y == [x EXCEPT !.status[s] = "running", !.reviewTurn[s] = FALSE]
     IN x' = IF x.closed THEN y ELSE CancelRunning(y, s)

\* A tool.start of the user's turn: SessionTracker.feed counts it.
ToolCall(s) ==
  /\ x.status[s] = "running" /\ ~x.reviewTurn[s]
  /\ x' = [x EXCEPT !.count[s] = IF x.closed THEN @ ELSE Cap(@ + 1),
                    !.unreviewed[s] = Cap(@ + 1), !.since[s] = Cap(@ + 1)]

\* SessionService.#finishTurn appends the idle status; #observe feeds it,
\* queues a due review and calls #pump; then turn.done resolves, which an
\* inline review awaits and follows without another await.
TurnEnd(s, reason) ==
  /\ x.status[s] = "running"
  /\ ~("job-queued-during-review" \in Exclude
       /\ \E r \in Runs : x.run[r].pc \in {"snapshot", "inlinePrompt", "sideStart"} /\ x.run[r].s = s
                         /\ x.run[r].interruption = "none")
  /\ LET y == [x EXCEPT !.status[s] = "idle", !.reviewTurn[s] = FALSE]
         due == ~x.reviewTurn[s] /\ reason = "end_turn" /\ x.count[s] >= Threshold
         y1 == IF x.closed THEN y
               ELSE Pump(IF due /\ x.enabled THEN Enqueue(y, s) ELSE y)
         waiting == {r \in Runs : x.run[r].pc = "inlineDone" /\ x.run[r].s = s}
     IN x' = IF x.reviewTurn[s] /\ waiting # {} THEN Settle(y1, Min(waiting), FALSE) ELSE y1

\* SessionService.#failTurn: an error event and status failed, no idle event,
\* so #observe neither queues nor pumps.
TurnFail(s) ==
  /\ x.status[s] = "running"
  /\ ~("inline-failure" \in Exclude /\ x.reviewTurn[s])
  /\ LET y == [x EXCEPT !.status[s] = "failed", !.reviewTurn[s] = FALSE]
         waiting == {r \in Runs : x.run[r].pc = "inlineDone" /\ x.run[r].s = s}
     IN x' = IF x.reviewTurn[s] /\ waiting # {} THEN Settle(y, Min(waiting), TRUE) ELSE y

-----------------------------------------------------------------------------
(* The runner: one action per resumption of Reviewer.#execute. *)

\* `await snapshot(settings.library)` resolved; the code goes on to
\* `await this.#sessions.prompt(...)` or `await this.#sessions.sideTurn(...)`.
AfterSnapshot(r) ==
  /\ x.run[r].pc = "snapshot"
  /\ LET R == x.run[r]
         y == [x EXCEPT !.run[r].pc = IF R.style = "inline" THEN "inlinePrompt" ELSE "sideStart"]
     IN x' = IF R.style = "fork" /\ Break = "reset-after-snapshot"
               THEN [y EXCEPT !.count[R.s] = 0, !.since[R.s] = 0]
               ELSE y

\* SessionService.prompt for the inline review: a busy session refuses it
\* (nextStatus throws), otherwise the review's user event (origin
\* skill-review) makes the tracker zero its count.
InlinePrompt(r) ==
  /\ x.run[r].pc = "inlinePrompt"
  /\ LET s == x.run[r].s IN
     IF x.status[s] = "running" THEN x' = Settle(x, r, TRUE)
     ELSE x' = [x EXCEPT !.status[s] = "running", !.reviewTurn[s] = TRUE,
                         !.count[s] = IF x.closed THEN @ ELSE 0, !.since[s] = 0,
                         !.run[r].pc = "inlineDone"]

\* startSideTurn sent session/prompt and returned; #execute stores the side
\* and cancels it at once if a user message came first.
SideStart(r) ==
  /\ x.run[r].pc = "sideStart"
  /\ x' = [x EXCEPT !.sideLive[r] = TRUE, !.run[r].hasSide = TRUE, !.run[r].pc = "awaitDone",
                    !.sideCancel[r] = x.run[r].interruption = "user" /\ Break # "no-cancel-after-start"]

\* sessions.sideTurn rejected (session/fork or session/new failed).
SideStartFail(r) ==
  /\ x.run[r].pc = "sideStart"
  /\ x' = Settle(x, r, TRUE)

\* The side session/prompt settles; `await side.done` resumes.  The agent may
\* end the turn normally even after a cancel was sent (the two race).
SideFinish(r, reason) ==
  /\ x.run[r].pc = "awaitDone" /\ x.sideLive[r]
  /\ LET y == [x EXCEPT !.sideLive[r] = FALSE, !.sideCancel[r] = FALSE,
                        !.run[r].interruption = IF reason = "cancelled" /\ @ = "none" THEN "agent" ELSE @]
     IN x' = Settle(y, r, reason = "failed")

\* #conclude wrote the log; `.finally` sets #running = null and calls #pump.
Finish(r) ==
  /\ x.run[r].pc = "conclude"
  /\ x' = Pump([x EXCEPT !.run[r] = NoneRun, !.cur = NoRun])

-----------------------------------------------------------------------------
(* Settings, time and close. *)

\* Reviewer.update: after `await mkdir`, the settings are assigned ...
Update(e, st) ==
  /\ ~x.updating /\ (e # x.enabled \/ st # x.style)
  /\ x' = [x EXCEPT !.enabled = e, !.style = st, !.updating = TRUE]

\* ... and after `await #persist` and `await onSettings`, #pump runs.
UpdatePump ==
  /\ x.updating
  /\ x' = Pump([x EXCEPT !.updating = FALSE])

Expire(s) ==
  /\ s \in Range(x.queue) /\ ~x.expired[s]
  /\ x' = [x EXCEPT !.expired[s] = TRUE]

\* The setTimeout callback of #pump.
TimerFire ==
  /\ x.timer
  /\ x' = Pump([x EXCEPT !.timer = FALSE])

\* Reviewer.close: stop observing, clear the timer, cancel #running's side.
Close ==
  /\ ~x.closed
  /\ ~("close-before-side-turn" \in Exclude /\ \E r \in Runs : x.run[r].pc \in {"snapshot", "sideStart"} /\ x.run[r].style = "fork")
  /\ LET r == x.cur
         y == [x EXCEPT !.closed = TRUE, !.timer = IF Break = "keep-timer-on-close" THEN @ ELSE FALSE]
     IN x' = IF r # NoRun /\ x.run[r].hasSide THEN [y EXCEPT !.sideCancel[r] = x.sideLive[r] \/ @] ELSE y

-----------------------------------------------------------------------------
UserActions ==
  \/ \E s \in Sessions : UserSend(s) \/ ToolCall(s) \/ TurnFail(s)
  \/ \E s \in Sessions, reason \in {"end_turn", "cancelled"} : TurnEnd(s, reason)
  \/ \E e \in BOOLEAN, st \in {"inline", "fork"} : Update(e, st)
  \/ Close

RunnerStep(r) ==
  \/ AfterSnapshot(r) \/ InlinePrompt(r) \/ SideStart(r) \/ SideStartFail(r) \/ Finish(r)
  \/ \E reason \in {"end_turn", "cancelled", "failed"} : SideFinish(r, reason)

\* The agent ends an inline review turn in finite time.
ReviewTurnEnds == \E s \in Sessions : x.reviewTurn[s] /\ (TurnEnd(s, "end_turn") \/ TurnFail(s))

Next ==
  \/ UserActions
  \/ \E r \in Runs : RunnerStep(r)
  \/ UpdatePump \/ TimerFire \/ \E s \in Sessions : Expire(s)

\* Awaits resolve, timers fire and deadlines pass; the user is never forced
\* to act, and the user's own turns may run forever.
Fairness ==
  /\ \A r \in Runs : WF_x(RunnerStep(r))
  /\ WF_x(ReviewTurnEnds) /\ WF_x(UpdatePump) /\ WF_x(TimerFire)
  /\ \A s \in Sessions : WF_x(Expire(s))

Spec == Init /\ [][Next]_x /\ Fairness

-----------------------------------------------------------------------------
(* Properties *)

Active(r) == x.run[r].pc # "none"

\* One review at a time, across all sessions (SR6).
AtMostOneReview == Cardinality({r \in Runs : Active(r)}) <= 1

\* A review that may still be logged as run holds the session's debt.
InFlight(s) == \E r \in Runs : Active(r) /\ x.run[r].s = s /\ x.run[r].interruption # "user"

\* A due review is never lost: tool calls that no logged review covered keep
\* the tracker at the threshold or keep a job queued, so the session's next
\* turn end (or the queue) runs the review (SR5, SR13).
ReviewNeverLost ==
  ~x.closed => \A s \in Sessions :
    (x.unreviewed[s] >= Threshold /\ ~InFlight(s)) => (x.count[s] >= Threshold \/ s \in Range(x.queue))

\* A review starts only for tool calls that no logged review covered, so a
\* review that ran is not run again for the same work.
NoRepeatReview ==
  \A r \in Runs : (x.run[r].pc = "snapshot" /\ ~x.closed) => x.unreviewed[x.run[r].s] >= Threshold

\* A user message wins: once the user interrupts a review, its side turn has
\* been sent session/cancel and no inline review turn of it runs.
UserMessageWins ==
  \A r \in Runs : x.run[r].interruption = "user" =>
    /\ x.sideLive[r] => x.sideCancel[r]
    /\ x.run[r].pc # "inlineDone"

CloseClearsTimer == x.closed => ~x.timer

CloseCancelsSideTurn == x.closed => \A r \in Runs : x.sideLive[r] => x.sideCancel[r]

\* A queued job leaves the queue (it starts) unless reviews are switched off
\* or the reviewer closes.
QueuedJobStarts ==
  \A s \in Sessions :
    (s \in Range(x.queue) /\ x.enabled /\ ~x.closed) ~> (s \notin Range(x.queue) \/ ~x.enabled \/ x.closed)
=============================================================================
