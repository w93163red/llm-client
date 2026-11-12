---------------------------- MODULE CommsDelivery ----------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS N, MaxUser, MaxRestarts

Msgs == 1..N
User == 0

VARIABLES status, adapter, opening, perm,
          q, why, delivering, inflight, outcome,
          sync, mq, waiters,
          userCalls, userBusy, userRefused, started, permBy,
          logged, unlogged, tx, flushing, restarts, gone

vars == <<status, adapter, opening, perm, q, why, delivering, inflight, outcome,
          sync, mq, waiters, userCalls, userBusy, userRefused, started, permBy,
          logged, unlogged, tx, flushing, restarts, gone>>

disk == <<logged, unlogged, tx, restarts, gone>>

Step(s, input) ==
  CASE s = "closed" /\ input = "open" -> "idle"
    [] s = "idle" /\ input = "prompt" -> "running"
    [] s = "idle" /\ input = "close" -> "closed"
    [] s = "running" /\ input = "permission-requested" -> "needs_permission"
    [] s = "needs_permission" /\ input = "permission-answered" -> "running"
    [] s \in {"running", "needs_permission"} /\ input = "done" -> "idle"
    [] s \in {"running", "needs_permission"} /\ input = "fail" -> "failed"
    [] s \in {"running", "needs_permission"} /\ input = "close" -> "closed"
    [] s = "failed" /\ input = "prompt" -> "running"
    [] s = "failed" /\ input = "open" -> "idle"
    [] s = "failed" /\ input = "close" -> "closed"
    [] OTHER -> "conflict"

Deliverable(s) == s \in {"idle", "failed", "closed"}
WaitingState(s) == IF s = "needs_permission" THEN "blocked" ELSE "queued"
Waiting(m) == q[m] \in {"queued", "blocked"}
Refreshed(s) == [m \in Msgs |-> IF Waiting(m) THEN WaitingState(s) ELSE q[m]]
Oldest == CHOOSE m \in Msgs : Waiting(m) /\ \A k \in Msgs : k < m => ~Waiting(k)

PumpOn(s) == [k |-> "pump", s |-> s]
Release(r) == [k |-> "release", s |-> r]
Cont(w, r) == [w |-> w, r |-> r]

Quiet == sync = <<>> /\ mq = <<>>
Micro == sync = <<>> /\ mq /= <<>>

EnsureLive(w) ==
  IF opening THEN waiters' = Append(waiters, w) /\ UNCHANGED <<mq, opening>>
  ELSE IF adapter THEN mq' = Append(mq, Cont(w, "ok")) /\ UNCHANGED <<waiters, opening>>
  ELSE opening' = TRUE /\ waiters' = <<w>> /\ UNCHANGED mq

PromptOutcome(r) ==
  IF r /= "ok" THEN r
  ELSE IF ~adapter THEN "agent"
  ELSE IF Step(status, "prompt") = "conflict" THEN "busy"
  ELSE "ok"

MessageOutcome(r) ==
  IF r /= "ok" THEN r
  ELSE IF userBusy \/ ~adapter \/ Step(status, "prompt") = "conflict" THEN "yield"
  ELSE "ok"

Init ==
  /\ status \in {"closed", "idle"}
  /\ adapter = (status = "idle")
  /\ opening = FALSE
  /\ perm = FALSE
  /\ q = [m \in Msgs |-> "unsent"]
  /\ why = [m \in Msgs |-> "none"]
  /\ delivering = FALSE
  /\ inflight = 0
  /\ outcome = "none"
  /\ sync = <<>>
  /\ mq = <<>>
  /\ waiters = <<>>
  /\ userCalls = 0
  /\ userBusy = FALSE
  /\ userRefused = FALSE
  /\ started = <<>>
  /\ permBy = {}
  /\ logged = [m \in Msgs |-> "none"]
  /\ unlogged = {}
  /\ tx = [m \in Msgs |-> 0]
  /\ flushing = FALSE
  /\ restarts = 0
  /\ gone = FALSE

Pump ==
  /\ sync /= <<>>
  /\ Head(sync).k = "pump"
  /\ sync' = Tail(sync)
  /\ IF delivering \/ ~Deliverable(Head(sync).s) \/ ~\E m \in Msgs : Waiting(m)
     THEN UNCHANGED <<delivering, inflight, mq, waiters, opening>>
     ELSE /\ delivering' = TRUE
          /\ inflight' = Oldest
          /\ EnsureLive("pump")
  /\ UNCHANGED <<status, adapter, perm, q, why, outcome,
                 userCalls, userBusy, userRefused, started, permBy, flushing>>
  /\ UNCHANGED disk

OpeningSettles ==
  /\ sync /= <<>>
  /\ Head(sync).k = "release"
  /\ sync' = Tail(sync)
  /\ mq' = mq \o [i \in 1..Len(waiters) |-> Cont(waiters[i], Head(sync).s)]
  /\ waiters' = <<>>
  /\ UNCHANGED <<status, adapter, opening, perm, q, why, delivering, inflight, outcome,
                 userCalls, userBusy, userRefused, started, permBy, flushing>>
  /\ UNCHANGED disk

MessagePromptResumes ==
  /\ Micro
  /\ Head(mq).w = "pump"
  /\ LET res == MessageOutcome(Head(mq).r) IN
     /\ outcome' = res
     /\ IF res = "ok"
        THEN /\ status' = Step(status, "prompt")
             /\ q' = Refreshed("running")
             /\ flushing' = TRUE
             /\ mq' = Tail(mq)
             /\ sync' = <<PumpOn("running")>>
        ELSE /\ mq' = Append(Tail(mq), Cont("settle", "none"))
             /\ UNCHANGED <<status, q, flushing, sync>>
  /\ UNCHANGED <<adapter, opening, perm, why, delivering, inflight, waiters,
                 userCalls, userBusy, userRefused, started, permBy>>
  /\ UNCHANGED disk

TranscriptFlushed ==
  /\ Quiet
  /\ flushing
  /\ flushing' = FALSE
  /\ tx' = [tx EXCEPT ![inflight] = @ + 1]
  /\ mq' = <<Cont("send", "none")>>
  /\ UNCHANGED <<status, adapter, opening, perm, q, why, delivering, inflight, outcome,
                 sync, waiters, userCalls, userBusy, userRefused, started, permBy,
                 logged, unlogged, restarts, gone>>

PromptSent ==
  /\ Micro
  /\ Head(mq).w = "send"
  /\ started' = Append(started, inflight)
  /\ mq' = Append(Tail(mq), Cont("settle", "none"))
  /\ UNCHANGED <<status, adapter, opening, perm, q, why, delivering, inflight, outcome,
                 sync, waiters, userCalls, userBusy, userRefused, permBy, flushing>>
  /\ UNCHANGED disk

PumpSettles ==
  /\ Micro
  /\ Head(mq).w = "settle"
  /\ mq' = Tail(mq)
  /\ IF outcome \in {"ok", "yield"}
     THEN /\ q' = IF outcome = "ok" THEN [q EXCEPT ![inflight] = "delivered"] ELSE q
          /\ unlogged' = IF outcome = "ok" THEN unlogged \cup {inflight} ELSE unlogged
          /\ delivering' = FALSE
          /\ inflight' = 0
          /\ outcome' = "none"
          /\ sync' = <<PumpOn(status)>>
          /\ UNCHANGED why
     ELSE /\ q' = [q EXCEPT ![inflight] = "failed"]
          /\ why' = [why EXCEPT ![inflight] = outcome]
          /\ unlogged' = unlogged \cup {inflight}
          /\ outcome' = "awaiting-log"
          /\ UNCHANGED <<delivering, inflight, sync>>
  /\ UNCHANGED <<status, adapter, opening, perm, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushing,
                 logged, tx, restarts, gone>>

LogWritten ==
  /\ Quiet
  /\ \E m \in unlogged :
       /\ logged' = [logged EXCEPT ![m] = q[m]]
       /\ unlogged' = unlogged \ {m}
       /\ IF outcome = "awaiting-log" /\ m = inflight
          THEN /\ delivering' = FALSE
               /\ inflight' = 0
               /\ outcome' = "none"
               /\ sync' = <<PumpOn(status)>>
          ELSE UNCHANGED <<delivering, inflight, outcome, sync>>
  /\ UNCHANGED <<status, adapter, opening, perm, q, why, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushing,
                 tx, restarts, gone>>

UserPromptResumes ==
  /\ Micro
  /\ Head(mq).w = "user"
  /\ LET res == PromptOutcome(Head(mq).r) IN
     /\ userRefused' = (userRefused \/ res = "busy")
     /\ IF res = "ok"
        THEN /\ status' = Step(status, "prompt")
             /\ q' = Refreshed("running")
             /\ started' = Append(started, User)
             /\ sync' = <<PumpOn("running")>>
        ELSE UNCHANGED <<status, q, started, sync>>
  /\ mq' = Tail(mq)
  /\ userBusy' = FALSE
  /\ UNCHANGED <<adapter, opening, perm, why, delivering, inflight, outcome, waiters,
                 userCalls, permBy, flushing>>
  /\ UNCHANGED disk

SendMessage ==
  /\ Quiet
  /\ ~gone
  /\ \E m \in Msgs :
       /\ q[m] = "unsent"
       /\ \A k \in Msgs : k < m => q[k] /= "unsent"
       /\ q' = [q EXCEPT ![m] = WaitingState(status)]
       /\ logged' = [logged EXCEPT ![m] = "sent"]
  /\ sync' = <<PumpOn(status)>>
  /\ UNCHANGED <<status, adapter, opening, perm, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushing,
                 unlogged, tx, restarts, gone>>

UserPrompts ==
  /\ Quiet
  /\ ~gone
  /\ userCalls < MaxUser
  /\ ~userBusy
  /\ status \in {"idle", "closed", "failed"}
  /\ userCalls' = userCalls + 1
  /\ userBusy' = TRUE
  /\ EnsureLive("user")
  /\ UNCHANGED <<status, adapter, perm, q, why, delivering, inflight, outcome, sync,
                 userRefused, started, permBy, flushing>>
  /\ UNCHANGED disk

OpenAttaches ==
  /\ Quiet
  /\ opening
  /\ ~adapter
  /\ adapter' = TRUE
  /\ UNCHANGED <<status, opening, perm, q, why, delivering, inflight, outcome, sync, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushing>>
  /\ UNCHANGED disk

OpenFinishes ==
  /\ Quiet
  /\ opening
  /\ adapter
  /\ opening' = FALSE
  /\ IF Step(status, "open") /= "conflict"
     THEN /\ status' = Step(status, "open")
          /\ q' = Refreshed(Step(status, "open"))
          /\ sync' = <<PumpOn(Step(status, "open")), Release("ok")>>
     ELSE /\ sync' = <<Release("busy")>>
          /\ UNCHANGED <<status, q>>
  /\ UNCHANGED <<adapter, perm, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushing>>
  /\ UNCHANGED disk

OpenFails ==
  /\ Quiet
  /\ opening
  /\ opening' = FALSE
  /\ adapter' = FALSE
  /\ sync' = <<Release("agent")>>
  /\ UNCHANGED <<status, perm, q, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushing>>
  /\ UNCHANGED disk

AgentAsksPermission ==
  /\ Quiet
  /\ status = "running"
  /\ adapter
  /\ ~flushing
  /\ perm' = TRUE
  /\ status' = Step(status, "permission-requested")
  /\ q' = Refreshed("needs_permission")
  /\ sync' = <<PumpOn("needs_permission")>>
  /\ UNCHANGED <<adapter, opening, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushing>>
  /\ UNCHANGED disk

UserAnswersPermission ==
  /\ Quiet
  /\ perm
  /\ perm' = FALSE
  /\ permBy' = permBy \cup {"user"}
  /\ status' = Step(status, "permission-answered")
  /\ q' = Refreshed("running")
  /\ sync' = <<PumpOn("running")>>
  /\ UNCHANGED <<adapter, opening, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, flushing>>
  /\ UNCHANGED disk

TurnEnds ==
  /\ Quiet
  /\ status = "running"
  /\ adapter
  /\ ~flushing
  /\ status' = Step(status, "done")
  /\ q' = Refreshed("idle")
  /\ sync' = <<PumpOn("idle")>>
  /\ UNCHANGED <<adapter, opening, perm, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushing>>
  /\ UNCHANGED disk

TurnFails ==
  /\ Quiet
  /\ status \in {"running", "needs_permission"}
  /\ ~flushing
  /\ status' = "failed"
  /\ q' = Refreshed("failed")
  /\ perm' = FALSE
  /\ IF perm
     THEN /\ permBy' = permBy \cup {"turn"}
          /\ sync' = <<PumpOn("running"), PumpOn("failed")>>
     ELSE /\ sync' = <<PumpOn("failed")>>
          /\ UNCHANGED permBy
  /\ UNCHANGED <<adapter, opening, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, flushing>>
  /\ UNCHANGED disk

AgentExits ==
  /\ Quiet
  /\ adapter
  /\ ~opening
  /\ adapter' = FALSE
  /\ IF status = "idle"
     THEN /\ status' = Step(status, "close")
          /\ q' = Refreshed("closed")
          /\ sync' = <<PumpOn("closed")>>
     ELSE UNCHANGED <<status, q, sync>>
  /\ UNCHANGED <<opening, perm, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushing>>
  /\ UNCHANGED disk

Recovered(m, isGone) ==
  CASE logged[m] \in {"none", "delivered", "failed"} -> IF logged[m] = "none" THEN "unsent" ELSE logged[m]
    [] isGone -> "failed"
    [] tx[m] > 0 -> "delivered"
    [] OTHER -> "queued"

ServerRestarts ==
  /\ restarts < MaxRestarts
  /\ restarts' = restarts + 1
  /\ \E deleted \in BOOLEAN :
       LET isGone == gone \/ deleted
           settledNow == {m \in Msgs : logged[m] = "sent" /\ Recovered(m, isGone) /= "queued"}
       IN /\ gone' = isGone
          /\ q' = [m \in Msgs |-> Recovered(m, isGone)]
          /\ why' = [m \in Msgs |-> IF logged[m] = "failed" THEN why[m]
                                    ELSE IF m \in settledNow /\ isGone THEN "receiver-gone"
                                    ELSE "none"]
          /\ unlogged' = settledNow
          /\ sync' = IF isGone THEN <<>> ELSE <<PumpOn("closed")>>
  /\ status' = "closed"
  /\ adapter' = FALSE
  /\ opening' = FALSE
  /\ perm' = FALSE
  /\ delivering' = FALSE
  /\ inflight' = 0
  /\ outcome' = "none"
  /\ flushing' = FALSE
  /\ mq' = <<>>
  /\ waiters' = <<>>
  /\ userBusy' = FALSE
  /\ UNCHANGED <<userCalls, userRefused, started, permBy, logged, tx>>

Settled ==
  /\ Quiet
  /\ ~opening
  /\ ~userBusy
  /\ ~delivering
  /\ unlogged = {}
  /\ \A m \in Msgs : q[m] \in {"delivered", "failed"} \/ (gone /\ q[m] = "unsent")
  /\ UNCHANGED vars

Next ==
  \/ Pump \/ OpeningSettles
  \/ MessagePromptResumes \/ TranscriptFlushed \/ PromptSent \/ PumpSettles \/ LogWritten
  \/ UserPromptResumes
  \/ SendMessage \/ UserPrompts
  \/ OpenAttaches \/ OpenFinishes \/ OpenFails
  \/ AgentAsksPermission \/ UserAnswersPermission
  \/ TurnEnds \/ TurnFails \/ AgentExits
  \/ ServerRestarts
  \/ Settled

Fairness ==
  /\ WF_vars(Pump) /\ WF_vars(OpeningSettles)
  /\ WF_vars(MessagePromptResumes) /\ WF_vars(TranscriptFlushed) /\ WF_vars(PromptSent)
  /\ WF_vars(PumpSettles) /\ WF_vars(LogWritten) /\ WF_vars(UserPromptResumes)
  /\ WF_vars(OpenAttaches) /\ WF_vars(OpenFinishes \/ OpenFails)
  /\ SF_vars(TurnEnds \/ TurnFails) /\ WF_vars(UserAnswersPermission)

Spec == Init /\ [][Next]_vars /\ Fairness

ReceiverStaysOpen == ~opening

NeverDeliveredTwice ==
  \A m \in Msgs : Cardinality({i \in 1..Len(started) : started[i] = m}) <= 1

NeverDuplicated == \A m \in Msgs : tx[m] <= 1

OldestFirst ==
  /\ \A m, k \in Msgs : k < m /\ q[m] = "delivered" => q[k] \in {"delivered", "failed"}
  /\ \A i, j \in 1..Len(started) :
       i < j /\ started[i] \in Msgs /\ started[j] \in Msgs => started[i] < started[j]

NeverLost ==
  \A m \in Msgs :
    /\ q[m] = "failed" => why[m] \in {"agent", "receiver-gone"}
    /\ why[m] = "receiver-gone" => gone

HeldWhileWaitingOnUser ==
  \A m \in Msgs : Waiting(m) => (q[m] = "blocked" <=> status = "needs_permission")

MessageNeverAnswersPermission == permBy \subseteq {"user", "turn"}

UserPromptNeverPreempted == ~userRefused

EveryMessageSettles ==
  \A m \in Msgs : Waiting(m) ~> q[m] \in {"delivered", "failed"}

=============================================================================
