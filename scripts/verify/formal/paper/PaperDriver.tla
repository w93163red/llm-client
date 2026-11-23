---------------------------- MODULE PaperDriver ----------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxSess, MaxRetry, MaxRestarts, MaxToggles, MaxUser, HoldUntilReady, Pre, Edges

Critic == <<"r1", "r2">>
Refine == <<"e1", "e2">>
EdgeIds == 1..Edges
Passes == 0..Edges
PreSteps == IF Pre THEN {<<"a", 0>>, <<"b", 0>>, <<"c", 0>>} ELSE {}
Steps == PreSteps \cup {<<Critic[j], p>> : j \in EdgeIds, p \in Passes} \cup {<<Refine[j], p>> : j \in EdgeIds, p \in Passes}
AllKeys == {<<s[1], s[2], t>> : s \in Steps, t \in 0..1}
Key(s, t) == <<s[1], s[2], t>>
StepOf(k) == <<k[1], k[2]>>
DriverIds == 1..(1 + MaxRestarts + MaxToggles)
NoPlan == [step |-> "none", work |-> <<>>]

VARIABLES artifacts, sessions, retries, drivers, cur, enabled, restarts, toggles, users, redundant

vars == <<artifacts, sessions, retries, drivers, cur, enabled, restarts, toggles, users, redundant>>

Idle == [live |-> FALSE, disposed |-> FALSE, prev |-> 0, starting |-> "none", pc |-> "idle", again |-> FALSE,
         plan |-> NoPlan, idx |-> 0, askPhase |-> "none", askSess |-> 0, tg |-> {}, gates |-> {}, last |-> "none",
         watched |-> {}, snap |-> {}]

SessionIds == 1..Len(sessions)
Children(k) == {s \in SessionIds : sessions[s].key = k}
Working(k) == {s \in Children(k) : sessions[s].phase # "ended"}
Min(S) == CHOOSE s \in S : \A t \in S : s <= t
EndedBeforeNext == {s \in SessionIds : sessions[s].phase = "ended"}
EndedSince(x, k) == \E s \in SessionIds : StepOf(sessions[s].key) = StepOf(k) /\ sessions[s].phase = "ended" /\ s \notin x.snap

Attempts(k) == Cardinality(Children(k))
StalledBound(k) == 2 + retries[k]
RerunAttempt == 1

Accepted(s) == artifacts[s] \notin {"none", "bad1"}

Group(steps) ==
  LET bad == SelectSeq(steps, LAMBDA s : artifacts[s] = "bad1")
      missing == SelectSeq(steps, LAMBDA s : ~Accepted(s))
  IN IF bad # <<>>
     THEN [step |-> "invalid", work |-> <<Key(Head(bad), RerunAttempt)>>]
     ELSE [step |-> "run", work |-> [n \in DOMAIN missing |-> Key(missing[n], 0)]]

Used(j, p) == \E q \in 0..(p - 1) : Accepted(<<Refine[j], q>>)

RECURSIVE Walk(_, _)
Walk(p, j) ==
  IF j > Edges THEN [step |-> "done", work |-> <<>>]
  ELSE LET r == <<Critic[j], p>>
           e == <<Refine[j], p>>
       IN IF ~Accepted(r) THEN Group(<<r>>)
          ELSE IF artifacts[r] = "refine" /\ ~Used(j, p)
          THEN IF ~Accepted(e) THEN Group(<<e>>)
               ELSE IF artifacts[e] = "wins" THEN Walk(p + 1, 1)
               ELSE Walk(p, j + 1)
          ELSE Walk(p, j + 1)

Plan ==
  IF Pre /\ ~Accepted(<<"a", 0>>) THEN Group(<<<<"a", 0>>>>)
  ELSE IF Pre /\ (~Accepted(<<"b", 0>>) \/ ~Accepted(<<"c", 0>>)) THEN Group(<<<<"b", 0>>, <<"c", 0>>>>)
  ELSE Walk(0, 1)

Outcomes(b) ==
  IF b \in {"r1", "r2"} THEN {"skip", "valid", "refine", "bad1"}
  ELSE IF b \in {"e1", "e2"} THEN {"skip", "wins", "loses", "bad1"}
  ELSE {"skip", "valid", "bad1"}

WorkKeys(p) == {p.work[n] : n \in DOMAIN p.work}

RECURSIVE Scan(_, _, _, _, _)
Scan(x, n, w, g, a) ==
  IF x.disposed \/ n > Len(x.plan.work)
  THEN [stop |-> 0, w |-> w, g |-> g, a |-> a]
  ELSE LET k == x.plan.work[n] IN
       IF Working(k) # {}
       THEN Scan(x, n + 1, w \cup {Min(Working(k))}, g, a)
       ELSE IF EndedSince(x, k)
       THEN Scan(x, n + 1, w, g, TRUE)
       ELSE IF Attempts(k) >= StalledBound(k)
            THEN Scan(x, n + 1, w, g \cup {<<"stalled", k, Attempts(k)>>}, a)
            ELSE [stop |-> n, w |-> w, g |-> g, a |-> a]

Resume(x, n, w, g) ==
  LET r == Scan(x, n, w, g, FALSE) IN
  IF r.stop > 0
  THEN [x EXCEPT !.pc = "ask", !.idx = r.stop, !.askPhase = "create", !.askSess = 0, !.tg = r.g, !.watched = r.w,
                 !.again = x.again \/ r.a]
  ELSE LET done == [x EXCEPT !.watched = r.w, !.gates = r.g, !.last = x.plan.step, !.tg = {}, !.idx = 0,
                             !.askPhase = "none", !.askSess = 0, !.again = x.again \/ r.a]
       IN IF done.again /\ ~done.disposed
          THEN [done EXCEPT !.again = FALSE, !.pc = "next", !.snap = EndedBeforeNext]
          ELSE [done EXCEPT !.pc = "idle"]

KickRec(x) ==
  IF x.disposed THEN x
  ELSE IF x.pc = "idle"
       THEN IF HoldUntilReady THEN [x EXCEPT !.pc = "ready", !.again = TRUE]
            ELSE [x EXCEPT !.pc = "next", !.again = FALSE, !.snap = EndedBeforeNext]
  ELSE [x EXCEPT !.again = TRUE]

PreviousSettled(p) == IF p = 0 THEN TRUE ELSE ~drivers[p].live \/ (drivers[p].pc = "idle" /\ drivers[p].starting # "wait")

Init ==
  /\ artifacts = [s \in Steps |-> "none"]
  /\ sessions = <<>>
  /\ retries = [k \in AllKeys |-> 0]
  /\ cur = 1
  /\ drivers = [i \in DriverIds |-> IF i = 1 THEN [Idle EXCEPT !.live = TRUE, !.starting = "describe"] ELSE Idle]
  /\ enabled = TRUE
  /\ restarts = 0
  /\ toggles = 0
  /\ users = 0
  /\ redundant = FALSE

StartDescribed(i) ==
  /\ drivers[i].live /\ drivers[i].starting = "describe"
  /\ drivers' = [drivers EXCEPT ![i].starting = "wait"]
  /\ UNCHANGED <<artifacts, sessions, retries, cur, enabled, restarts, toggles, users, redundant>>

StartRuns(i) ==
  /\ drivers[i].live /\ drivers[i].starting = "wait" /\ PreviousSettled(drivers[i].prev)
  /\ drivers' = [drivers EXCEPT ![i] = KickRec([drivers[i] EXCEPT !.starting = "none"])]
  /\ UNCHANGED <<artifacts, sessions, retries, cur, enabled, restarts, toggles, users, redundant>>

UserCan == enabled /\ users < MaxUser

UserKicks ==
  /\ UserCan
  /\ users' = users + 1
  /\ drivers' = [drivers EXCEPT ![cur] = KickRec(@)]
  /\ UNCHANGED <<artifacts, sessions, retries, cur, enabled, restarts, toggles, redundant>>

AnswerStalled ==
  /\ UserCan
  /\ \E g \in drivers[cur].gates :
       /\ g[1] = "stalled" /\ retries[g[2]] < MaxRetry
       /\ retries' = [retries EXCEPT ![g[2]] = @ + 1]
  /\ users' = users + 1
  /\ drivers' = [drivers EXCEPT ![cur] = KickRec(@)]
  /\ UNCHANGED <<artifacts, sessions, cur, enabled, restarts, toggles, redundant>>

DrainReady(i) ==
  LET x == drivers[i]
  IN /\ x.live /\ x.pc = "ready" /\ PreviousSettled(x.prev)
     /\ drivers' = [drivers EXCEPT ![i] = IF x.again /\ ~x.disposed THEN [x EXCEPT !.pc = "next", !.again = FALSE, !.snap = EndedBeforeNext]
                                    ELSE [x EXCEPT !.pc = "idle", !.again = FALSE]]
     /\ UNCHANGED <<artifacts, sessions, retries, cur, enabled, restarts, toggles, users, redundant>>

NextReads(i) ==
  /\ drivers[i].live /\ drivers[i].pc = "next"
  /\ drivers' = [drivers EXCEPT ![i].pc = "have", ![i].plan = Plan]
  /\ UNCHANGED <<artifacts, sessions, retries, cur, enabled, restarts, toggles, users, redundant>>

NextReturns(i) ==
  LET x == drivers[i]
  IN /\ x.live /\ x.pc = "have"
     /\ drivers' = [drivers EXCEPT ![i] = Resume(x, 1, x.watched, {})]
     /\ UNCHANGED <<artifacts, sessions, retries, cur, enabled, restarts, toggles, users, redundant>>

AskCreates(i) ==
  LET x == drivers[i]
      k == x.plan.work[x.idx]
  IN /\ x.live /\ x.pc = "ask" /\ x.askPhase = "create" /\ Len(sessions) < MaxSess
     /\ sessions' = Append(sessions, [key |-> k, phase |-> "created", wrote |-> FALSE, cut |-> FALSE])
     /\ redundant' = (redundant \/ Accepted(StepOf(k)))
     /\ drivers' = [drivers EXCEPT ![i].askPhase = "prompt", ![i].askSess = Len(sessions) + 1]
     /\ UNCHANGED <<artifacts, retries, cur, enabled, restarts, toggles, users>>

AskPrompts(i) ==
  LET x == drivers[i]
      s == x.askSess
  IN /\ x.live /\ x.pc = "ask" /\ x.askPhase = "prompt"
     /\ sessions' = [sessions EXCEPT ![s].phase = "running"]
     /\ drivers' = [drivers EXCEPT ![i] = Resume([x EXCEPT !.askPhase = "none"], x.idx + 1,
                                           IF x.disposed THEN x.watched ELSE x.watched \cup {s}, x.tg)]
     /\ UNCHANGED <<artifacts, retries, cur, enabled, restarts, toggles, users, redundant>>

AskFails(i) ==
  LET x == drivers[i]
      k == x.plan.work[x.idx]
      s == x.askSess
  IN /\ x.live /\ x.pc = "ask" /\ x.askPhase = "prompt"
     /\ sessions' = [sessions EXCEPT ![s].phase = "ended"]
     /\ drivers' = [drivers EXCEPT ![i] = Resume([x EXCEPT !.askPhase = "none"], x.idx + 1, x.watched, x.tg \cup {<<"problem", k, 0>>})]
     /\ UNCHANGED <<artifacts, retries, cur, enabled, restarts, toggles, users, redundant>>

SessionWrites(s) ==
  /\ s \in SessionIds /\ sessions[s].phase = "running" /\ ~sessions[s].wrote /\ ~sessions[s].cut
  /\ \E o \in Outcomes(sessions[s].key[1]) :
       artifacts' = IF o = "skip" THEN artifacts ELSE [artifacts EXCEPT ![StepOf(sessions[s].key)] = o]
  /\ sessions' = [sessions EXCEPT ![s].wrote = TRUE]
  /\ UNCHANGED <<retries, drivers, cur, enabled, restarts, toggles, users, redundant>>

SessionEnds(s) ==
  /\ s \in SessionIds /\ sessions[s].phase = "running" /\ sessions[s].wrote /\ ~sessions[s].cut
  /\ sessions' = [sessions EXCEPT ![s].phase = "ended"]
  /\ drivers' = [i \in DriverIds |->
       IF drivers[i].live /\ ~drivers[i].disposed /\ s \in drivers[i].watched
       THEN KickRec([drivers[i] EXCEPT !.watched = @ \ {s}])
       ELSE drivers[i]]
  /\ UNCHANGED <<artifacts, retries, cur, enabled, restarts, toggles, users, redundant>>

ServerRestarts ==
  /\ restarts < MaxRestarts
  /\ LET j == cur + 1 IN
     drivers' = [i \in DriverIds |-> IF i = j THEN [Idle EXCEPT !.live = TRUE, !.starting = "describe"] ELSE Idle]
  /\ cur' = cur + 1
  /\ enabled' = TRUE
  /\ restarts' = restarts + 1
  /\ sessions' = [n \in 1..Len(sessions) |-> [sessions[n] EXCEPT !.phase = "ended", !.cut = (sessions[n].phase # "ended")]]
  /\ UNCHANGED <<artifacts, retries, toggles, users, redundant>>

Disable ==
  /\ enabled /\ toggles < MaxToggles
  /\ enabled' = FALSE
  /\ toggles' = toggles + 1
  /\ drivers' = [drivers EXCEPT ![cur] = [@ EXCEPT !.disposed = TRUE, !.watched = {}]]
  /\ UNCHANGED <<artifacts, sessions, retries, cur, restarts, users, redundant>>

Enable ==
  /\ ~enabled /\ cur < Len(drivers)
  /\ drivers' = [drivers EXCEPT ![cur + 1] = [Idle EXCEPT !.live = TRUE, !.prev = cur, !.starting = "describe"]]
  /\ cur' = cur + 1
  /\ enabled' = TRUE
  /\ UNCHANGED <<artifacts, sessions, retries, restarts, toggles, users, redundant>>

Next ==
  \/ \E i \in DriverIds : StartDescribed(i) \/ StartRuns(i) \/ DrainReady(i) \/ NextReads(i) \/ NextReturns(i)
                     \/ AskCreates(i) \/ AskPrompts(i) \/ AskFails(i)
  \/ \E s \in SessionIds : SessionWrites(s) \/ SessionEnds(s)
  \/ UserKicks \/ AnswerStalled
  \/ ServerRestarts \/ Disable \/ Enable

Fairness ==
  /\ \A i \in DriverIds : WF_vars(StartDescribed(i)) /\ WF_vars(StartRuns(i)) /\ WF_vars(DrainReady(i)) /\ WF_vars(NextReads(i)) /\ WF_vars(NextReturns(i))
                     /\ WF_vars(AskCreates(i)) /\ WF_vars(AskPrompts(i))
  /\ \A s \in 1..MaxSess : WF_vars(SessionWrites(s)) /\ WF_vars(SessionEnds(s))
  /\ WF_vars(Enable)

Spec == Init /\ [][Next]_vars /\ Fairness

OneWorkingPerKey == \A k \in AllKeys : Cardinality(Working(k)) <= 1

AttemptsBounded == \A k \in AllKeys : Cardinality(Children(k)) <= 2 + retries[k]

GateAtSecondAttempt == \A i \in DriverIds : \A g \in drivers[i].gates : g[1] = "stalled" => g[3] >= 2

NoSessionForADoneStep == ~redundant

EdgeOnce == \A j \in EdgeIds : Cardinality({sessions[s].key[2] : s \in {n \in SessionIds : sessions[n].key[1] = Refine[j]}}) <= 1

PassAfterWin == \A s \in SessionIds : sessions[s].key[2] > 0 => \E j \in EdgeIds : artifacts[<<Refine[j], sessions[s].key[2] - 1>>] = "wins"

NothingStranded ==
  \A i \in DriverIds :
    LET x == drivers[i] IN
    (x.live /\ ~x.disposed /\ x.pc = "idle" /\ ~x.again /\ x.starting = "none" /\ x.last \in {"run", "invalid"})
      => \A k \in WorkKeys(x.plan) :
           \/ Working(k) # {}
           \/ \E g \in x.gates : g[2] = k /\ g[1] \in {"stalled", "problem"}

Settled ==
  LET x == drivers[cur] IN
  /\ enabled /\ x.pc = "idle" /\ ~x.again /\ x.starting = "none"
  /\ (x.last = "done" \/ x.gates # {})

RunSettles == <>[](Settled \/ Len(sessions) >= MaxSess)

=============================================================================
