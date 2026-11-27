--------------------------- MODULE CommsUserQueue ---------------------------
EXTENDS Naturals

CONSTANTS MaxUser, MaxComms, MaxStops

VARIABLES status, stopping, held, uq, paused, cq, sentUser, sentComms, stops

vars == <<status, stopping, held, uq, paused, cq, sentUser, sentComms, stops>>

Idle == status = "idle" /\ ~stopping

Init ==
  /\ status = "idle"
  /\ stopping = FALSE
  /\ held = FALSE
  /\ uq = 0
  /\ paused = FALSE
  /\ cq = 0
  /\ sentUser = 0
  /\ sentComms = 0
  /\ stops = 0

UserSubmit ==
  /\ sentUser + uq < MaxUser
  /\ \/ status = "running"
     \/ (uq > 0 /\ ~paused)
  /\ uq' = uq + 1
  /\ UNCHANGED <<status, stopping, held, paused, cq, sentUser, sentComms, stops>>

UserDirect ==
  /\ sentUser + uq < MaxUser
  /\ Idle
  /\ (uq = 0 \/ paused)
  /\ status' = "running"
  /\ held' = FALSE
  /\ sentUser' = sentUser + 1
  /\ UNCHANGED <<stopping, uq, paused, cq, sentComms, stops>>

CommsSend ==
  /\ sentComms + cq < MaxComms
  /\ cq' = cq + 1
  /\ UNCHANGED <<status, stopping, held, uq, paused, sentUser, sentComms, stops>>

UserDrain ==
  /\ uq > 0
  /\ ~paused
  /\ Idle
  /\ status' = "running"
  /\ held' = FALSE
  /\ uq' = uq - 1
  /\ sentUser' = sentUser + 1
  /\ UNCHANGED <<stopping, paused, cq, sentComms, stops>>

CommsDeliver ==
  /\ cq > 0
  /\ uq = 0
  /\ Idle
  /\ ~held
  /\ status' = "running"
  /\ cq' = cq - 1
  /\ sentComms' = sentComms + 1
  /\ UNCHANGED <<stopping, held, uq, paused, sentUser, stops>>

TurnEnds ==
  /\ status = "running"
  /\ status' = "idle"
  /\ UNCHANGED <<stopping, held, uq, paused, cq, sentUser, sentComms, stops>>

UserStop ==
  /\ status = "running"
  /\ stops < MaxStops
  /\ status' = "idle"
  /\ stopping' = TRUE
  /\ held' = TRUE
  /\ stops' = stops + 1
  /\ paused' = (uq > 0)
  /\ UNCHANGED <<uq, cq, sentUser, sentComms>>

AgentAnswersStop ==
  /\ stopping
  /\ stopping' = FALSE
  /\ UNCHANGED <<status, held, uq, paused, cq, sentUser, sentComms, stops>>

UserResume ==
  /\ paused
  /\ paused' = FALSE
  /\ UNCHANGED <<status, stopping, held, uq, cq, sentUser, sentComms, stops>>

Next == UserSubmit \/ UserDirect \/ CommsSend \/ UserDrain \/ CommsDeliver \/ TurnEnds \/ UserStop \/ AgentAnswersStop \/ UserResume

Fairness ==
  /\ WF_vars(UserDrain) /\ WF_vars(CommsDeliver) /\ WF_vars(TurnEnds) /\ WF_vars(AgentAnswersStop)

Spec == Init /\ [][Next]_vars /\ Fairness

TypeOK ==
  /\ status \in {"idle", "running"}
  /\ stopping \in BOOLEAN
  /\ held \in BOOLEAN
  /\ uq \in 0..MaxUser
  /\ paused \in BOOLEAN
  /\ cq \in 0..MaxComms

OneTurnAtATime == [][(status = "running" /\ status' = "running") => (sentUser' = sentUser /\ sentComms' = sentComms)]_vars

UserQueueFirst == [][cq' < cq => uq = 0]_vars

HoldHolds == [][cq' < cq => ~held]_vars

StopKeepsTheQueue == [][(status = "running" /\ status' = "idle" /\ stopping') => uq' = uq]_vars

QueuePausedByStop == [][(status = "running" /\ status' = "idle" /\ stopping' /\ uq > 0) => paused']_vars

NoStartFromAPausedQueue == [][uq' < uq => ~paused]_vars

OnlyTheUserResumes == [][(paused /\ ~paused') => (status' = status /\ uq' = uq /\ sentUser' = sentUser /\ sentComms' = sentComms)]_vars

QueuedTurnLiftsTheHold == [][uq' < uq => ~held']_vars

NoStartWhileStopping == [][(sentUser' > sentUser \/ sentComms' > sentComms) => ~stopping]_vars

UserQueueDrains == [](uq > 0 /\ ~paused => <>(uq = 0 \/ paused))

AgentMessageFollowsTheQueue == [](cq > 0 /\ ~held /\ ~paused => <>(cq = 0 \/ held \/ paused))

=============================================================================
