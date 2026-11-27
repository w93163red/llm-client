------------------------- MODULE PermissionLifecycle -------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxReqs, MaxPrompts, MaxUpdates, AgentMayAbandon

VARIABLES
    status,
    pending,
    log,
    agentToMishu,
    mishuToAgent,
    agentTurn,
    agentAwaitedAnswers,
    alive,
    promptsInFlight,
    promptsSent,
    nextRequestId,
    updatesSent,
    promptWaiting,
    stoppedThisTurn,
    queued,
    queuePaused

vars == <<status, pending, log, agentToMishu, mishuToAgent, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, promptWaiting, stoppedThisTurn, queued, queuePaused>>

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
    /\ updatesSent = 0
    /\ promptWaiting = FALSE
    /\ stoppedThisTurn = FALSE
    /\ queued = 0
    /\ queuePaused = FALSE

PromptCall ==
    /\ promptsSent < MaxPrompts
    /\ (queued = 0 \/ queuePaused)
    /\ ~promptWaiting
    /\ ~stoppedThisTurn
    /\ status \in {"idle", "failed", "closed"}
    /\ alive
    /\ status' = IF status = "closed" THEN "idle" ELSE status
    /\ promptWaiting' = TRUE
    /\ UNCHANGED <<pending, log, agentToMishu, mishuToAgent, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, stoppedThisTurn, queued, queuePaused>>

PromptStart ==
    /\ promptWaiting
    /\ status \in {"idle", "failed"}
    /\ ~stoppedThisTurn
    /\ alive
    /\ status' = "running"
    /\ promptsInFlight' = promptsInFlight + 1
    /\ mishuToAgent' = Append(mishuToAgent, Msg("prompt", 0))
    /\ log' = Append(log, Msg("opened", 0))
    /\ promptsSent' = promptsSent + 1
    /\ promptWaiting' = FALSE
    /\ UNCHANGED <<pending, agentToMishu, agentTurn, agentAwaitedAnswers, alive, nextRequestId, updatesSent, stoppedThisTurn, queued, queuePaused>>

SubmitQueued ==
    /\ promptsSent + queued < MaxPrompts
    /\ \/ status \in Busy
       \/ promptWaiting
       \/ (queued > 0 /\ ~queuePaused)
    /\ queued' = queued + 1
    /\ UNCHANGED <<status, pending, log, agentToMishu, mishuToAgent, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, promptWaiting, stoppedThisTurn, queuePaused>>

QueuedStart ==
    /\ queued > 0
    /\ ~promptWaiting
    /\ status \in {"closed", "idle", "failed"}
    /\ ~stoppedThisTurn
    /\ alive
    /\ ~queuePaused
    /\ status' = "running"
    /\ promptsInFlight' = promptsInFlight + 1
    /\ mishuToAgent' = Append(mishuToAgent, Msg("prompt", 0))
    /\ log' = Append(log, Msg("opened", 0))
    /\ promptsSent' = promptsSent + 1
    /\ queued' = queued - 1
    /\ UNCHANGED <<pending, agentToMishu, agentTurn, agentAwaitedAnswers, alive, nextRequestId, updatesSent, promptWaiting, stoppedThisTurn, queuePaused>>

ResumeQueue ==
    /\ queuePaused
    /\ queuePaused' = FALSE
    /\ UNCHANGED <<status, pending, log, agentToMishu, mishuToAgent, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, promptWaiting, stoppedThisTurn, queued>>

PromptRefused ==
    /\ promptWaiting
    /\ status = "closed"
    /\ ~stoppedThisTurn
    /\ alive
    /\ promptWaiting' = FALSE
    /\ UNCHANGED <<status, pending, log, agentToMishu, mishuToAgent, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, stoppedThisTurn, queued, queuePaused>>

AgentAsks ==
    /\ alive
    /\ agentTurn \in {"running", "cancelling"}
    /\ nextRequestId <= MaxReqs
    /\ agentToMishu' = Append(agentToMishu, Msg("perm", nextRequestId))
    /\ agentAwaitedAnswers' = agentAwaitedAnswers \union {nextRequestId}
    /\ nextRequestId' = nextRequestId + 1
    /\ UNCHANGED <<status, pending, log, mishuToAgent, agentTurn, alive, promptsInFlight, promptsSent, updatesSent, promptWaiting, stoppedThisTurn, queued, queuePaused>>

AgentStreams ==
    /\ alive
    /\ agentTurn \in {"running", "cancelling"}
    /\ updatesSent < MaxUpdates
    /\ agentToMishu' = Append(agentToMishu, Msg("update", 0))
    /\ updatesSent' = updatesSent + 1
    /\ UNCHANGED <<status, pending, log, mishuToAgent, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, promptWaiting, stoppedThisTurn, queued, queuePaused>>

DeliverUpdate ==
    /\ agentToMishu # <<>>
    /\ Head(agentToMishu).k = "update"
    /\ log' = IF stoppedThisTurn THEN log ELSE Append(log, Msg("output", 0))
    /\ agentToMishu' = Tail(agentToMishu)
    /\ UNCHANGED <<status, pending, mishuToAgent, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, promptWaiting, stoppedThisTurn, queued, queuePaused>>

DeliverPerm ==
    /\ agentToMishu # <<>>
    /\ Head(agentToMishu).k = "perm"
    /\ LET r == Head(agentToMishu).r
       IN IF status \in Busy /\ ~stoppedThisTurn
          THEN /\ pending' = pending \union {r}
               /\ log' = Append(log, Msg("request", r))
               /\ status' = "needs-permission"
               /\ UNCHANGED mishuToAgent
          ELSE /\ mishuToAgent' = Append(mishuToAgent, Msg("answer", r))
               /\ UNCHANGED <<pending, log, status, queuePaused>>
    /\ agentToMishu' = Tail(agentToMishu)
    /\ UNCHANGED <<agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, promptWaiting, stoppedThisTurn, queued, queuePaused>>

Answer ==
    /\ \E r \in pending :
        /\ ResolveAll({r})
        /\ mishuToAgent' = mishuToAgent \o Answers({r})
        /\ status' = AfterResolve({r})
    /\ UNCHANGED <<agentToMishu, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, promptWaiting, stoppedThisTurn, queued, queuePaused>>

Cancel ==
    /\ status \in Busy
    /\ ~stoppedThisTurn
    /\ promptsInFlight > 0
    /\ pending' = {}
    /\ log' = log \o Resolved(pending) \o <<Msg("closedStopped", 0)>>
    /\ mishuToAgent' = mishuToAgent \o Answers(pending) \o <<Msg("cancel", 0)>>
    /\ status' = "idle"
    /\ stoppedThisTurn' = TRUE
    /\ queuePaused' = (queued > 0)
    /\ UNCHANGED <<agentToMishu, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, promptWaiting, queued>>

AgentReads ==
    /\ alive
    /\ mishuToAgent # <<>>
    /\ LET m == Head(mishuToAgent)
       IN /\ agentAwaitedAnswers' = IF m.k = "answer" THEN agentAwaitedAnswers \ {m.r} ELSE agentAwaitedAnswers
          /\ agentTurn' = CASE m.k = "prompt" -> "running"
                             [] m.k = "cancel" /\ agentTurn = "running" -> "cancelling"
                             [] OTHER -> agentTurn
    /\ mishuToAgent' = Tail(mishuToAgent)
    /\ UNCHANGED <<status, pending, log, agentToMishu, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, promptWaiting, stoppedThisTurn, queued, queuePaused>>

AgentEnds ==
    /\ alive
    /\ agentTurn # "none"
    /\ \/ agentAwaitedAnswers = {}
       \/ AgentMayAbandon /\ agentTurn = "cancelling"
    /\ agentToMishu' = Append(agentToMishu, Msg("done", 0))
    /\ agentTurn' = "none"
    /\ agentAwaitedAnswers' = {}
    /\ UNCHANGED <<status, pending, log, mishuToAgent, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, promptWaiting, stoppedThisTurn, queued, queuePaused>>

DeliverDone ==
    /\ agentToMishu # <<>>
    /\ Head(agentToMishu).k = "done"
    /\ IF stoppedThisTurn
       THEN /\ status' \in IF status = "idle" THEN {"idle", "closed"} ELSE {status}
            /\ UNCHANGED <<pending, log, mishuToAgent, queuePaused>>
       ELSE IF status \in Busy
            THEN /\ ResolveAll(pending)
                 /\ mishuToAgent' = mishuToAgent \o Answers(pending)
                 /\ status' = "idle"
            ELSE UNCHANGED <<pending, log, mishuToAgent, status, queuePaused>>
    /\ agentToMishu' = Tail(agentToMishu)
    /\ promptsInFlight' = promptsInFlight - 1
    /\ stoppedThisTurn' = FALSE
    /\ UNCHANGED <<agentTurn, agentAwaitedAnswers, alive, promptsSent, nextRequestId, updatesSent, promptWaiting, queued, queuePaused>>

AgentDies ==
    /\ alive
    /\ alive' = FALSE
    /\ agentToMishu' = Append(agentToMishu, Msg("gone", 0))
    /\ agentTurn' = "none"
    /\ agentAwaitedAnswers' = {}
    /\ UNCHANGED <<status, pending, log, mishuToAgent, promptsInFlight, promptsSent, nextRequestId, updatesSent, promptWaiting, stoppedThisTurn, queued, queuePaused>>

DeliverGone ==
    /\ agentToMishu # <<>>
    /\ Head(agentToMishu).k = "gone"
    /\ IF status \in Busy /\ promptsInFlight > 0
       THEN /\ ResolveAll(pending)
            /\ mishuToAgent' = mishuToAgent \o Answers(pending)
            /\ status' = "failed"
       ELSE /\ status' = IF status = "idle" THEN "closed" ELSE status
            /\ UNCHANGED <<pending, log, mishuToAgent, queuePaused>>
    /\ agentToMishu' = Tail(agentToMishu)
    /\ promptsInFlight' = 0
    /\ stoppedThisTurn' = FALSE
    /\ UNCHANGED <<agentTurn, agentAwaitedAnswers, alive, promptsSent, nextRequestId, updatesSent, promptWaiting, queued, queuePaused>>

Next ==
    \/ PromptCall \/ PromptStart \/ SubmitQueued \/ QueuedStart \/ ResumeQueue \/ PromptRefused \/ AgentAsks \/ AgentStreams \/ DeliverUpdate \/ DeliverPerm \/ Answer \/ Cancel
    \/ AgentReads \/ AgentEnds \/ DeliverDone \/ AgentDies \/ DeliverGone

Fairness ==
    /\ WF_vars(DeliverPerm) /\ WF_vars(DeliverUpdate) /\ WF_vars(AgentReads) /\ WF_vars(AgentEnds)
    /\ WF_vars(DeliverDone) /\ WF_vars(DeliverGone) /\ WF_vars(QueuedStart)

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------

TypeOK ==
    /\ status \in {"closed", "idle", "running", "needs-permission", "failed"}
    /\ pending \subseteq Reqs
    /\ agentAwaitedAnswers \subseteq Reqs
    /\ agentTurn \in {"none", "running", "cancelling"}
    /\ updatesSent \in 0..MaxUpdates
    /\ promptWaiting \in BOOLEAN
    /\ stoppedThisTurn \in BOOLEAN
    /\ queued \in 0..MaxPrompts
    /\ queuePaused \in BOOLEAN

AnsweredAtMostOnce ==
    \A r \in Reqs : Cardinality({i \in 1..Len(log) : log[i] = Msg("resolved", r)}) <= 1

OnePromptAtATime == promptsInFlight <= 1

StatusShowsPending == status \in Busy => (status = "needs-permission" <=> pending # {})

NoneLeftPending == status \notin Busy => pending = {}

StopEndsTurn == [](stoppedThisTurn => <>(status \notin Busy))

StoppedIsIdleAtOnce ==
    [][(~stoppedThisTurn /\ stoppedThisTurn') => (status' = "idle" /\ log'[Len(log')].k = "closedStopped")]_vars

NextPromptStarts ==
    [][(promptWaiting /\ ~promptWaiting') => status' = "running"]_vars

QueueKeptThroughStop ==
    [][(~stoppedThisTurn /\ stoppedThisTurn') => queued' = queued]_vars

QueuedStartIsAPrompt ==
    [][queued' < queued => (status' = "running" /\ promptsInFlight' = promptsInFlight + 1)]_vars

NoJumpingTheQueue ==
    [][(~promptWaiting /\ promptWaiting') => (queued = 0 \/ queuePaused)]_vars

QueuePausedByStop ==
    [][(~stoppedThisTurn /\ stoppedThisTurn' /\ queued > 0) => queuePaused']_vars

QueuedStartNeedsTheUser ==
    [][queued' < queued => ~queuePaused]_vars

QueuedStartWhenEnabled ==
    [](queued > 0 /\ ~queuePaused /\ status \in {"idle", "failed", "closed"} /\ ~stoppedThisTurn /\ ~promptWaiting /\ alive => <>(status = "running" \/ ~alive \/ queuePaused))

NoOutputAfterStop ==
    \A i \in 1..Len(log) :
        log[i].k = "closedStopped" =>
            \A j \in (i + 1)..Len(log) :
                log[j].k \in {"output", "request"} => \E m \in (i + 1)..(j - 1) : log[m].k = "opened"

=============================================================================
