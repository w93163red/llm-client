---------------------------- MODULE SkillReview ----------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Sessions, Threshold, MaxCount, Break, FailedTurnCountsAsDue

Breaks == {"none", "reset-after-snapshot", "restore-at-end", "no-cancel-after-start",
           "no-restore-agent-cancel", "no-running-guard", "no-timer", "keep-timer-on-close",
           "cancel-in-conclude", "inline-ignores-interruption",
           "close-ignores-starting-side", "inline-failure-not-restored",
           "inline-starts-while-busy", "source-ignores-running", "pump-ignores-source", "snapshot-fail-not-restored"}

ASSUME Break \in Breaks /\ Threshold \in 1..MaxCount /\ FailedTurnCountsAsDue \in BOOLEAN

ExecuteSlots == IF Break = "no-running-guard" THEN {1, 2} ELSE {1}
NoSlot == 0

Pcs == {"none", "snapshot", "inlinePrompt", "inlineDone", "sideStart", "awaitDone", "conclude"}
Counts == 0..MaxCount
Cap(n) == IF n > MaxCount THEN MaxCount ELSE n
Min(S) == CHOOSE i \in S : \A j \in S : i <= j
Range(q) == {q[i] : i \in 1..Len(q)}
RemoveAt(q, i) == SubSeq(q, 1, i - 1) \o SubSeq(q, i + 1, Len(q))

NoneRun == [pc |-> "none", s |-> CHOOSE s \in Sessions : TRUE, n |-> 0, style |-> "inline",
            interruption |-> "none", hasSide |-> FALSE]

VARIABLE x

TypeOK ==
  /\ x.status \in [Sessions -> {"idle", "busy", "failed"}]
  /\ x.reviewTurn \in [Sessions -> BOOLEAN]
  /\ x.count \in [Sessions -> Counts]
  /\ x.queue \in Seq(Sessions) /\ Len(x.queue) = Cardinality(Range(x.queue))
  /\ x.jobCalls \in [Sessions -> Counts]
  /\ x.deadlinePassed \in [Sessions -> BOOLEAN]
  /\ x.run \in [ExecuteSlots -> [pc : Pcs, s : Sessions, n : Counts, style : {"inline", "side"},
                         interruption : {"none", "user", "agent", "closed"}, hasSide : BOOLEAN]]
  /\ x.running \in ExecuteSlots \cup {NoSlot}
  /\ x.sideLive \in [ExecuteSlots -> BOOLEAN] /\ x.sideCancel \in [ExecuteSlots -> BOOLEAN]
  /\ x.timer \in BOOLEAN /\ x.enabled \in BOOLEAN /\ x.style \in {"inline", "side"}
  /\ x.updating \in BOOLEAN /\ x.closed \in BOOLEAN
  /\ x.sourceWaiting \in BOOLEAN /\ x.sourceBusy \in BOOLEAN
  /\ x.callsNoLoggedReviewCovered \in [Sessions -> Counts] /\ x.callsSinceLatestReviewBegan \in [Sessions -> Counts]

Init ==
  \E st \in {"inline", "side"} :
    x = [status |-> [s \in Sessions |-> "idle"], reviewTurn |-> [s \in Sessions |-> FALSE],
         count |-> [s \in Sessions |-> 0], queue |-> <<>>, jobCalls |-> [s \in Sessions |-> 0],
         deadlinePassed |-> [s \in Sessions |-> FALSE], run |-> [r \in ExecuteSlots |-> NoneRun], running |-> NoSlot,
         sideLive |-> [r \in ExecuteSlots |-> FALSE], sideCancel |-> [r \in ExecuteSlots |-> FALSE],
         timer |-> FALSE, enabled |-> TRUE, style |-> st, updating |-> FALSE,
         closed |-> FALSE, sourceWaiting |-> FALSE, sourceBusy |-> FALSE, callsNoLoggedReviewCovered |-> [s \in Sessions |-> 0], callsSinceLatestReviewBegan |-> [s \in Sessions |-> 0]]

Busy(y) == \E s \in Sessions : y.status[s] = "busy"
WaitsForItsSession(y, s) == y.style = "inline" /\ y.status[s] = "busy"

Begin(y, i, r) ==
  LET s == y.queue[i]
      y1 == [y EXCEPT !.queue = RemoveAt(y.queue, i), !.deadlinePassed[s] = FALSE, !.running = r,
                      !.run[r] = [pc |-> "snapshot", s |-> s, n |-> y.jobCalls[s], style |-> y.style,
                                  interruption |-> "none", hasSide |-> FALSE]]
  IN IF y.style = "side" /\ Break # "reset-after-snapshot"
       THEN [y1 EXCEPT !.count[s] = 0, !.callsSinceLatestReviewBegan[s] = 0]
       ELSE y1

Pump(y) ==
  IF (y.running # NoSlot /\ Break # "no-running-guard") \/ y.closed
     \/ (Break # "pump-ignores-source" /\ (y.sourceBusy \/ y.sourceWaiting)) THEN y
  ELSE IF ~y.enabled THEN [y EXCEPT !.queue = <<>>, !.deadlinePassed = [s \in Sessions |-> FALSE]]
  ELSE LET waitsForIdle == y.style = "side" /\ Busy(y)
           waitsForItsSession(s) == WaitsForItsSession(y, s) /\ Break # "inline-starts-while-busy"
           ready == {i \in 1..Len(y.queue) : (~waitsForIdle \/ y.deadlinePassed[y.queue[i]]) /\ ~waitsForItsSession(y.queue[i])}
           free == {r \in ExecuteSlots : y.run[r].pc = "none"}
       IN IF ready # {} /\ free # {}
            THEN Begin([y EXCEPT !.timer = FALSE], Min(ready), Min(free))
            ELSE [y EXCEPT !.timer = waitsForIdle /\ Len(y.queue) > 0 /\ Break # "no-timer"]
Enqueue(y, s) ==
  IF s \in Range(y.queue) THEN [y EXCEPT !.jobCalls[s] = y.count[s]]
  ELSE [y EXCEPT !.queue = Append(y.queue, s), !.jobCalls[s] = y.count[s], !.deadlinePassed[s] = FALSE]

RestoresCount(R, failure) ==
  CASE Break = "restore-at-end" -> R.interruption # "none" \/ (failure /\ R.style # "inline")
    [] Break = "no-restore-agent-cancel" -> R.interruption = "none" /\ failure /\ R.style # "inline"
    [] Break = "inline-failure-not-restored" ->
         R.interruption \notin {"user", "closed"} /\ (R.interruption = "agent" \/ (failure /\ R.style # "inline"))
    [] OTHER -> R.interruption \notin {"user", "closed"} /\ (R.interruption = "agent" \/ failure)

LoggedAsRun(R, failure) == ~failure /\ R.interruption = "none"

Settle(y, r, failure) ==
  LET R == y.run[r]
      s == R.s
      y1 == IF RestoresCount(R, failure) THEN [y EXCEPT !.count[s] = R.n] ELSE y
  IN [y1 EXCEPT !.run[r].pc = "conclude",
                !.callsNoLoggedReviewCovered[s] =
                  IF LoggedAsRun(R, failure) THEN y.callsSinceLatestReviewBegan[s] ELSE y.callsNoLoggedReviewCovered[s]]

CancelRunning(y, s) ==
  LET r == y.running IN
  IF r = NoSlot \/ y.run[r].s # s \/ (y.run[r].pc = "conclude" /\ Break # "cancel-in-conclude") THEN y
  ELSE LET y1 == [y EXCEPT !.run[r].interruption = "user"]
           y2 == IF Break = "restore-at-end" THEN y1 ELSE [y1 EXCEPT !.count[s] = y.run[r].n]
       IN IF y.run[r].hasSide THEN [y2 EXCEPT !.sideCancel[r] = y.sideLive[r] \/ y.sideCancel[r]] ELSE y2

UserSend(s) ==
  /\ x.status[s] \in {"idle", "failed"}
  /\ LET y == [x EXCEPT !.status[s] = "busy", !.reviewTurn[s] = FALSE]
     IN x' = IF x.closed THEN y ELSE CancelRunning(y, s)
ToolCall(s) ==
  /\ x.status[s] = "busy" /\ ~x.reviewTurn[s]
  /\ x' = [x EXCEPT !.count[s] = IF x.closed THEN @ ELSE Cap(@ + 1),
                    !.callsNoLoggedReviewCovered[s] = Cap(@ + 1), !.callsSinceLatestReviewBegan[s] = Cap(@ + 1)]
TurnEnd(s, reason) ==
  /\ x.status[s] = "busy"
  /\ LET y == [x EXCEPT !.status[s] = "idle", !.reviewTurn[s] = FALSE]
         due == ~x.reviewTurn[s] /\ reason = "end_turn" /\ x.count[s] >= Threshold
         y1 == IF x.closed THEN y
               ELSE Pump(IF due /\ x.enabled THEN Enqueue(y, s) ELSE y)
         waiting == {r \in ExecuteSlots : x.run[r].pc = "inlineDone" /\ x.run[r].s = s}
     IN x' = IF x.reviewTurn[s] /\ waiting # {} THEN Settle(y1, Min(waiting), FALSE) ELSE y1
TurnFail(s) ==
  /\ x.status[s] = "busy"
  /\ LET y == [x EXCEPT !.status[s] = "failed", !.reviewTurn[s] = FALSE]
         due == FailedTurnCountsAsDue /\ ~x.reviewTurn[s] /\ x.count[s] >= Threshold
         y1 == IF x.closed THEN y ELSE Pump(IF due /\ x.enabled THEN Enqueue(y, s) ELSE y)
         waiting == {r \in ExecuteSlots : x.run[r].pc = "inlineDone" /\ x.run[r].s = s}
     IN x' = IF x.reviewTurn[s] /\ waiting # {} THEN Settle(y1, Min(waiting), TRUE) ELSE y1

AfterSnapshot(r) ==
  /\ x.run[r].pc = "snapshot"
  /\ LET R == x.run[r]
         y == [x EXCEPT !.run[r].pc = IF R.style = "inline" THEN "inlinePrompt" ELSE "sideStart"]
     IN x' = IF R.style = "side" /\ Break = "reset-after-snapshot"
               THEN [y EXCEPT !.count[R.s] = 0, !.callsSinceLatestReviewBegan[R.s] = 0]
               ELSE y
SnapshotFail(r) ==
  /\ x.run[r].pc = "snapshot"
  /\ x' = IF Break = "snapshot-fail-not-restored" THEN [x EXCEPT !.run[r].pc = "conclude"] ELSE Settle(x, r, TRUE)
InlinePrompt(r) ==
  /\ x.run[r].pc = "inlinePrompt"
  /\ LET s == x.run[r].s IN
     IF x.run[r].interruption # "none" /\ Break # "inline-ignores-interruption" THEN x' = Settle(x, r, FALSE)
     ELSE IF x.status[s] = "busy" THEN x' = Settle(x, r, TRUE)
     ELSE x' = [x EXCEPT !.status[s] = "busy", !.reviewTurn[s] = TRUE,
                         !.count[s] = IF x.closed THEN @ ELSE 0, !.callsSinceLatestReviewBegan[s] = 0,
                         !.run[r].pc = "inlineDone"]
SideStart(r) ==
  /\ x.run[r].pc = "sideStart"
  /\ x' = [x EXCEPT !.sideLive[r] = TRUE, !.run[r].hasSide = TRUE, !.run[r].pc = "awaitDone",
                    !.sideCancel[r] = Break # "no-cancel-after-start"
                                      /\ IF Break = "close-ignores-starting-side" THEN x.run[r].interruption = "user"
                                         ELSE x.run[r].interruption # "none"]
SideStartFail(r) ==
  /\ x.run[r].pc = "sideStart"
  /\ x' = Settle(x, r, TRUE)
SideFinish(r, reason) ==
  /\ x.run[r].pc = "awaitDone" /\ x.sideLive[r]
  /\ LET y == [x EXCEPT !.sideLive[r] = FALSE, !.sideCancel[r] = FALSE,
                        !.run[r].interruption = IF reason = "cancelled" /\ @ = "none" THEN "agent" ELSE @]
     IN x' = Settle(y, r, reason = "failed")
Finish(r) ==
  /\ x.run[r].pc = "conclude"
  /\ x' = Pump([x EXCEPT !.run[r] = NoneRun, !.running = NoSlot])

Update(e, st) ==
  /\ ~x.updating /\ (e # x.enabled \/ st # x.style)
  /\ x' = [x EXCEPT !.enabled = e, !.style = st, !.updating = TRUE]
UpdatePump ==
  /\ x.updating
  /\ x' = Pump([x EXCEPT !.updating = FALSE])

Expire(s) ==
  /\ s \in Range(x.queue) /\ ~x.deadlinePassed[s]
  /\ x' = [x EXCEPT !.deadlinePassed[s] = TRUE]
TimerFire ==
  /\ x.timer
  /\ x' = Pump([x EXCEPT !.timer = FALSE])
Close ==
  /\ ~x.closed
  /\ LET r == x.running
         y == [x EXCEPT !.closed = TRUE, !.timer = IF Break = "keep-timer-on-close" THEN @ ELSE FALSE]
         stoppable == r # NoSlot /\ x.run[r].pc \in {"snapshot", "inlinePrompt", "sideStart", "awaitDone"}
         y1 == IF stoppable THEN [y EXCEPT !.run[r].interruption = IF @ = "none" THEN "closed" ELSE @] ELSE y
     IN x' = IF r # NoSlot /\ x.run[r].hasSide THEN [y1 EXCEPT !.sideCancel[r] = x.sideLive[r] \/ @] ELSE y1

SourceWant ==
  /\ ~x.sourceWaiting /\ ~x.sourceBusy
  /\ x' = [x EXCEPT !.sourceWaiting = TRUE]
SourceTake ==
  /\ x.sourceWaiting /\ ~x.sourceBusy /\ (x.running = NoSlot \/ Break = "source-ignores-running")
  /\ x' = [x EXCEPT !.sourceWaiting = FALSE, !.sourceBusy = TRUE]
SourceDone ==
  /\ x.sourceBusy
  /\ x' = Pump([x EXCEPT !.sourceBusy = FALSE])

UserActions ==
  \/ \E s \in Sessions : UserSend(s) \/ ToolCall(s) \/ TurnFail(s)
  \/ \E s \in Sessions, reason \in {"end_turn", "cancelled"} : TurnEnd(s, reason)
  \/ \E e \in BOOLEAN, st \in {"inline", "side"} : Update(e, st)
  \/ Close

RunnerStep(r) ==
  \/ AfterSnapshot(r) \/ SnapshotFail(r) \/ InlinePrompt(r) \/ SideStart(r) \/ SideStartFail(r) \/ Finish(r)
  \/ \E reason \in {"end_turn", "cancelled", "failed"} : SideFinish(r, reason)
ReviewTurnEnds == \E s \in Sessions : x.reviewTurn[s] /\ (TurnEnd(s, "end_turn") \/ TurnFail(s))

Next ==
  \/ UserActions
  \/ \E r \in ExecuteSlots : RunnerStep(r)
  \/ UpdatePump \/ TimerFire \/ \E s \in Sessions : Expire(s)
  \/ SourceWant \/ SourceTake \/ SourceDone
Fairness ==
  /\ \A r \in ExecuteSlots : WF_x(RunnerStep(r))
  /\ WF_x(ReviewTurnEnds) /\ WF_x(UpdatePump) /\ WF_x(TimerFire) /\ WF_x(SourceTake) /\ WF_x(SourceDone)
  /\ \A s \in Sessions : WF_x(Expire(s))

Spec == Init /\ [][Next]_x /\ Fairness

Active(r) == x.run[r].pc # "none"
AtMostOneReview == Cardinality({r \in ExecuteSlots : Active(r)}) <= 1
InFlight(s) == \E r \in ExecuteSlots : Active(r) /\ x.run[r].s = s /\ x.run[r].interruption # "user"
ReviewNeverLost ==
  ~x.closed => \A s \in Sessions :
    (x.callsNoLoggedReviewCovered[s] >= Threshold /\ ~InFlight(s)) => (x.count[s] >= Threshold \/ s \in Range(x.queue))
NoRepeatReview ==
  \A r \in ExecuteSlots : (x.run[r].pc = "snapshot" /\ ~x.closed) => x.callsNoLoggedReviewCovered[x.run[r].s] >= Threshold
UserMessageWins ==
  \A r \in ExecuteSlots : x.run[r].interruption = "user" =>
    /\ x.sideLive[r] => x.sideCancel[r]
    /\ x.run[r].pc # "inlineDone"

SourceExcludesReview == x.sourceBusy => x.running = NoSlot

CloseClearsTimer == x.closed => ~x.timer

CloseCancelsSideTurn == x.closed => \A r \in ExecuteSlots : x.sideLive[r] => x.sideCancel[r]

QueuedJobStarts ==
  \A s \in Sessions :
    (s \in Range(x.queue) /\ x.enabled /\ ~x.closed /\ ~WaitsForItsSession(x, s))
      ~> (s \notin Range(x.queue) \/ ~x.enabled \/ x.closed \/ WaitsForItsSession(x, s))
=============================================================================
