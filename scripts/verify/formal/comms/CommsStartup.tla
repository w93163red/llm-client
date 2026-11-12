---------------------------- MODULE CommsStartup ----------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS R, StartupLanes, MaxLaneSlots

Receivers == 1..R
Slots == 1..MaxLaneSlots

VARIABLES pumpOrder, laneReceiver, receiverState, openedBy, messageState, claimed

vars == <<pumpOrder, laneReceiver, receiverState, openedBy, messageState, claimed>>

Deliverable(s) == s \in {"closed", "idle"}

Init ==
  /\ pumpOrder \in {f \in [1..R -> Receivers] : \A i, j \in 1..R : i /= j => f[i] /= f[j]}
  /\ laneReceiver = [i \in Slots |-> 0]
  /\ receiverState \in [Receivers -> {"closed", "running"}]
  /\ openedBy = [r \in Receivers |-> "none"]
  /\ messageState = [r \in Receivers |-> "waiting"]
  /\ claimed = {}

StartsTurn(r) ==
  /\ receiverState' = [receiverState EXCEPT ![r] = "running"]
  /\ messageState' = [messageState EXCEPT ![r] = "delivered"]
  /\ claimed' = claimed \ {r}

LaneTakes(i) ==
  /\ i \in 1..StartupLanes
  /\ laneReceiver[i] = 0
  /\ pumpOrder /= <<>>
  /\ pumpOrder' = Tail(pumpOrder)
  /\ LET r == Head(pumpOrder) IN
     IF messageState[r] = "waiting" /\ Deliverable(receiverState[r]) /\ r \notin claimed
     THEN IF receiverState[r] = "closed"
          THEN /\ receiverState' = [receiverState EXCEPT ![r] = "opening"]
               /\ openedBy' = [openedBy EXCEPT ![r] = "lane"]
               /\ claimed' = claimed \cup {r}
               /\ laneReceiver' = [laneReceiver EXCEPT ![i] = r]
               /\ UNCHANGED messageState
          ELSE /\ StartsTurn(r)
               /\ UNCHANGED <<laneReceiver, openedBy>>
     ELSE UNCHANGED <<laneReceiver, receiverState, openedBy, messageState, claimed>>

OpenDone(r) ==
  /\ receiverState[r] = "opening"
  /\ openedBy' = [openedBy EXCEPT ![r] = "none"]
  /\ IF r \in claimed
     THEN StartsTurn(r)
     ELSE /\ receiverState' = [receiverState EXCEPT ![r] = "idle"]
          /\ UNCHANGED <<messageState, claimed>>
  /\ laneReceiver' = [i \in Slots |-> IF laneReceiver[i] = r THEN 0 ELSE laneReceiver[i]]
  /\ UNCHANGED pumpOrder

TurnEnds(r) ==
  /\ receiverState[r] = "running"
  /\ receiverState' = [receiverState EXCEPT ![r] = "idle"]
  /\ UNCHANGED <<pumpOrder, laneReceiver, openedBy, messageState, claimed>>

StatusPump(r) ==
  /\ receiverState[r] = "idle"
  /\ messageState[r] = "waiting"
  /\ r \notin claimed
  /\ StartsTurn(r)
  /\ UNCHANGED <<pumpOrder, laneReceiver, openedBy>>

AllDelivered ==
  /\ pumpOrder = <<>>
  /\ \A r \in Receivers : messageState[r] = "delivered" /\ receiverState[r] = "idle"
  /\ UNCHANGED vars

Next ==
  \/ \E i \in Slots : LaneTakes(i)
  \/ \E r \in Receivers : OpenDone(r) \/ TurnEnds(r) \/ StatusPump(r)
  \/ AllDelivered

Fairness ==
  /\ \A i \in Slots : WF_vars(LaneTakes(i))
  /\ \A r \in Receivers : WF_vars(OpenDone(r)) /\ WF_vars(TurnEnds(r)) /\ WF_vars(StatusPump(r))

Spec == Init /\ [][Next]_vars /\ Fairness

AtMostLanesOpening == Cardinality({r \in Receivers : openedBy[r] = "lane"}) <= StartupLanes

LaneHoldsOnlyAnOpening == \A i \in Slots : laneReceiver[i] /= 0 => receiverState[laneReceiver[i]] = "opening"

EveryReceiverGetsItsMessage == <>(\A r \in Receivers : messageState[r] = "delivered")

=============================================================================
