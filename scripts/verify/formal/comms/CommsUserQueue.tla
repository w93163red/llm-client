--------------------------- MODULE CommsUserQueue ---------------------------
EXTENDS Naturals

CONSTANTS MaxUser, MaxComms, MaxStops

VARIABLES status, stopping, held, uq, cq, sentUser, sentComms, stops

vars == <<status, stopping, held, uq, cq, sentUser, sentComms, stops>>

Idle == status = "idle" /\ ~stopping

Init ==
  /\ status = "idle"
  /\ stopping = FALSE
  /\ held = FALSE
  /\ uq = 0
  /\ cq = 0
  /\ sentUser = 0
  /\ sentComms = 0
  /\ stops = 0

UserSubmit ==
  /\ sentUser + uq < MaxUser
  /\ \/ status = "running"
     \/ stopping
     \/ uq > 0
  /\ uq' = uq + 1
  /\ UNCHANGED <<status, stopping, held, cq, sentUser, sentComms, stops>>

UserDirect ==
  /\ sentUser + uq < MaxUser
  /\ Idle
  /\ uq = 0
  /\ status' = "running"
  /\ held' = FALSE
  /\ sentUser' = sentUser + 1
  /\ UNCHANGED <<stopping, uq, cq, sentComms, stops>>

CommsSend ==
  /\ sentComms + cq < MaxComms
  /\ cq' = cq + 1
  /\ UNCHANGED <<status, stopping, held, uq, sentUser, sentComms, stops>>

UserDrain ==
  /\ uq > 0
  /\ Idle
  /\ status' = "running"
  /\ held' = FALSE
  /\ uq' = uq - 1
  /\ sentUser' = sentUser + 1
  /\ UNCHANGED <<stopping, cq, sentComms, stops>>

CommsDeliver ==
  /\ cq > 0
  /\ uq = 0
  /\ Idle
  /\ ~held
  /\ status' = "running"
  /\ cq' = cq - 1
  /\ sentComms' = sentComms + 1
  /\ UNCHANGED <<stopping, held, uq, sentUser, stops>>

TurnEnds ==
  /\ status = "running"
  /\ status' = "idle"
  /\ UNCHANGED <<stopping, held, uq, cq, sentUser, sentComms, stops>>

UserStop ==
  /\ status = "running"
  /\ stops < MaxStops
  /\ status' = "idle"
  /\ stopping' = TRUE
  /\ held' = TRUE
  /\ stops' = stops + 1
  /\ UNCHANGED <<uq, cq, sentUser, sentComms>>

AgentAnswersStop ==
  /\ stopping
  /\ stopping' = FALSE
  /\ UNCHANGED <<status, held, uq, cq, sentUser, sentComms, stops>>

Next == UserSubmit \/ UserDirect \/ CommsSend \/ UserDrain \/ CommsDeliver \/ TurnEnds \/ UserStop \/ AgentAnswersStop

Fairness ==
  /\ WF_vars(UserDrain) /\ WF_vars(CommsDeliver) /\ WF_vars(TurnEnds) /\ WF_vars(AgentAnswersStop)

Spec == Init /\ [][Next]_vars /\ Fairness

TypeOK ==
  /\ status \in {"idle", "running"}
  /\ stopping \in BOOLEAN
  /\ held \in BOOLEAN
  /\ uq \in 0..MaxUser
  /\ cq \in 0..MaxComms

OneTurnAtATime == [][(status = "running" /\ status' = "running") => (sentUser' = sentUser /\ sentComms' = sentComms)]_vars

UserQueueFirst == [][cq' < cq => uq = 0]_vars

HoldHolds == [][cq' < cq => ~held]_vars

StopKeepsTheQueue == [][(status = "running" /\ status' = "idle" /\ stopping') => uq' = uq]_vars

QueuedTurnLiftsTheHold == [][uq' < uq => ~held']_vars

NoStartWhileStopping == [][(sentUser' > sentUser \/ sentComms' > sentComms) => ~stopping]_vars

UserQueueDrains == [](uq > 0 => <>(uq = 0))

AgentMessageFollowsTheQueue == [](cq > 0 /\ ~held => <>(cq = 0 \/ held))

=============================================================================
