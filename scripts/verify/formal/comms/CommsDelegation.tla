--------------------------- MODULE CommsDelegation ---------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS K, MaxDepth, MaxRestarts, MaxReapplies

Ids == 1..K
Root == 1
NoCall == [mode |-> "none", pc |-> "idle", child |-> 0]
Busy == {"running", "needs_permission"}

VARIABLES live, parent, st, call, results, resultMsgs, msgs, permLog, ended, writing, endedDisk, restarts,
          enabled, reapplies, adopted, staleSpawns

vars == <<live, parent, st, call, results, resultMsgs, msgs, permLog, ended, writing, endedDisk, restarts,
          enabled, reapplies, adopted, staleSpawns>>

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

StartDelegation(s, mode) ==
  /\ enabled
  /\ s \in live
  /\ call[s].pc = "idle"
  /\ IF Depth(s) >= MaxDepth
     THEN /\ call' = [call EXCEPT ![s] = [mode |-> mode, pc |-> "refused", child |-> 0]]
          /\ results' = [results EXCEPT ![s] = @ + 1]
     ELSE /\ call' = [call EXCEPT ![s] = [mode |-> mode, pc |-> "creating", child |-> 0]]
          /\ UNCHANGED results
  /\ UNCHANGED <<live, parent, st, resultMsgs, msgs, permLog, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars

ChildCreated(s) ==
  /\ call[s].pc = "creating"
  /\ \E c \in Ids \ live :
       /\ \A d \in Ids \ live : c <= d
       /\ live' = live \cup {c}
       /\ parent' = [parent EXCEPT ![c] = s]
       /\ st' = [st EXCEPT ![c] = "running"]
       /\ IF call[s].mode = "handoff"
          THEN /\ call' = [call EXCEPT ![s].pc = IF s \in staleSpawns THEN "lost" ELSE "racing", ![s].child = c]
               /\ UNCHANGED results
          ELSE /\ call' = [call EXCEPT ![s].pc = "assigned", ![s].child = c]
               /\ results' = [results EXCEPT ![s] = @ + 1]
  /\ adopted' = IF call[s].mode = "assign" /\ enabled THEN adopted \cup {s} ELSE adopted
  /\ staleSpawns' = staleSpawns \ {s}
  /\ UNCHANGED <<resultMsgs, msgs, permLog, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>

ChildCreateFails(s) ==
  /\ call[s].pc = "creating"
  /\ call' = [call EXCEPT ![s].pc = "refused"]
  /\ results' = [results EXCEPT ![s] = @ + 1]
  /\ UNCHANGED <<live, parent, st, resultMsgs, msgs, permLog, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars

Settle(c) ==
  LET s == CallerOf(c) IN
  IF call[s].pc \in {"racing", "draining"}
  THEN /\ call' = [call EXCEPT ![s].pc = "returned"]
       /\ results' = [results EXCEPT ![s] = @ + 1]
       /\ UNCHANGED <<resultMsgs, writing>>
  ELSE IF call[s].pc = "assigned" /\ enabled /\ s \in adopted
  THEN /\ writing' = writing \cup {s}
       /\ UNCHANGED <<call, results, resultMsgs>>
  ELSE UNCHANGED <<call, results, resultMsgs, writing>>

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

ChildAsksPermission(c) ==
  /\ c /= Root
  /\ st[c] = "running"
  /\ ~ended[c]
  /\ st' = [st EXCEPT ![c] = "needs_permission"]
  /\ UNCHANGED <<live, parent, call, results, resultMsgs, msgs, permLog, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars

UserAnswersChild(c) ==
  /\ st[c] = "needs_permission"
  /\ st' = [st EXCEPT ![c] = "running"]
  /\ permLog' = permLog \cup {[by |-> "user", outcome |-> "selected"]}
  /\ UNCHANGED <<live, parent, call, results, resultMsgs, msgs, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars

HandoffStopsWaiting(s) ==
  /\ call[s].pc = "racing"
  /\ LET c == call[s].child IN
     /\ call' = [call EXCEPT ![s].pc = IF st[c] \in Busy THEN "cancelling" ELSE "draining"]
     /\ st' = IF st[c] = "needs_permission" THEN [st EXCEPT ![c] = "running"] ELSE st
     /\ permLog' = IF st[c] = "needs_permission" THEN permLog \cup {[by |-> "caller", outcome |-> "cancelled"]} ELSE permLog
  /\ UNCHANGED <<live, parent, results, resultMsgs, msgs, ended>>
  /\ UNCHANGED <<writing, survivesRestart>>
  /\ UNCHANGED ownershipVars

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

Assigned(s) == call[s].mode = "assign" /\ call[s].pc = "assigned"

ResultWritten(s) ==
  /\ s \in writing
  /\ writing' = writing \ {s}
  /\ resultMsgs' = [resultMsgs EXCEPT ![s] = @ + 1]
  /\ UNCHANGED <<live, parent, st, call, results, msgs, permLog, ended, endedDisk, restarts, enabled, reapplies>>
  /\ UNCHANGED ownershipVars

EndStamped(c) ==
  /\ ended[c]
  /\ ~endedDisk[c]
  /\ CallerOf(c) /= 0
  /\ Assigned(CallerOf(c))
  /\ call[CallerOf(c)].child = c
  /\ resultMsgs[CallerOf(c)] >= 1
  /\ endedDisk' = [endedDisk EXCEPT ![c] = TRUE]
  /\ UNCHANGED <<live, parent, st, call, results, resultMsgs, msgs, permLog, ended, writing, restarts, enabled, reapplies>>
  /\ UNCHANGED ownershipVars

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
  /\ UNCHANGED <<live, parent, results, msgs, endedDisk, reapplies>>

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
  /\ UNCHANGED <<live, parent, st, results, msgs, permLog, ended, endedDisk, restarts>>

Enable ==
  /\ ~enabled
  /\ enabled' = TRUE
  /\ writing' = {s \in Ids : Assigned(s) /\ ended[call[s].child] /\ ~endedDisk[call[s].child] /\ resultMsgs[s] = 0}
  /\ adopted' = {s \in Ids : Assigned(s)}
  /\ UNCHANGED <<live, parent, st, call, results, resultMsgs, msgs, permLog, ended, endedDisk, restarts, reapplies, staleSpawns>>

Settled ==
  /\ enabled
  /\ writing = {}
  /\ \A s \in Ids : call[s].pc \in {"idle", "returned", "refused", "lost"} \/ (Assigned(s) /\ resultMsgs[s] = 1)
  /\ UNCHANGED vars

Next ==
  \/ \E s \in Ids, m \in {"handoff", "assign"} : StartDelegation(s, m)
  \/ \E s \in Ids : ChildCreated(s) \/ ChildCreateFails(s) \/ HandoffStopsWaiting(s) \/ CancelSent(s)
  \/ \E c \in Ids : ChildTurnEnds(c) \/ ChildTurnFails(c) \/ ChildAsksPermission(c) \/ UserAnswersChild(c)
  \/ \E a, b \in Ids : SendMessage(a, b)
  \/ \E s \in Ids : ResultWritten(s)
  \/ \E c \in Ids : EndStamped(c)
  \/ ServerRestarts
  \/ Disable \/ Enable
  \/ Settled

Fairness ==
  /\ \A s \in Ids : WF_vars(ChildCreated(s) \/ ChildCreateFails(s)) /\ WF_vars(CancelSent(s)) /\ WF_vars(ResultWritten(s))
  /\ \A c \in Ids : SF_vars(ChildTurnEnds(c) \/ ChildTurnFails(c)) /\ WF_vars(UserAnswersChild(c))
  /\ WF_vars(Enable)

Spec == Init /\ [][Next]_vars /\ Fairness

DepthCapped == \A s \in live : Depth(s) <= MaxDepth

OneResultPerCall == \A s \in Ids : results[s] <= 1 /\ resultMsgs[s] <= 1

HandoffReturnsAfterChildStops ==
  \A s \in Ids : call[s].mode = "handoff" /\ call[s].pc = "returned" => st[call[s].child] \notin Busy

OnlyTheUserConsents == \A r \in permLog : r.outcome = "selected" => r.by = "user"

AllowListHolds == \A p \in msgs : CallerAndChildren(p[1], p[2])

EveryCallAnswers ==
  \A s \in Ids :
    call[s].pc /= "idle" ~> ((results[s] = 1 \/ call[s].pc = "lost") /\ (Assigned(s) => resultMsgs[s] = 1))

=============================================================================
