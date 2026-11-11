------------------------- MODULE PermissionLifecycle -------------------------
(***************************************************************************)
(* Code map, plugins/acp-runtime/src/sessions.ts unless named:            *)
(*   Prompt       SessionService.prompt (after #ensureLive)               *)
(*   DeliverPerm  #onPermission                                           *)
(*   Answer       answerPermission                                        *)
(*   Cancel       cancel (the part before its await)                      *)
(*   DeliverDone  #finishTurn                                             *)
(*   DeliverGone  #adapterLost, then #failTurn after Adapter.exitedSoon   *)
(*   ResolveAll   #resolvePermission                                      *)
(*   status       status.ts LIVE_TRANSITIONS                              *)
(* Agent* actions are what ACP lets an agent do.                          *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxReqs, MaxPrompts, AgentMayAbandon

VARIABLES
    status,     \* Live.status
    pending,    \* Live.pending keys
    log,        \* permission.request / permission.resolved transcript events
    agentToMishu,
    mishuToAgent,
    agentTurn,
    agentAwaitedAnswers,
    alive,
    promptsInFlight,
    promptsSent,
    nextRequestId,
    stoppedThisTurn

vars == <<status, pending, log, agentToMishu, mishuToAgent, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, stoppedThisTurn>>

Reqs == 1..MaxReqs
Busy == {"running", "needs-permission"}
Msg(k, r) == [k |-> k, r |-> r]

RECURSIVE Ascending(_)
Ascending(S) == IF S = {} THEN <<>>
                ELSE LET m == CHOOSE x \in S : \A y \in S : x <= y
                     IN <<m>> \o Ascending(S \ {m})

Resolved(S) == [i \in 1..Cardinality(S) |-> Msg("resolved", Ascending(S)[i])]
Answers(S) == [i \in 1..Cardinality(S) |-> Msg("answer", Ascending(S)[i])]

ResolveAll(S) ==
    /\ pending' = pending \ S
    /\ log' = log \o Resolved(S)

AfterResolve(S) ==
    IF pending \ S = {} /\ status = "needs-permission" THEN "running" ELSE status

Init ==
    /\ status = "idle"
    /\ pending = {}
    /\ log = <<>>
    /\ agentToMishu = <<>>
    /\ mishuToAgent = <<>>
    /\ agentTurn = "none"
    /\ agentAwaitedAnswers = {}
    /\ alive = TRUE
    /\ promptsInFlight = 0
    /\ promptsSent = 0
    /\ nextRequestId = 1
    /\ stoppedThisTurn = FALSE

Prompt ==
    /\ promptsSent < MaxPrompts
    /\ status \in {"idle", "failed"}
    /\ alive
    /\ status' = "running"
    /\ promptsInFlight' = promptsInFlight + 1
    /\ mishuToAgent' = Append(mishuToAgent, Msg("prompt", 0))
    /\ promptsSent' = promptsSent + 1
    /\ stoppedThisTurn' = FALSE
    /\ UNCHANGED <<pending, log, agentToMishu, agentTurn, agentAwaitedAnswers, alive, nextRequestId>>

AgentAsks ==
    /\ alive
    /\ agentTurn = "running"
    /\ nextRequestId <= MaxReqs
    /\ agentToMishu' = Append(agentToMishu, Msg("perm", nextRequestId))
    /\ agentAwaitedAnswers' = agentAwaitedAnswers \union {nextRequestId}
    /\ nextRequestId' = nextRequestId + 1
    /\ UNCHANGED <<status, pending, log, mishuToAgent, agentTurn, alive, promptsInFlight, promptsSent, stoppedThisTurn>>

DeliverPerm ==
    /\ agentToMishu # <<>>
    /\ Head(agentToMishu).k = "perm"
    /\ LET r == Head(agentToMishu).r
       IN IF status \in Busy
          THEN /\ pending' = pending \union {r}
               /\ log' = Append(log, Msg("request", r))
               /\ status' = "needs-permission"
               /\ UNCHANGED mishuToAgent
          ELSE /\ mishuToAgent' = Append(mishuToAgent, Msg("answer", r))
               /\ UNCHANGED <<pending, log, status>>
    /\ agentToMishu' = Tail(agentToMishu)
    /\ UNCHANGED <<agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, stoppedThisTurn>>

Answer ==
    /\ \E r \in pending :
        /\ ResolveAll({r})
        /\ mishuToAgent' = mishuToAgent \o Answers({r})
        /\ status' = AfterResolve({r})
    /\ UNCHANGED <<agentToMishu, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, stoppedThisTurn>>

Cancel ==
    /\ status \in Busy
    /\ ~stoppedThisTurn
    /\ ResolveAll(pending)
    /\ mishuToAgent' = mishuToAgent \o Answers(pending) \o <<Msg("cancel", 0)>>
    /\ status' = AfterResolve(pending)
    /\ stoppedThisTurn' = TRUE
    /\ UNCHANGED <<agentToMishu, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId>>

AgentReads ==
    /\ alive
    /\ mishuToAgent # <<>>
    /\ LET m == Head(mishuToAgent)
       IN /\ agentAwaitedAnswers' = IF m.k = "answer" THEN agentAwaitedAnswers \ {m.r} ELSE agentAwaitedAnswers
          /\ agentTurn' = CASE m.k = "prompt" -> "running"
                             [] m.k = "cancel" /\ agentTurn = "running" -> "cancelling"
                             [] OTHER -> agentTurn
    /\ mishuToAgent' = Tail(mishuToAgent)
    /\ UNCHANGED <<status, pending, log, agentToMishu, alive, promptsInFlight, promptsSent, nextRequestId, stoppedThisTurn>>

AgentEnds ==
    /\ alive
    /\ agentTurn # "none"
    /\ \/ agentAwaitedAnswers = {}
       \/ AgentMayAbandon /\ agentTurn = "cancelling"
    /\ agentToMishu' = Append(agentToMishu, Msg("done", 0))
    /\ agentTurn' = "none"
    /\ agentAwaitedAnswers' = {}
    /\ UNCHANGED <<status, pending, log, mishuToAgent, alive, promptsInFlight, promptsSent, nextRequestId, stoppedThisTurn>>

DeliverDone ==
    /\ agentToMishu # <<>>
    /\ Head(agentToMishu).k = "done"
    /\ status' = IF status \in Busy THEN "idle" ELSE status
    /\ agentToMishu' = Tail(agentToMishu)
    /\ promptsInFlight' = promptsInFlight - 1
    /\ UNCHANGED <<pending, log, mishuToAgent, agentTurn, agentAwaitedAnswers, alive, promptsSent, nextRequestId, stoppedThisTurn>>

AgentDies ==
    /\ alive
    /\ alive' = FALSE
    /\ agentToMishu' = Append(agentToMishu, Msg("gone", 0))
    /\ agentTurn' = "none"
    /\ agentAwaitedAnswers' = {}
    /\ UNCHANGED <<status, pending, log, mishuToAgent, promptsInFlight, promptsSent, nextRequestId, stoppedThisTurn>>

DeliverGone ==
    /\ agentToMishu # <<>>
    /\ Head(agentToMishu).k = "gone"
    /\ IF status \in Busy /\ promptsInFlight > 0
       THEN /\ ResolveAll(pending)
            /\ mishuToAgent' = mishuToAgent \o Answers(pending)
            /\ status' = "failed"
       ELSE /\ status' = IF status = "idle" THEN "closed" ELSE status
            /\ UNCHANGED <<pending, log, mishuToAgent>>
    /\ agentToMishu' = Tail(agentToMishu)
    /\ promptsInFlight' = 0
    /\ UNCHANGED <<agentTurn, agentAwaitedAnswers, alive, promptsSent, nextRequestId, stoppedThisTurn>>

Next ==
    \/ Prompt \/ AgentAsks \/ DeliverPerm \/ Answer \/ Cancel \/ AgentReads
    \/ AgentEnds \/ DeliverDone \/ AgentDies \/ DeliverGone

Fairness ==
    /\ WF_vars(DeliverPerm) /\ WF_vars(AgentReads) /\ WF_vars(AgentEnds)
    /\ WF_vars(DeliverDone) /\ WF_vars(DeliverGone)

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------

TypeOK ==
    /\ status \in {"closed", "idle", "running", "needs-permission", "failed"}
    /\ pending \subseteq Reqs
    /\ agentAwaitedAnswers \subseteq Reqs
    /\ agentTurn \in {"none", "running", "cancelling"}

AnsweredAtMostOnce ==
    \A r \in Reqs : Cardinality({i \in 1..Len(log) : log[i] = Msg("resolved", r)}) <= 1

OnePromptAtATime == promptsInFlight <= 1

StatusShowsPending == status \in Busy => (status = "needs-permission" <=> pending # {})

NoneLeftPending == status \notin Busy => pending = {}

StopEndsTurn == [](stoppedThisTurn => <>(status \notin Busy))

=============================================================================
