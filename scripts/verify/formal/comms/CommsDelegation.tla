--------------------------- MODULE CommsDelegation ---------------------------
(* Sessions that start child sessions through handoff and assign, and message
   each other through send_message. The coverage table in
   .claude/skills/verify-mishu-formal-comms/SKILL.md maps every action to the
   function in the code. A step is one macrotask with the microtasks it
   queues: in each step below no other actor's continuation is in that drain. *)
EXTENDS Naturals, FiniteSets

CONSTANTS K, MaxDepth

Ids == 1..K
Root == 1
NoCall == [mode |-> "none", pc |-> "idle", child |-> 0]
Busy == {"running", "needs_permission"}

VARIABLES live, parent, st, call, results, resultMsgs, msgs, permLog, ended

vars == <<live, parent, st, call, results, resultMsgs, msgs, permLog, ended>>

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

StartDelegation(s, mode) ==
  /\ s \in live
  /\ call[s].pc = "idle"
  /\ IF Depth(s) >= MaxDepth
     THEN /\ call' = [call EXCEPT ![s] = [mode |-> mode, pc |-> "refused", child |-> 0]]
          /\ results' = [results EXCEPT ![s] = @ + 1]
     ELSE /\ call' = [call EXCEPT ![s] = [mode |-> mode, pc |-> "creating", child |-> 0]]
          /\ UNCHANGED results
  /\ UNCHANGED <<live, parent, st, resultMsgs, msgs, permLog, ended>>

ChildCreated(s) ==
  /\ call[s].pc = "creating"
  /\ \E c \in Ids \ live :
       /\ \A d \in Ids \ live : c <= d
       /\ live' = live \cup {c}
       /\ parent' = [parent EXCEPT ![c] = s]
       /\ st' = [st EXCEPT ![c] = "running"]
       /\ IF call[s].mode = "handoff"
          THEN /\ call' = [call EXCEPT ![s].pc = "racing", ![s].child = c]
               /\ UNCHANGED results
          ELSE /\ call' = [call EXCEPT ![s].pc = "assigned", ![s].child = c]
               /\ results' = [results EXCEPT ![s] = @ + 1]
  /\ UNCHANGED <<resultMsgs, msgs, permLog, ended>>

ChildCreateFails(s) ==
  /\ call[s].pc = "creating"
  /\ call' = [call EXCEPT ![s].pc = "refused"]
  /\ results' = [results EXCEPT ![s] = @ + 1]
  /\ UNCHANGED <<live, parent, st, resultMsgs, msgs, permLog, ended>>

\* The caller's tool call reacts to its child's turn promise settling.
Settle(c) ==
  LET s == CallerOf(c) IN
  IF call[s].pc \in {"racing", "draining"}
  THEN /\ call' = [call EXCEPT ![s].pc = "returned"]
       /\ results' = [results EXCEPT ![s] = @ + 1]
       /\ UNCHANGED resultMsgs
  ELSE IF call[s].pc = "assigned"
  THEN /\ resultMsgs' = [resultMsgs EXCEPT ![s] = @ + 1]
       /\ UNCHANGED <<call, results>>
  ELSE UNCHANGED <<call, results, resultMsgs>>

ChildTurnEnds(c) ==
  /\ c /= Root
  /\ st[c] = "running"
  /\ ~ended[c]
  /\ st' = [st EXCEPT ![c] = "idle"]
  /\ ended' = [ended EXCEPT ![c] = TRUE]
  /\ Settle(c)
  /\ UNCHANGED <<live, parent, msgs, permLog>>

ChildTurnFails(c) ==
  /\ c /= Root
  /\ st[c] \in Busy
  /\ ~ended[c]
  /\ st' = [st EXCEPT ![c] = "failed"]
  /\ ended' = [ended EXCEPT ![c] = TRUE]
  /\ permLog' = IF st[c] = "needs_permission" THEN permLog \cup {[by |-> "turn", outcome |-> "cancelled"]} ELSE permLog
  /\ Settle(c)
  /\ UNCHANGED <<live, parent, msgs>>

ChildAsksPermission(c) ==
  /\ c /= Root
  /\ st[c] = "running"
  /\ ~ended[c]
  /\ st' = [st EXCEPT ![c] = "needs_permission"]
  /\ UNCHANGED <<live, parent, call, results, resultMsgs, msgs, permLog, ended>>

UserAnswersChild(c) ==
  /\ st[c] = "needs_permission"
  /\ st' = [st EXCEPT ![c] = "running"]
  /\ permLog' = permLog \cup {[by |-> "user", outcome |-> "selected"]}
  /\ UNCHANGED <<live, parent, call, results, resultMsgs, msgs, ended>>

HandoffStopsWaiting(s) ==
  /\ call[s].pc = "racing"
  /\ LET c == call[s].child IN
     /\ call' = [call EXCEPT ![s].pc = IF st[c] \in Busy THEN "cancelling" ELSE "draining"]
     /\ st' = IF st[c] = "needs_permission" THEN [st EXCEPT ![c] = "running"] ELSE st
     /\ permLog' = IF st[c] = "needs_permission" THEN permLog \cup {[by |-> "caller", outcome |-> "cancelled"]} ELSE permLog
  /\ UNCHANGED <<live, parent, results, resultMsgs, msgs, ended>>

CancelSent(s) ==
  /\ call[s].pc = "cancelling"
  /\ IF ended[call[s].child]
     THEN /\ call' = [call EXCEPT ![s].pc = "returned"]
          /\ results' = [results EXCEPT ![s] = @ + 1]
     ELSE /\ call' = [call EXCEPT ![s].pc = "draining"]
          /\ UNCHANGED results
  /\ UNCHANGED <<live, parent, st, resultMsgs, msgs, permLog, ended>>

SendMessage(a, b) ==
  /\ a \in live
  /\ b \in live
  /\ a /= b
  /\ <<a, b>> \notin msgs
  /\ CallerAndChildren(a, b)
  /\ msgs' = msgs \cup {<<a, b>>}
  /\ UNCHANGED <<live, parent, st, call, results, resultMsgs, permLog, ended>>

Settled ==
  /\ \A s \in Ids : call[s].pc \in {"idle", "returned", "refused"} \/ (call[s].pc = "assigned" /\ resultMsgs[s] = 1)
  /\ UNCHANGED vars

Next ==
  \/ \E s \in Ids, m \in {"handoff", "assign"} : StartDelegation(s, m)
  \/ \E s \in Ids : ChildCreated(s) \/ ChildCreateFails(s) \/ HandoffStopsWaiting(s) \/ CancelSent(s)
  \/ \E c \in Ids : ChildTurnEnds(c) \/ ChildTurnFails(c) \/ ChildAsksPermission(c) \/ UserAnswersChild(c)
  \/ \E a, b \in Ids : SendMessage(a, b)
  \/ Settled

Fairness ==
  /\ \A s \in Ids : WF_vars(ChildCreated(s) \/ ChildCreateFails(s)) /\ WF_vars(CancelSent(s))
  /\ \A c \in Ids : SF_vars(ChildTurnEnds(c) \/ ChildTurnFails(c)) /\ WF_vars(UserAnswersChild(c))

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------

DepthCapped == \A s \in live : Depth(s) <= MaxDepth

OneResultPerCall == \A s \in Ids : results[s] <= 1 /\ resultMsgs[s] <= 1

HandoffReturnsAfterChildStops ==
  \A s \in Ids : call[s].mode = "handoff" /\ call[s].pc = "returned" => st[call[s].child] \notin Busy

OnlyTheUserConsents == \A r \in permLog : r.outcome = "selected" => r.by = "user"

AllowListHolds == \A p \in msgs : CallerAndChildren(p[1], p[2])

EveryCallAnswers ==
  \A s \in Ids :
    call[s].pc /= "idle" ~> (results[s] = 1 /\ (call[s].mode = "assign" /\ call[s].pc = "assigned" => resultMsgs[s] = 1))

=============================================================================
