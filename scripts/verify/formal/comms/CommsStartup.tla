---------------------------- MODULE CommsStartup ----------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS R, Lanes, LaneSlots

Receivers == 1..R
Slots == 1..LaneSlots

VARIABLES todo, lane, rs, opener, msg, claimed

vars == <<todo, lane, rs, opener, msg, claimed>>

Deliverable(s) == s \in {"closed", "idle"}

Init ==
  /\ todo \in {f \in [1..R -> Receivers] : \A i, j \in 1..R : i /= j => f[i] /= f[j]}
  /\ lane = [i \in Slots |-> 0]
  /\ rs \in [Receivers -> {"closed", "running"}]
  /\ opener = [r \in Receivers |-> "none"]
  /\ msg = [r \in Receivers |-> "waiting"]
  /\ claimed = {}

StartsTurn(r) ==
  /\ rs' = [rs EXCEPT ![r] = "running"]
  /\ msg' = [msg EXCEPT ![r] = "delivered"]
  /\ claimed' = claimed \ {r}

LaneTakes(i) ==
  /\ i \in 1..Lanes
  /\ lane[i] = 0
  /\ todo /= <<>>
  /\ todo' = Tail(todo)
  /\ LET r == Head(todo) IN
     IF msg[r] = "waiting" /\ Deliverable(rs[r]) /\ r \notin claimed
     THEN IF rs[r] = "closed"
          THEN /\ rs' = [rs EXCEPT ![r] = "opening"]
               /\ opener' = [opener EXCEPT ![r] = "lane"]
               /\ claimed' = claimed \cup {r}
               /\ lane' = [lane EXCEPT ![i] = r]
               /\ UNCHANGED msg
          ELSE /\ StartsTurn(r)
               /\ UNCHANGED <<lane, opener>>
     ELSE UNCHANGED <<lane, rs, opener, msg, claimed>>

OpenDone(r) ==
  /\ rs[r] = "opening"
  /\ opener' = [opener EXCEPT ![r] = "none"]
  /\ IF r \in claimed
     THEN StartsTurn(r)
     ELSE /\ rs' = [rs EXCEPT ![r] = "idle"]
          /\ UNCHANGED <<msg, claimed>>
  /\ lane' = [i \in Slots |-> IF lane[i] = r THEN 0 ELSE lane[i]]
  /\ UNCHANGED todo

TurnEnds(r) ==
  /\ rs[r] = "running"
  /\ rs' = [rs EXCEPT ![r] = "idle"]
  /\ UNCHANGED <<todo, lane, opener, msg, claimed>>

StatusPump(r) ==
  /\ rs[r] = "idle"
  /\ msg[r] = "waiting"
  /\ r \notin claimed
  /\ StartsTurn(r)
  /\ UNCHANGED <<todo, lane, opener>>

Done ==
  /\ todo = <<>>
  /\ \A r \in Receivers : msg[r] = "delivered" /\ rs[r] = "idle"
  /\ UNCHANGED vars

Next ==
  \/ \E i \in Slots : LaneTakes(i)
  \/ \E r \in Receivers : OpenDone(r) \/ TurnEnds(r) \/ StatusPump(r)
  \/ Done

Fairness ==
  /\ \A i \in Slots : WF_vars(LaneTakes(i))
  /\ \A r \in Receivers : WF_vars(OpenDone(r)) /\ WF_vars(TurnEnds(r)) /\ WF_vars(StatusPump(r))

Spec == Init /\ [][Next]_vars /\ Fairness

AtMostLanesOpening == Cardinality({r \in Receivers : opener[r] = "lane"}) <= Lanes

LaneHoldsOnlyAnOpening == \A i \in Slots : lane[i] /= 0 => rs[lane[i]] = "opening"

EveryReceiverGetsItsMessage == <>(\A r \in Receivers : msg[r] = "delivered")

=============================================================================
