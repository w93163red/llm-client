--------------------------- MODULE CommsDelegation ---------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS K, MaxDepth, MaxRestarts, MaxReapplies, MaxStops, MaxTurns

Ids == 1..K
Root == 1
NoCall == [mode |-> "none", pc |-> "idle", child |-> 0, turn |-> 0]
Busy == {"running", "needs_permission"}

VARIABLES live, parent, st, call, results, resultMsgs, msgs, permLog, ended, writing, endedDisk, restarts,
          enabled, reapplies, adopted, staleSpawns,
          turns, born, stoppedWith, stopping, stops, stoppedTurn, stoppedKids, seenNow, seenOld, suppressed, lateWrite

vars == <<live, parent, st, call, results, resultMsgs, msgs, permLog, ended, writing, endedDisk, restarts,
          enabled, reapplies, adopted, staleSpawns,
          turns, born, stoppedWith, stopping, stops, stoppedTurn, stoppedKids, seenNow, seenOld, suppressed, lateWrite>>

stopVars == <<turns, born, stoppedWith, stopping, stops, stoppedTurn, stoppedKids, seenNow, seenOld>>

settleVars == <<suppressed, lateWrite>>

survivesRestart == <<endedDisk, restarts, enabled, reapplies>>

ownershipVars == <<adopted, staleSpawns>>

RECURSIVE Depth(_)
Depth(s) == IF parent[s] = 0 THEN 0 ELSE 1 + Depth(parent[s])

CallerAndChildren(a, b) == parent[a] = b \/ parent[b] = a

CallerOf(c) == parent[c]

Init ==
  /\ live = {Root}
  /\ parent = [s \in Ids |-> 0]
  /\ st = [s \in Ids |-> IF s = Root THEN "running" ELSE "none"]
  /\ call = [s \in Ids |-> NoCall]
  /\ results = [s \in Ids |-> 0]
  /\ resultMsgs = [s \in Ids |-> 0]
  /\ msgs = {}
  /\ permLog = {}
  /\ ended = [s \in Ids |-> FALSE]
  /\ writing = {}
  /\ endedDisk = [s \in Ids |-> FALSE]
  /\ restarts = 0
  /\ enabled = TRUE
  /\ reapplies = 0
  /\ adopted = {}
  /\ staleSpawns = {}
  /\ turns = [s \in Ids |-> 1]
  /\ born = [s \in Ids |-> 0]
  /\ stoppedWith = {}
  /\ stopping = {}
  /\ stops = 0
  /\ stoppedTurn = {}
  /\ stoppedKids = {}
  /\ seenNow = {}
  /\ seenOld = {}
  /\ suppressed = {}
  /\ lateWrite = {}

DelegationEnded(c) == IF call[parent[c]].mode = "handoff" THEN ended[c] ELSE endedDisk[c]

\* runningSince of the caller when #spawn starts, as a turn number: 0 when the caller has no running turn (a user-started
\* assign on an idle session). An agent's call from a session with no running turn is possible only without the guard of
\* StartDelegation; it gets MaxTurns + 1, which no turn equals (callerStopped() is false, as with no runningSince) but which
\* still marks the call as one of the caller's turn for `born`.
CallTurn(s, origin) == IF st[s] \in Busy THEN turns[s] ELSE IF origin = "agent" THEN MaxTurns + 1 ELSE 0

\* Comms.#spawn's callerStopped(): the Stop of the turn the call was made in was seen by the instance that runs the spawn.
\* seenNow is the enabled instance's #stoppedTurns, seenOld the one a disable left behind for the spawns still creating.
CallerStopped(s) ==
  /\ call[s].turn /= 0
  /\ call[s].turn = turns[s]
  /\ s \in (IF s \in staleSpawns THEN seenOld ELSE seenNow)

\* An agent's tool call is answered with an error unless its session runs a turn (Comms.refuseUnlessRunning);
\* the user's assign (Comms.askAgent) has no such guard.
StartDelegation(s, mode, origin) ==
  /\ enabled
  /\ s \in live
  /\ call[s].pc = "idle"
  /\ origin = "agent" => st[s] \in Busy
  /\ origin = "user" => mode = "assign"
  /\ IF Depth(s) >= MaxDepth
     THEN /\ call' = [call EXCEPT ![s] = [mode |-> mode, pc |-> "refused", child |-> 0, turn |-> CallTurn(s, origin)]]
          /\ results' = [results EXCEPT ![s] = @ + 1]
     ELSE /\ call' = [call EXCEPT ![s] = [mode |-> mode, pc |-> "creating", child |-> 0, turn |-> CallTurn(s, origin)]]
          /\ UNCHANGED results
  /\ UNCHANGED <<live, parent, st, resultMsgs, msgs, permLog, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED <<stopVars, settleVars>>

\* #spawn after sessions.create: a caller that was stopped meanwhile gets a refusal and the child is never prompted.
ChildCreated(s) ==
  /\ call[s].pc = "creating"
  /\ call[s].child = 0
  /\ \E c \in Ids \ live :
       /\ \A d \in Ids \ live : c <= d
       /\ live' = live \cup {c}
       /\ parent' = [parent EXCEPT ![c] = s]
       \* An agent's call belongs to the current turn of its caller, running or not (a call after the Stop claims the
       \* stopped turn); a user's assign on an idle session belongs to no turn.
       /\ born' = [born EXCEPT ![c] = IF call[s].turn = 0 THEN 0 ELSE turns[s]]
       /\ IF CallerStopped(s)
          THEN /\ st' = [st EXCEPT ![c] = "idle"]
               /\ call' = [call EXCEPT ![s].child = c, ![s].pc = "refused"]
               /\ results' = [results EXCEPT ![s] = @ + 1]
               /\ ended' = [ended EXCEPT ![c] = TRUE]
               /\ endedDisk' = [endedDisk EXCEPT ![c] = TRUE]
               /\ staleSpawns' = staleSpawns \ {s}
          ELSE /\ st' = [st EXCEPT ![c] = "starting"]
               /\ call' = [call EXCEPT ![s].child = c]
               /\ UNCHANGED <<results, ended, endedDisk, staleSpawns>>
  /\ UNCHANGED <<resultMsgs, msgs, permLog>>
  /\ UNCHANGED <<writing, restarts, enabled, reapplies>>
  /\ UNCHANGED adopted
  /\ UNCHANGED <<turns, stoppedWith, stopping, stops, stoppedTurn, stoppedKids, seenNow, seenOld, settleVars>>

\* #spawn after sessions.prompt(child): a caller that was stopped while the child started has the child stopped at once
\* (#stopWithCaller); the agent answers the cancelled prompt later (StoppedAnswers). A stale spawn flags the child in its
\* own disposed instance, which no longer settles the child (stoppedWith stays as it is).
ChildStarts(s) ==
  /\ call[s].pc = "creating"
  /\ call[s].child /= 0
  /\ LET c == call[s].child
         stop == CallerStopped(s)
     IN
     /\ st[c] = "starting"
     /\ st' = [st EXCEPT ![c] = IF stop THEN "idle" ELSE "running"]
     /\ stopping' = IF stop THEN stopping \cup {c} ELSE stopping
     /\ stoppedKids' = IF stop THEN stoppedKids \cup {c} ELSE stoppedKids
     /\ stoppedWith' = IF stop /\ s \notin staleSpawns THEN stoppedWith \cup {c} ELSE stoppedWith
     /\ IF call[s].mode = "handoff"
        THEN /\ call' = [call EXCEPT ![s].pc = IF s \in staleSpawns THEN "lost" ELSE "racing"]
             /\ UNCHANGED results
        ELSE /\ call' = [call EXCEPT ![s].pc = "assigned"]
             /\ results' = [results EXCEPT ![s] = @ + 1]
  /\ adopted' = IF call[s].mode = "assign" /\ enabled THEN adopted \cup {s} ELSE adopted
  /\ staleSpawns' = staleSpawns \ {s}
  /\ UNCHANGED <<live, parent, resultMsgs, msgs, permLog, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED <<turns, born, stops, stoppedTurn, seenNow, seenOld, settleVars>>

ChildCreateFails(s) ==
  /\ call[s].pc = "creating"
  /\ call[s].child = 0
  /\ call' = [call EXCEPT ![s].pc = "refused"]
  /\ results' = [results EXCEPT ![s] = @ + 1]
  /\ UNCHANGED <<live, parent, st, resultMsgs, msgs, permLog, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED <<stopVars, settleVars>>

Settle(c) ==
  LET s == CallerOf(c) IN
  /\ IF call[s].pc \in {"racing", "draining"}
     THEN /\ call' = [call EXCEPT ![s].pc = "returned"]
          /\ results' = [results EXCEPT ![s] = @ + 1]
          /\ UNCHANGED <<resultMsgs, writing>>
     ELSE IF call[s].pc = "assigned" /\ enabled /\ s \in adopted /\ c \notin stoppedWith
     THEN /\ writing' = writing \cup {s}
          /\ UNCHANGED <<call, results, resultMsgs>>
     ELSE UNCHANGED <<call, results, resultMsgs, writing>>
  /\ suppressed' = IF call[s].pc = "assigned" /\ enabled /\ s \in adopted /\ c \in stoppedWith THEN suppressed \cup {c} ELSE suppressed
  /\ lateWrite' = lateWrite \cup {x \in {c} : s \in writing' /\ s \notin writing /\ c \in stoppedWith}

ChildTurnEnds(c) ==
  /\ c /= Root
  /\ st[c] = "running"
  /\ ~ended[c]
  /\ st' = [st EXCEPT ![c] = "idle"]
  /\ ended' = [ended EXCEPT ![c] = TRUE]
  /\ Settle(c)
  /\ UNCHANGED <<live, parent, msgs, permLog>>
  /\ UNCHANGED survivesRestart
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED stopVars

ChildTurnFails(c) ==
  /\ c /= Root
  /\ st[c] \in Busy
  /\ ~ended[c]
  /\ st' = [st EXCEPT ![c] = "failed"]
  /\ ended' = [ended EXCEPT ![c] = TRUE]
  /\ permLog' = IF st[c] = "needs_permission" THEN permLog \cup {[by |-> "turn", outcome |-> "cancelled"]} ELSE permLog
  /\ Settle(c)
  /\ UNCHANGED <<live, parent, msgs>>
  /\ UNCHANGED survivesRestart
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED stopVars

ChildAsksPermission(c) ==
  /\ c /= Root
  /\ st[c] = "running"
  /\ ~ended[c]
  /\ st' = [st EXCEPT ![c] = "needs_permission"]
  /\ UNCHANGED <<live, parent, call, results, resultMsgs, msgs, permLog, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED <<stopVars, settleVars>>

UserAnswersChild(c) ==
  /\ st[c] = "needs_permission"
  /\ st' = [st EXCEPT ![c] = "running"]
  /\ permLog' = permLog \cup {[by |-> "user", outcome |-> "selected"]}
  /\ UNCHANGED <<live, parent, call, results, resultMsgs, msgs, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED <<stopVars, settleVars>>

HandoffStopsWaiting(s) ==
  /\ call[s].pc = "racing"
  /\ LET c == call[s].child IN
     /\ call' = [call EXCEPT ![s].pc = IF st[c] \in Busy THEN "cancelling" ELSE "draining"]
     /\ st' = IF st[c] = "needs_permission" THEN [st EXCEPT ![c] = "running"] ELSE st
     /\ permLog' = IF st[c] = "needs_permission" THEN permLog \cup {[by |-> "caller", outcome |-> "cancelled"]} ELSE permLog
  /\ UNCHANGED <<live, parent, results, resultMsgs, msgs, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED <<stopVars, settleVars>>

CancelSent(s) ==
  /\ call[s].pc = "cancelling"
  /\ IF ended[call[s].child]
     THEN /\ call' = [call EXCEPT ![s].pc = "returned"]
          /\ results' = [results EXCEPT ![s] = @ + 1]
     ELSE /\ call' = [call EXCEPT ![s].pc = "draining"]
          /\ UNCHANGED results
  /\ UNCHANGED <<live, parent, st, resultMsgs, msgs, permLog, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED <<stopVars, settleVars>>

SendMessage(a, b) ==
  /\ enabled
  /\ a \in live
  /\ b \in live
  /\ a /= b
  /\ <<a, b>> \notin msgs
  /\ CallerAndChildren(a, b)
  /\ msgs' = msgs \cup {<<a, b>>}
  /\ UNCHANGED <<live, parent, st, call, results, resultMsgs, permLog, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED <<stopVars, settleVars>>

Assigned(s) == call[s].mode = "assign" /\ call[s].pc = "assigned"

ResultWritten(s) ==
  /\ s \in writing
  /\ writing' = writing \ {s}
  /\ resultMsgs' = [resultMsgs EXCEPT ![s] = @ + 1]
  /\ UNCHANGED <<live, parent, st, call, results, msgs, permLog, ended, endedDisk, restarts, enabled, reapplies>>
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED <<stopVars, settleVars>>

EndStamped(c) ==
  /\ ended[c]
  /\ ~endedDisk[c]
  /\ CallerOf(c) /= 0
  /\ Assigned(CallerOf(c))
  /\ call[CallerOf(c)].child = c
  /\ resultMsgs[CallerOf(c)] >= 1 \/ c \in suppressed
  /\ endedDisk' = [endedDisk EXCEPT ![c] = TRUE]
  /\ UNCHANGED <<live, parent, st, call, results, resultMsgs, msgs, permLog, ended, writing, restarts, enabled, reapplies>>
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED <<stopVars, settleVars>>

ServerRestarts ==
  /\ restarts < MaxRestarts
  /\ restarts' = restarts + 1
  /\ call' = [s \in Ids |-> IF call[s].pc \in {"creating", "racing", "cancelling", "draining"}
                             THEN [call[s] EXCEPT !.pc = "lost"]
                             ELSE call[s]]
  /\ resultMsgs' = [s \in Ids |-> IF Assigned(s) /\ ~endedDisk[call[s].child] /\ resultMsgs[s] = 0
                                   THEN 1
                                   ELSE resultMsgs[s]]
  /\ st' = [c \in Ids |-> IF st[c] = "none" THEN "none" ELSE "closed"]
  /\ ended' = [c \in Ids |-> st[c] /= "none"]
  /\ permLog' = permLog \cup {[by |-> "turn", outcome |-> "cancelled"] : c \in {d \in Ids : st[d] = "needs_permission"}}
  /\ writing' = {}
  /\ enabled' = TRUE
  /\ adopted' = {}
  /\ staleSpawns' = {}
  /\ stoppedWith' = {}
  /\ stopping' = {}
  /\ seenNow' = {}
  /\ seenOld' = {}
  /\ UNCHANGED <<live, parent, results, msgs, endedDisk, reapplies>>
  /\ UNCHANGED <<turns, born, stops, stoppedTurn, stoppedKids, settleVars>>

InterruptedByDisable(pc) == pc \in {"racing", "cancelling", "draining"}

Disable ==
  /\ enabled
  /\ reapplies < MaxReapplies
  /\ enabled' = FALSE
  /\ adopted' = {}
  /\ staleSpawns' = {s \in Ids : call[s].pc = "creating"}
  /\ reapplies' = reapplies + 1
  /\ resultMsgs' = [s \in Ids |-> IF s \in writing THEN resultMsgs[s] + 1 ELSE resultMsgs[s]]
  /\ writing' = {}
  /\ call' = [s \in Ids |-> IF InterruptedByDisable(call[s].pc) THEN [call[s] EXCEPT !.pc = "lost"] ELSE call[s]]
  /\ stoppedWith' = {}
  /\ seenOld' = seenNow
  /\ seenNow' = {}
  /\ UNCHANGED <<live, parent, st, results, msgs, permLog, ended, endedDisk, restarts>>
  /\ UNCHANGED <<turns, born, stopping, stops, stoppedTurn, stoppedKids, settleVars>>

Enable ==
  /\ ~enabled
  /\ enabled' = TRUE
  /\ writing' = {s \in Ids : Assigned(s) /\ ended[call[s].child] /\ ~endedDisk[call[s].child] /\ resultMsgs[s] = 0}
  /\ adopted' = {s \in Ids : Assigned(s)}
  /\ UNCHANGED <<live, parent, st, call, results, resultMsgs, msgs, permLog, ended, endedDisk, restarts, reapplies, staleSpawns>>
  /\ UNCHANGED <<stopVars, settleVars>>

ParentNextTurn(s) ==
  /\ st[s] \in Busy
  /\ s \notin stopping
  /\ call[s].child /= 0
  /\ turns[s] < MaxTurns
  /\ turns' = [turns EXCEPT ![s] = @ + 1]
  /\ UNCHANGED <<live, parent, st, call, results, resultMsgs, msgs, permLog, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED <<born, stoppedWith, stopping, stops, stoppedTurn, stoppedKids, seenNow, seenOld, settleVars>>

Qualifies(s, c) == c /= 0 /\ ~DelegationEnded(c) /\ born[c] = turns[s]

UserStops(s) ==
  /\ st[s] \in Busy
  /\ stops < MaxStops
  /\ LET c1 == call[s].child
         q1 == enabled /\ Qualifies(s, c1)
         run1 == q1 /\ st[c1] \in Busy
         c2 == IF run1 THEN call[c1].child ELSE 0
         q2 == run1 /\ Qualifies(c1, c2)
         run2 == q2 /\ st[c2] \in Busy
         stoppedNow == {s} \cup (IF run1 THEN {c1} ELSE {}) \cup (IF run2 THEN {c2} ELSE {})
     IN /\ st' = [x \in Ids |-> IF x \in stoppedNow THEN "idle" ELSE st[x]]
        /\ stopping' = stopping \cup (stoppedNow \ {Root})
        /\ permLog' = permLog \cup {[by |-> "turn", outcome |-> "cancelled"] : x \in {y \in stoppedNow : st[y] = "needs_permission"}}
        /\ stoppedWith' = stoppedWith \cup (IF q1 THEN {c1} ELSE {}) \cup (IF q2 THEN {c2} ELSE {})
        /\ stoppedKids' = stoppedKids \cup (stoppedNow \ {s})
        /\ stoppedTurn' = IF enabled THEN stoppedTurn \cup stoppedNow ELSE stoppedTurn
        /\ seenNow' = IF enabled THEN seenNow \cup stoppedNow ELSE seenNow
  /\ stops' = stops + 1
  /\ UNCHANGED <<live, parent, call, results, resultMsgs, msgs, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED <<turns, born, seenOld, settleVars>>

StoppedAnswers(c) ==
  /\ c \in stopping
  /\ stopping' = stopping \ {c}
  /\ ended' = [ended EXCEPT ![c] = TRUE]
  /\ Settle(c)
  /\ UNCHANGED <<live, parent, st, msgs, permLog>>
  /\ UNCHANGED survivesRestart
  /\ UNCHANGED ownershipVars
  /\ UNCHANGED <<turns, born, stoppedWith, stops, stoppedTurn, stoppedKids, seenNow, seenOld>>

Settled ==
  /\ enabled
  /\ writing = {}
  /\ \A s \in Ids : call[s].pc \in {"idle", "returned", "refused", "lost"} \/ (Assigned(s) /\ (resultMsgs[s] = 1 \/ call[s].child \in suppressed))
  /\ stopping = {}
  /\ UNCHANGED vars

Next ==
  \/ \E s \in Ids, m \in {"handoff", "assign"}, o \in {"agent", "user"} : StartDelegation(s, m, o)
  \/ \E s \in Ids : ChildCreated(s) \/ ChildStarts(s) \/ ChildCreateFails(s) \/ HandoffStopsWaiting(s) \/ CancelSent(s)
  \/ \E s \in Ids : ParentNextTurn(s) \/ UserStops(s)
  \/ \E c \in Ids : StoppedAnswers(c)
  \/ \E c \in Ids : ChildTurnEnds(c) \/ ChildTurnFails(c) \/ ChildAsksPermission(c) \/ UserAnswersChild(c)
  \/ \E a, b \in Ids : SendMessage(a, b)
  \/ \E s \in Ids : ResultWritten(s)
  \/ \E c \in Ids : EndStamped(c)
  \/ ServerRestarts
  \/ Disable \/ Enable
  \/ Settled

Fairness ==
  /\ \A s \in Ids : WF_vars(ChildCreated(s) \/ ChildStarts(s) \/ ChildCreateFails(s)) /\ WF_vars(CancelSent(s)) /\ WF_vars(ResultWritten(s))
  /\ \A c \in Ids : WF_vars(StoppedAnswers(c))
  /\ \A c \in Ids : SF_vars(ChildTurnEnds(c) \/ ChildTurnFails(c)) /\ WF_vars(UserAnswersChild(c))
  /\ WF_vars(Enable)

Spec == Init /\ [][Next]_vars /\ Fairness

DepthCapped == \A s \in live : Depth(s) <= MaxDepth

OneResultPerCall == \A s \in Ids : results[s] <= 1 /\ resultMsgs[s] <= 1

HandoffReturnsAfterChildStops ==
  \A s \in Ids : call[s].mode = "handoff" /\ call[s].pc = "returned" => st[call[s].child] \notin Busy

OnlyTheUserConsents == \A r \in permLog : r.outcome = "selected" => r.by = "user"

AllowListHolds == \A p \in msgs : CallerAndChildren(p[1], p[2])

StopCancelsRunningChildren == \A c \in stoppedKids : st[c] \notin Busy

StoppedParentGetsNoResult == lateWrite = {}

NoChildOfAStoppedTurnRuns ==
  \A c \in Ids : st[c] \in Busy => ~(parent[c] \in stoppedTurn /\ born[c] = turns[parent[c]])

EveryCallAnswers ==
  \A s \in Ids :
    call[s].pc /= "idle" ~> ((results[s] = 1 \/ call[s].pc = "lost") /\ (Assigned(s) => (resultMsgs[s] = 1 \/ call[s].child \in suppressed)))

=============================================================================
