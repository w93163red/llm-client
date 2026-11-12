---------------------------- MODULE CommsDelivery ----------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS N, MaxUser, MaxRestarts, MaxReapplies, MaxWriteFails

Msgs == 1..N
User == 0

VARIABLES status, adapter, opening, perm,
          q, why, delivering, inflight, outcome,
          sync, mq, waiters,
          userCalls, userBusy, userRefused, started, permBy,
          logged, unlogged, tx, flushMsg, restarts, gone,
          mem, cw, writeFailed, writeFails, enabled, reapplies, oldInflight, oldOutcome, flushOld

vars == <<status, adapter, opening, perm, q, why, delivering, inflight, outcome,
          sync, mq, waiters, userCalls, userBusy, userRefused, started, permBy,
          logged, unlogged, tx, flushMsg, restarts, gone,
          mem, cw, writeFailed, writeFails, enabled, reapplies, oldInflight, oldOutcome, flushOld>>

disk == <<logged, unlogged, tx, restarts, gone>>

process == <<mem, cw, writeFailed, writeFails, enabled, reapplies, oldInflight, oldOutcome, flushOld>>

Flushing == flushMsg /= 0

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

MessageOutcome(r, m) ==
  IF r /= "ok" THEN r
  ELSE IF cw[m] = "written" THEN "already"
  ELSE IF cw[m] = "failed" THEN "write-failed"
  ELSE IF userBusy \/ ~adapter \/ Step(status, "prompt") = "conflict" THEN "yield"
  ELSE "ok"

FirstWins(m, v) == IF logged[m] = "sent" THEN v ELSE logged[m]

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
  /\ flushMsg = 0
  /\ restarts = 0
  /\ gone = FALSE
  /\ mem = [m \in Msgs |-> 0]
  /\ cw = [m \in Msgs |-> "none"]
  /\ writeFailed = [m \in Msgs |-> FALSE]
  /\ writeFails = 0
  /\ enabled = TRUE
  /\ reapplies = 0
  /\ oldInflight = 0
  /\ oldOutcome = "none"
  /\ flushOld = FALSE

Pump ==
  /\ sync /= <<>>
  /\ Head(sync).k = "pump"
  /\ sync' = Tail(sync)
  /\ IF ~enabled \/ delivering \/ ~Deliverable(Head(sync).s) \/ ~\E m \in Msgs : Waiting(m)
     THEN UNCHANGED <<delivering, inflight, mq, waiters, opening>>
     ELSE /\ delivering' = TRUE
          /\ inflight' = Oldest
          /\ EnsureLive("pump")
  /\ UNCHANGED <<status, adapter, perm, q, why, outcome,
                 userCalls, userBusy, userRefused, started, permBy, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

OpeningSettles ==
  /\ sync /= <<>>
  /\ Head(sync).k = "release"
  /\ sync' = Tail(sync)
  /\ mq' = mq \o [i \in 1..Len(waiters) |-> Cont(waiters[i], Head(sync).s)]
  /\ waiters' = <<>>
  /\ UNCHANGED <<status, adapter, opening, perm, q, why, delivering, inflight, outcome,
                 userCalls, userBusy, userRefused, started, permBy, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

StartsCommsTurn(m, old) ==
  /\ status' = Step(status, "prompt")
  /\ q' = Refreshed("running")
  /\ mem' = [mem EXCEPT ![m] = @ + 1]
  /\ cw' = [cw EXCEPT ![m] = "pending"]
  /\ flushMsg' = m
  /\ flushOld' = old
  /\ sync' = <<PumpOn("running")>>

MessagePromptResumes ==
  /\ Micro
  /\ Head(mq).w = "pump"
  /\ LET res == MessageOutcome(Head(mq).r, inflight) IN
     /\ outcome' = res
     /\ IF res = "ok"
        THEN /\ StartsCommsTurn(inflight, FALSE)
             /\ mq' = Tail(mq)
        ELSE /\ mq' = Append(Tail(mq), Cont("settle", "none"))
             /\ UNCHANGED <<status, q, flushMsg, sync, mem, cw, flushOld>>
  /\ UNCHANGED <<adapter, opening, perm, why, delivering, inflight, waiters,
                 userCalls, userBusy, userRefused, started, permBy>>
  /\ UNCHANGED disk
  /\ UNCHANGED <<writeFailed, writeFails, enabled, reapplies, oldInflight, oldOutcome>>

OldPromptResumes ==
  /\ Micro
  /\ Head(mq).w = "oldpump"
  /\ LET res == MessageOutcome(Head(mq).r, oldInflight) IN
     /\ oldOutcome' = res
     /\ IF res = "ok"
        THEN /\ StartsCommsTurn(oldInflight, TRUE)
             /\ mq' = Tail(mq)
        ELSE /\ mq' = Append(Tail(mq), Cont("oldsettle", "none"))
             /\ UNCHANGED <<status, q, flushMsg, sync, mem, cw, flushOld>>
  /\ UNCHANGED <<adapter, opening, perm, why, delivering, inflight, outcome, waiters,
                 userCalls, userBusy, userRefused, started, permBy>>
  /\ UNCHANGED disk
  /\ UNCHANGED <<writeFailed, writeFails, enabled, reapplies, oldInflight>>

TranscriptFlushed ==
  /\ Quiet
  /\ Flushing
  /\ flushMsg' = 0
  /\ tx' = [tx EXCEPT ![flushMsg] = @ + 1]
  /\ cw' = [cw EXCEPT ![flushMsg] = "written"]
  /\ mq' = <<Cont(IF flushOld THEN "oldsend" ELSE "send", "none")>>
  /\ UNCHANGED <<status, adapter, opening, perm, q, why, delivering, inflight, outcome,
                 sync, waiters, userCalls, userBusy, userRefused, started, permBy,
                 logged, unlogged, restarts, gone>>
  /\ UNCHANGED <<mem, writeFailed, writeFails, enabled, reapplies, oldInflight, oldOutcome, flushOld>>

TranscriptWriteFails ==
  /\ Quiet
  /\ Flushing
  /\ writeFails < MaxWriteFails
  /\ writeFails' = writeFails + 1
  /\ flushMsg' = 0
  /\ cw' = [cw EXCEPT ![flushMsg] = "failed"]
  /\ writeFailed' = [writeFailed EXCEPT ![flushMsg] = TRUE]
  /\ LET settle == Cont(IF flushOld THEN "oldsettle" ELSE "settle", "none") IN
     \E settleFirst \in BOOLEAN :
       mq' = IF settleFirst THEN <<settle, Cont("turnfail", "none")>> ELSE <<Cont("turnfail", "none"), settle>>
  /\ IF flushOld
     THEN /\ oldOutcome' = "write-failed"
          /\ UNCHANGED outcome
     ELSE /\ outcome' = "write-failed"
          /\ UNCHANGED oldOutcome
  /\ UNCHANGED <<status, adapter, opening, perm, q, why, delivering, inflight,
                 sync, waiters, userCalls, userBusy, userRefused, started, permBy>>
  /\ UNCHANGED disk
  /\ UNCHANGED <<mem, enabled, reapplies, oldInflight, flushOld>>

TurnFailsOnWrite ==
  /\ Micro
  /\ Head(mq).w = "turnfail"
  /\ mq' = Tail(mq)
  /\ status' = Step(status, "fail")
  /\ q' = Refreshed("failed")
  /\ sync' = <<PumpOn("failed")>>
  /\ UNCHANGED <<adapter, opening, perm, why, delivering, inflight, outcome, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

PromptSent ==
  /\ Micro
  /\ Head(mq).w \in {"send", "oldsend"}
  /\ started' = Append(started, IF Head(mq).w = "send" THEN inflight ELSE oldInflight)
  /\ mq' = Append(Tail(mq), Cont(IF Head(mq).w = "send" THEN "settle" ELSE "oldsettle", "none"))
  /\ UNCHANGED <<status, adapter, opening, perm, q, why, delivering, inflight, outcome,
                 sync, waiters, userCalls, userBusy, userRefused, permBy, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

PumpSettles ==
  /\ Micro
  /\ Head(mq).w = "settle"
  /\ mq' = Tail(mq)
  /\ IF outcome \in {"ok", "already", "yield"}
     THEN /\ q' = IF outcome /= "yield" THEN [q EXCEPT ![inflight] = "delivered"] ELSE q
          /\ unlogged' = IF outcome /= "yield" THEN unlogged \cup {inflight} ELSE unlogged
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
                 userCalls, userBusy, userRefused, started, permBy, flushMsg,
                 logged, tx, restarts, gone>>
  /\ UNCHANGED process

OldPumpSettles ==
  /\ Micro
  /\ Head(mq).w = "oldsettle"
  /\ mq' = Tail(mq)
  /\ LET m == oldInflight IN
     IF oldOutcome = "yield" THEN UNCHANGED <<logged, why>>
     ELSE IF oldOutcome \in {"ok", "already"}
     THEN /\ logged' = [logged EXCEPT ![m] = FirstWins(m, "delivered")]
          /\ UNCHANGED why
     ELSE /\ logged' = [logged EXCEPT ![m] = FirstWins(m, "failed")]
          /\ why' = IF logged[m] = "sent" THEN [why EXCEPT ![m] = oldOutcome] ELSE why
  /\ oldInflight' = 0
  /\ oldOutcome' = "none"
  /\ UNCHANGED <<status, adapter, opening, perm, q, delivering, inflight, outcome, sync, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushMsg,
                 unlogged, tx, restarts, gone>>
  /\ UNCHANGED <<mem, cw, writeFailed, writeFails, enabled, reapplies, flushOld>>

LogWritten ==
  /\ Quiet
  /\ \E m \in unlogged :
       /\ logged' = [logged EXCEPT ![m] = FirstWins(m, q[m])]
       /\ unlogged' = unlogged \ {m}
       /\ IF outcome = "awaiting-log" /\ m = inflight
          THEN /\ delivering' = FALSE
               /\ inflight' = 0
               /\ outcome' = "none"
               /\ sync' = <<PumpOn(status)>>
          ELSE UNCHANGED <<delivering, inflight, outcome, sync>>
  /\ UNCHANGED <<status, adapter, opening, perm, q, why, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushMsg,
                 tx, restarts, gone>>
  /\ UNCHANGED process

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
                 userCalls, permBy, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

SendMessage ==
  /\ Quiet
  /\ enabled
  /\ ~gone
  /\ \E m \in Msgs :
       /\ q[m] = "unsent"
       /\ \A k \in Msgs : k < m => q[k] /= "unsent"
       /\ q' = [q EXCEPT ![m] = WaitingState(status)]
       /\ logged' = [logged EXCEPT ![m] = "sent"]
  /\ sync' = <<PumpOn(status)>>
  /\ UNCHANGED <<status, adapter, opening, perm, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushMsg,
                 unlogged, tx, restarts, gone>>
  /\ UNCHANGED process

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
                 userRefused, started, permBy, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

OpenAttaches ==
  /\ Quiet
  /\ opening
  /\ ~adapter
  /\ adapter' = TRUE
  /\ UNCHANGED <<status, opening, perm, q, why, delivering, inflight, outcome, sync, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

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
                 userCalls, userBusy, userRefused, started, permBy, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

OpenFails ==
  /\ Quiet
  /\ opening
  /\ opening' = FALSE
  /\ adapter' = FALSE
  /\ sync' = <<Release("agent")>>
  /\ UNCHANGED <<status, perm, q, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

AgentAsksPermission ==
  /\ Quiet
  /\ status = "running"
  /\ adapter
  /\ ~Flushing
  /\ perm' = TRUE
  /\ status' = Step(status, "permission-requested")
  /\ q' = Refreshed("needs_permission")
  /\ sync' = <<PumpOn("needs_permission")>>
  /\ UNCHANGED <<adapter, opening, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

UserAnswersPermission ==
  /\ Quiet
  /\ perm
  /\ perm' = FALSE
  /\ permBy' = permBy \cup {"user"}
  /\ status' = Step(status, "permission-answered")
  /\ q' = Refreshed("running")
  /\ sync' = <<PumpOn("running")>>
  /\ UNCHANGED <<adapter, opening, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

TurnEnds ==
  /\ Quiet
  /\ status = "running"
  /\ adapter
  /\ ~Flushing
  /\ status' = Step(status, "done")
  /\ q' = Refreshed("idle")
  /\ sync' = <<PumpOn("idle")>>
  /\ UNCHANGED <<adapter, opening, perm, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

TurnFails ==
  /\ Quiet
  /\ status \in {"running", "needs_permission"}
  /\ ~Flushing
  /\ status' = "failed"
  /\ q' = Refreshed("failed")
  /\ perm' = FALSE
  /\ IF perm
     THEN /\ permBy' = permBy \cup {"turn"}
          /\ sync' = <<PumpOn("running"), PumpOn("failed")>>
     ELSE /\ sync' = <<PumpOn("failed")>>
          /\ UNCHANGED permBy
  /\ UNCHANGED <<adapter, opening, why, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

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
                 userCalls, userBusy, userRefused, started, permBy, flushMsg>>
  /\ UNCHANGED disk
  /\ UNCHANGED process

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
  /\ flushMsg' = 0
  /\ mq' = <<>>
  /\ waiters' = <<>>
  /\ userBusy' = FALSE
  /\ mem' = tx
  /\ cw' = [m \in Msgs |-> IF tx[m] > 0 THEN "written" ELSE "none"]
  /\ enabled' = TRUE
  /\ oldInflight' = 0
  /\ oldOutcome' = "none"
  /\ flushOld' = FALSE
  /\ UNCHANGED <<userCalls, userRefused, started, permBy, logged, tx, writeFailed, writeFails, reapplies>>

Disable ==
  /\ Quiet
  /\ enabled
  /\ reapplies < MaxReapplies
  /\ enabled' = FALSE
  /\ reapplies' = reapplies + 1
  /\ logged' = [m \in Msgs |-> IF m \in unlogged THEN FirstWins(m, q[m]) ELSE logged[m]]
  /\ unlogged' = {}
  /\ LET stale == delivering /\ outcome /= "awaiting-log" IN
     /\ oldInflight' = IF stale THEN inflight ELSE 0
     /\ oldOutcome' = IF stale THEN outcome ELSE "none"
     /\ flushOld' = (stale /\ Flushing)
  /\ waiters' = [i \in 1..Len(waiters) |-> IF waiters[i] = "pump" THEN "oldpump" ELSE waiters[i]]
  /\ delivering' = FALSE
  /\ inflight' = 0
  /\ outcome' = "none"
  /\ UNCHANGED <<status, adapter, opening, perm, q, why, sync, mq,
                 userCalls, userBusy, userRefused, started, permBy, flushMsg,
                 tx, restarts, gone, mem, cw, writeFailed, writeFails>>

ReappliedState(m) ==
  CASE logged[m] \in {"none", "delivered", "failed"} -> IF logged[m] = "none" THEN "unsent" ELSE logged[m]
    [] gone -> "failed"
    [] cw[m] = "written" -> "delivered"
    [] OTHER -> WaitingState(status)

Enable ==
  /\ Quiet
  /\ ~enabled
  /\ enabled' = TRUE
  /\ LET settledNow == {m \in Msgs : logged[m] = "sent" /\ ReappliedState(m) \in {"delivered", "failed"}} IN
     /\ q' = [m \in Msgs |-> ReappliedState(m)]
     /\ why' = [m \in Msgs |-> IF m \in settledNow /\ gone THEN "receiver-gone" ELSE why[m]]
     /\ unlogged' = settledNow
  /\ sync' = <<PumpOn(status)>>
  /\ UNCHANGED <<status, adapter, opening, perm, delivering, inflight, outcome, mq, waiters,
                 userCalls, userBusy, userRefused, started, permBy, flushMsg,
                 logged, tx, restarts, gone, mem, cw, writeFailed, writeFails, reapplies,
                 oldInflight, oldOutcome, flushOld>>

Settled ==
  /\ Quiet
  /\ ~opening
  /\ ~userBusy
  /\ ~delivering
  /\ enabled
  /\ oldInflight = 0
  /\ ~Flushing
  /\ unlogged = {}
  /\ \A m \in Msgs : q[m] \in {"delivered", "failed"} \/ (gone /\ q[m] = "unsent")
  /\ UNCHANGED vars

Next ==
  \/ Pump \/ OpeningSettles
  \/ MessagePromptResumes \/ TranscriptFlushed \/ PromptSent \/ PumpSettles \/ LogWritten
  \/ OldPromptResumes \/ OldPumpSettles \/ TranscriptWriteFails \/ TurnFailsOnWrite
  \/ Disable \/ Enable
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
  /\ WF_vars(OldPromptResumes) /\ WF_vars(OldPumpSettles) /\ WF_vars(TurnFailsOnWrite) /\ WF_vars(Enable)

Spec == Init /\ [][Next]_vars /\ Fairness

ReceiverStaysOpen == ~opening

NeverDeliveredTwice ==
  \A m \in Msgs : Cardinality({i \in 1..Len(started) : started[i] = m}) <= 1

NeverDuplicated == \A m \in Msgs : tx[m] <= 1 /\ mem[m] <= 1

OldestFirst ==
  /\ \A m, k \in Msgs : k < m /\ q[m] = "delivered" => q[k] \in {"delivered", "failed"}
  /\ \A i, j \in 1..Len(started) :
       i < j /\ started[i] \in Msgs /\ started[j] \in Msgs => started[i] < started[j]

NeverLost ==
  \A m \in Msgs :
    /\ q[m] = "failed" => why[m] \in {"agent", "receiver-gone", "write-failed"}
    /\ why[m] = "receiver-gone" => gone
    /\ why[m] = "write-failed" => writeFailed[m]
    /\ q[m] = "delivered" => tx[m] = 1

Owned(m) == (delivering /\ inflight = m) \/ oldInflight = m

TranscriptAgreesWithQueue ==
  \A m \in Msgs :
    enabled /\ ~gone /\ mem[m] > 0 /\ ~Owned(m) =>
      \/ q[m] = "delivered"
      \/ q[m] = "failed" /\ writeFailed[m]
      \/ Waiting(m) /\ cw[m] = "pending"

HeldWhileWaitingOnUser ==
  \A m \in Msgs : Waiting(m) => (q[m] = "blocked" <=> status = "needs_permission")

MessageNeverAnswersPermission == permBy \subseteq {"user", "turn"}

UserPromptNeverPreempted == ~userRefused

EveryMessageSettles ==
  \A m \in Msgs : Waiting(m) ~> q[m] \in {"delivered", "failed"}

=============================================================================
