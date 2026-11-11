---------------------------- MODULE CommsDelivery ----------------------------
(* One receiver session and the messages that agent-comms delivers to it.
   The coverage table in .claude/skills/verify-mishu-formal-comms/SKILL.md maps
   every action below to the function in the code that it stands for.

   A step is what Node runs without yielding. A macrotask action (an I/O
   callback) runs only when `sync` and `mq` are empty. `sync` holds the #pump
   calls an action made synchronously, in order, with the status each one
   reads. `mq` is the microtask queue of await continuations. *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS N, MaxUser

Msgs == 1..N
User == 0

VARIABLES status, adapter, opening, perm,
          q, why, delivering, inflight, outcome,
          sync, mq, waiters,
          userCalls, userBusy, userRefused, started, permBy

vars == <<status, adapter, opening, perm, q, why, delivering, inflight, outcome,
          sync, mq, waiters, userCalls, userBusy, userRefused, started, permBy>>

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
  IF adapter THEN mq' = Append(mq, Cont(w, "ok")) /\ UNCHANGED <<waiters, opening>>
  ELSE IF opening THEN waiters' = Append(waiters, w) /\ UNCHANGED <<mq, opening>>
  ELSE opening' = TRUE /\ waiters' = <<w>> /\ UNCHANGED mq

PromptOutcome(r) ==
  IF r /= "ok" THEN r
  ELSE IF ~adapter THEN "agent"
  ELSE IF Step(status, "prompt") = "conflict" THEN "busy"
  ELSE "ok"

-----------------------------------------------------------------------------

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
                 userCalls, userBusy, userRefused, started, permBy>>

OpeningSettles ==
  /\ sync /= <<>>
  /\ Head(sync).k = "release"
  /\ sync' = Tail(sync)
  /\ mq' = mq \o [i \in 1..Len(waiters) |-> Cont(waiters[i], Head(sync).s)]
  /\ waiters' = <<>>
  /\ UNCHANGED <<status, adapter, opening, perm, q, why, delivering, inflight, outcome,
                 userCalls, userBusy, userRefused, started, permBy>>

MessagePromptResumes ==
  /\ Micro
  /\ Head(mq).w = "pump"
  /\ LET res == PromptOutcome(Head(mq).r) IN
     /\ outcome' = res
     /\ mq' = Append(Tail(mq), Cont("settle", "none"))
     /\ IF res = "ok"
        THEN /\ status' = Step(status, "prompt")
             /\ q' = Refreshed("running")
             /\ started' = Append(started, inflight)
             /\ sync' = <<PumpOn("running")>>
        ELSE UNCHANGED <<status, q, started, sync>>
  /\ UNCHANGED <<adapter, opening, perm, why, delivering, inflight, waiters,
                 userCalls, userBusy, userRefused, permBy>>

PumpSettles ==
  /\ Micro
  /\ Head(mq).w = "settle"
  /\ mq' = Tail(mq)
  /\ q' = [q EXCEPT ![inflight] = IF outcome = "ok" THEN "delivered" ELSE "failed"]
  /\ why' = IF outcome = "ok" THEN why ELSE [why EXCEPT ![inflight] = outcome]
  /\ delivering' = FALSE
  /\ inflight' = 0
  /\ outcome' = "none"
  /\ sync' = <<PumpOn(status)>>
  /\ UNCHANGED <<status, adapter, opening, perm, waiters,
                 userCalls, userBusy, userRefused, started, permBy>>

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
                 userCalls, permBy>>

SendMessage ==
  /\ Quiet
  /\ \E m \in Msgs :
       /\ q[m] = "unsent"
       /\ \A k \in Msgs : k < m => q[k] /= "unsent"
       /\ q' = [q EXCEPT ![m] = WaitingState(status)]
  /\ sync' = <<PumpOn(status)>>
  /\ UNCHANGED <<status, adapter, opening, perm, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy>>

UserPrompts ==
  /\ Quiet
  /\ userCalls < MaxUser
  /\ ~userBusy
  /\ status \in {"idle", "closed", "failed"}
  /\ userCalls' = userCalls + 1
  /\ userBusy' = TRUE
  /\ EnsureLive("user")
  /\ UNCHANGED <<status, adapter, perm, q, why, delivering, inflight, outcome, sync,
                 userRefused, started, permBy>>

OpenAttaches ==
  /\ Quiet
  /\ opening
  /\ ~adapter
  /\ adapter' = TRUE
  /\ UNCHANGED <<status, opening, perm, q, why, delivering, inflight, outcome, sync, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy>>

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
                 userCalls, userBusy, userRefused, started, permBy>>

OpenFails ==
  /\ Quiet
  /\ opening
  /\ opening' = FALSE
  /\ adapter' = FALSE
  /\ sync' = <<Release("agent")>>
  /\ UNCHANGED <<status, perm, q, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy>>

AgentAsksPermission ==
  /\ Quiet
  /\ status = "running"
  /\ adapter
  /\ perm' = TRUE
  /\ status' = Step(status, "permission-requested")
  /\ q' = Refreshed("needs_permission")
  /\ sync' = <<PumpOn("needs_permission")>>
  /\ UNCHANGED <<adapter, opening, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy>>

UserAnswersPermission ==
  /\ Quiet
  /\ perm
  /\ perm' = FALSE
  /\ permBy' = permBy \cup {"user"}
  /\ status' = Step(status, "permission-answered")
  /\ q' = Refreshed("running")
  /\ sync' = <<PumpOn("running")>>
  /\ UNCHANGED <<adapter, opening, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started>>

TurnEnds ==
  /\ Quiet
  /\ status = "running"
  /\ adapter
  /\ status' = Step(status, "done")
  /\ q' = Refreshed("idle")
  /\ sync' = <<PumpOn("idle")>>
  /\ UNCHANGED <<adapter, opening, perm, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy>>

TurnFails ==
  /\ Quiet
  /\ status \in {"running", "needs_permission"}
  /\ status' = "failed"
  /\ q' = Refreshed("failed")
  /\ perm' = FALSE
  /\ IF perm
     THEN /\ permBy' = permBy \cup {"turn"}
          /\ sync' = <<PumpOn("running"), PumpOn("failed")>>
     ELSE /\ sync' = <<PumpOn("failed")>>
          /\ UNCHANGED permBy
  /\ UNCHANGED <<adapter, opening, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started>>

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
                 userCalls, userBusy, userRefused, started, permBy>>

Settled ==
  /\ Quiet
  /\ ~opening
  /\ ~userBusy
  /\ ~delivering
  /\ \A m \in Msgs : q[m] \in {"delivered", "failed"}
  /\ UNCHANGED vars

Next ==
  \/ Pump \/ OpeningSettles
  \/ MessagePromptResumes \/ PumpSettles \/ UserPromptResumes
  \/ SendMessage \/ UserPrompts
  \/ OpenAttaches \/ OpenFinishes \/ OpenFails
  \/ AgentAsksPermission \/ UserAnswersPermission
  \/ TurnEnds \/ TurnFails \/ AgentExits
  \/ Settled

Fairness ==
  /\ WF_vars(Pump) /\ WF_vars(OpeningSettles)
  /\ WF_vars(MessagePromptResumes) /\ WF_vars(PumpSettles) /\ WF_vars(UserPromptResumes)
  /\ WF_vars(OpenAttaches) /\ WF_vars(OpenFinishes \/ OpenFails)
  /\ SF_vars(TurnEnds \/ TurnFails) /\ WF_vars(UserAnswersPermission)

Spec == Init /\ [][Next]_vars /\ Fairness

ReceiverStaysOpen == ~opening

-----------------------------------------------------------------------------

NeverDeliveredTwice ==
  \A m \in Msgs : Cardinality({i \in 1..Len(started) : started[i] = m}) <= 1

OldestFirst ==
  /\ \A m, k \in Msgs : k < m /\ q[m] = "delivered" => q[k] \in {"delivered", "failed"}
  /\ \A i, j \in 1..Len(started) :
       i < j /\ started[i] \in Msgs /\ started[j] \in Msgs => started[i] < started[j]

NeverLost == \A m \in Msgs : q[m] = "failed" => why[m] = "agent"

HeldWhileWaitingOnUser ==
  \A m \in Msgs : Waiting(m) => (q[m] = "blocked" <=> status = "needs_permission")

MessageNeverAnswersPermission == permBy \subseteq {"user", "turn"}

UserPromptNeverPreempted == ~userRefused

EveryMessageSettles ==
  \A m \in Msgs : Waiting(m) ~> q[m] \in {"delivered", "failed"}

=============================================================================
