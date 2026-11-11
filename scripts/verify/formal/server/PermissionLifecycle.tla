------------------------- MODULE PermissionLifecycle -------------------------
(***************************************************************************)
(* One Mishu session's turns and permission requests against one ACP      *)
(* agent, with both directions of the stdio pipe as FIFO queues.          *)
(*                                                                         *)
(* Code map, plugins/acp-runtime/src/sessions.ts unless named:            *)
(*   Prompt       SessionService.prompt (after #ensureLive)               *)
(*   DeliverPerm  #onPermission                                           *)
(*   Answer       answerPermission                                        *)
(*   Cancel       cancel (the part before its await)                      *)
(*   DeliverDone  #finishTurn                                             *)
(*   DeliverGone  #adapterLost, then #failTurn after Adapter.exitedSoon   *)
(*   status       status.ts LIVE_TRANSITIONS                              *)
(* Agent* actions are what ACP lets an agent do.                          *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxReqs, MaxPrompts, AgentMayAbandon

VARIABLES
    status,     \* Live.status
    pending,    \* Live.pending keys
    log,        \* permission.request / permission.resolved transcript events
    toClient,   \* agent -> Mishu: permission requests, the prompt result, EOF
    toAgent,    \* Mishu -> agent: session/prompt, permission answers, session/cancel
    agentTurn,  \* "none" | "running" | "cancelling"
    waiting,    \* requests the agent still awaits an answer to
    alive,      \* the agent process is up
    turns,      \* session/prompt requests Mishu has sent and not seen end
    prompts,    \* ghost: prompts so far
    nextReq,    \* ghost: the next request id
    stopped     \* ghost: the user pressed stop in this turn

vars == <<status, pending, log, toClient, toAgent, agentTurn, waiting, alive, turns, prompts, nextReq, stopped>>

Reqs == 1..MaxReqs
Busy == {"running", "needs-permission"}
Msg(k, r) == [k |-> k, r |-> r]

RECURSIVE Ascending(_)
Ascending(S) == IF S = {} THEN <<>>
                ELSE LET m == CHOOSE x \in S : \A y \in S : x <= y
                     IN <<m>> \o Ascending(S \ {m})

Resolved(S) == [i \in 1..Cardinality(S) |-> Msg("resolved", Ascending(S)[i])]
Answers(S) == [i \in 1..Cardinality(S) |-> Msg("answer", Ascending(S)[i])]

\* #resolvePermission for every request in S, in one synchronous loop.
ResolveAll(S) ==
    /\ pending' = pending \ S
    /\ log' = log \o Resolved(S)

AfterResolve(S) ==
    IF pending \ S = {} /\ status = "needs-permission" THEN "running" ELSE status

Init ==
    /\ status = "idle"
    /\ pending = {}
    /\ log = <<>>
    /\ toClient = <<>>
    /\ toAgent = <<>>
    /\ agentTurn = "none"
    /\ waiting = {}
    /\ alive = TRUE
    /\ turns = 0
    /\ prompts = 0
    /\ nextReq = 1
    /\ stopped = FALSE

\* nextStatus throws for prompt unless the session is idle or failed.
Prompt ==
    /\ prompts < MaxPrompts
    /\ status \in {"idle", "failed"}
    /\ alive
    /\ status' = "running"
    /\ turns' = turns + 1
    /\ toAgent' = Append(toAgent, Msg("prompt", 0))
    /\ prompts' = prompts + 1
    /\ stopped' = FALSE
    /\ UNCHANGED <<pending, log, toClient, agentTurn, waiting, alive, nextReq>>

AgentAsks ==
    /\ alive
    /\ agentTurn = "running"
    /\ nextReq <= MaxReqs
    /\ toClient' = Append(toClient, Msg("perm", nextReq))
    /\ waiting' = waiting \union {nextReq}
    /\ nextReq' = nextReq + 1
    /\ UNCHANGED <<status, pending, log, toAgent, agentTurn, alive, turns, prompts, stopped>>

DeliverPerm ==
    /\ toClient # <<>>
    /\ Head(toClient).k = "perm"
    /\ LET r == Head(toClient).r
       IN IF status \in Busy
          THEN /\ pending' = pending \union {r}
               /\ log' = Append(log, Msg("request", r))
               /\ status' = "needs-permission"
               /\ UNCHANGED toAgent
          ELSE /\ toAgent' = Append(toAgent, Msg("answer", r))
               /\ UNCHANGED <<pending, log, status>>
    /\ toClient' = Tail(toClient)
    /\ UNCHANGED <<agentTurn, waiting, alive, turns, prompts, nextReq, stopped>>

Answer ==
    /\ \E r \in pending :
        /\ ResolveAll({r})
        /\ toAgent' = toAgent \o Answers({r})
        /\ status' = AfterResolve({r})
    /\ UNCHANGED <<toClient, agentTurn, waiting, alive, turns, prompts, nextReq, stopped>>

\* One stop per turn keeps the pipe finite; a second stop is a new Cancel
\* from a state the first one already reached.
Cancel ==
    /\ status \in Busy
    /\ ~stopped
    /\ ResolveAll(pending)
    /\ toAgent' = toAgent \o Answers(pending) \o <<Msg("cancel", 0)>>
    /\ status' = AfterResolve(pending)
    /\ stopped' = TRUE
    /\ UNCHANGED <<toClient, agentTurn, waiting, alive, turns, prompts, nextReq>>

AgentReads ==
    /\ alive
    /\ toAgent # <<>>
    /\ LET m == Head(toAgent)
       IN /\ waiting' = IF m.k = "answer" THEN waiting \ {m.r} ELSE waiting
          /\ agentTurn' = CASE m.k = "prompt" -> "running"
                             [] m.k = "cancel" /\ agentTurn = "running" -> "cancelling"
                             [] OTHER -> agentTurn
    /\ toAgent' = Tail(toAgent)
    /\ UNCHANGED <<status, pending, log, toClient, alive, turns, prompts, nextReq, stopped>>

\* The agent answers session/prompt. It waits for its open permission
\* requests first, unless AgentMayAbandon lets it drop them once cancelled.
AgentEnds ==
    /\ alive
    /\ agentTurn # "none"
    /\ \/ waiting = {}
       \/ AgentMayAbandon /\ agentTurn = "cancelling"
    /\ toClient' = Append(toClient, Msg("done", 0))
    /\ agentTurn' = "none"
    /\ waiting' = {}
    /\ UNCHANGED <<status, pending, log, toAgent, alive, turns, prompts, nextReq, stopped>>

DeliverDone ==
    /\ toClient # <<>>
    /\ Head(toClient).k = "done"
    /\ status' = IF status \in Busy THEN "idle" ELSE status
    /\ toClient' = Tail(toClient)
    /\ turns' = turns - 1
    /\ UNCHANGED <<pending, log, toAgent, agentTurn, waiting, alive, prompts, nextReq, stopped>>

AgentDies ==
    /\ alive
    /\ alive' = FALSE
    /\ toClient' = Append(toClient, Msg("gone", 0))
    /\ agentTurn' = "none"
    /\ waiting' = {}
    /\ UNCHANGED <<status, pending, log, toAgent, turns, prompts, nextReq, stopped>>

DeliverGone ==
    /\ toClient # <<>>
    /\ Head(toClient).k = "gone"
    /\ IF status \in Busy /\ turns > 0
       THEN /\ ResolveAll(pending)
            /\ toAgent' = toAgent \o Answers(pending)
            /\ status' = "failed"
       ELSE /\ status' = IF status = "idle" THEN "closed" ELSE status
            /\ UNCHANGED <<pending, log, toAgent>>
    /\ toClient' = Tail(toClient)
    /\ turns' = 0
    /\ UNCHANGED <<agentTurn, waiting, alive, prompts, nextReq, stopped>>

Next ==
    \/ Prompt \/ AgentAsks \/ DeliverPerm \/ Answer \/ Cancel \/ AgentReads
    \/ AgentEnds \/ DeliverDone \/ AgentDies \/ DeliverGone

\* No fairness on what the user does (Prompt, Answer, Cancel) or on the
\* agent asking or dying: stop must work without the user answering.
Fairness ==
    /\ WF_vars(DeliverPerm) /\ WF_vars(AgentReads) /\ WF_vars(AgentEnds)
    /\ WF_vars(DeliverDone) /\ WF_vars(DeliverGone)

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------

TypeOK ==
    /\ status \in {"closed", "idle", "running", "needs-permission", "failed"}
    /\ pending \subseteq Reqs
    /\ waiting \subseteq Reqs
    /\ agentTurn \in {"none", "running", "cancelling"}

\* Each permission request gets at most one permission.resolved.
AnsweredAtMostOnce ==
    \A r \in Reqs : Cardinality({i \in 1..Len(log) : log[i] = Msg("resolved", r)}) <= 1

\* At most one session/prompt runs on the agent at a time.
OnePromptAtATime == turns <= 1

\* needs-permission exactly while a request waits for the user.
StatusShowsPending == status \in Busy => (status = "needs-permission" <=> pending # {})

\* When the turn is over, no request is left open in the transcript.
NoneLeftPending == status \notin Busy => pending = {}

\* After stop, the turn ends without the user answering anything.
StopEndsTurn == [](stopped => <>(status \notin Busy))

=============================================================================
