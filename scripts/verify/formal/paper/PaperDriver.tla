---------------------------- MODULE PaperDriver ----------------------------
EXTENDS Naturals, Sequences, FiniteSets

\* One paper run driven by plugins/paper-pipeline/src/driver.ts. The server may be killed between any two steps,
\* and the plugin may be disabled and enabled again inside one server.
CONSTANTS MaxSess, MaxRetry, MaxRestarts, MaxToggles, MaxUser, HoldUntilReady, Back

Bases == {"a", "b", "c", "d"}
AllKeys == Bases \X (0..1)
Inst == 1..(1 + MaxRestarts + MaxToggles)
NoPlan == [step |-> "none", work |-> <<>>]

\* disk: what survives a kill
\*   art      the artifact each base key's session wrote, as `next` reads it
\*   ss       the run session's keyed children, oldest first: key, phase, wrote, cut
\*   retries  RunRecord.retries, per step key
\* memory: one record per Driver instance (inst), the enabled one (cur), and the user's budget
VARIABLES art, ss, retries, inst, cur, enabled, restarts, toggles, users, redundant

vars == <<art, ss, retries, inst, cur, enabled, restarts, toggles, users, redundant>>

Idle == [live |-> FALSE, disposed |-> FALSE, prev |-> 0, starting |-> "none", pc |-> "idle", again |-> FALSE,
         plan |-> NoPlan, idx |-> 0, askPhase |-> "none", askSess |-> 0, tg |-> {}, gates |-> {}, last |-> "none",
         watched |-> {}, snap |-> {}]

Sess == 1..Len(ss)
Children(k) == {s \in Sess : ss[s].key = k}
Working(k) == {s \in Children(k) : ss[s].phase # "ended"}
Min(S) == CHOOSE s \in S : \A t \in S : s <= t
\* #tick's endedBefore: the sessions that had ended when the tick called `next`.
Ended == {s \in Sess : ss[s].phase = "ended"}
\* A session of the same step, or of its rerun, that ended after the tick's `next` read the files.
EndedSince(x, k) == \E s \in Sess : ss[s].key[1] = k[1] /\ ss[s].phase = "ended" /\ s \notin x.snap

\* driver.ts #ensure: the count of sessions that decides the stalled gate, and the number it is compared with.
Attempts(k) == Cardinality(Children(k))
Bound(k) == 2 + retries[k]

\* FakeUpstream-like `next` over the files: a, then b and c together, then the back edge d (a second pass).
\* A broken artifact names one error, so its rerun key is <<base, 1>>.

Group(keys) ==
  LET bad == SelectSeq(keys, LAMBDA k : art[k] = "bad1")
      missing == SelectSeq(keys, LAMBDA k : art[k] # "valid")
  IN IF bad # <<>>
     THEN [step |-> "invalid", work |-> <<<<Head(bad), 1>>>>]
     ELSE [step |-> "run", work |-> [n \in DOMAIN missing |-> <<missing[n], 0>>]]

Plan ==
  IF art["a"] # "valid" THEN Group(<<"a">>)
  ELSE IF art["b"] # "valid" \/ art["c"] # "valid" THEN Group(<<"b", "c">>)
  ELSE IF Back /\ art["d"] # "valid" THEN Group(<<"d">>)
  ELSE [step |-> "done", work |-> <<>>]

WorkKeys(p) == {p.work[n] : n \in DOMAIN p.work}

\* The `for (const item of work)` loop of #tick up to the next `await`: an item whose step has a working session is
\* watched, one whose step ended a session after `next` read the files kicks again, one at its attempt bound opens the
\* stalled gate, and the first other one stops the loop at its askAgent.
RECURSIVE Scan(_, _, _, _, _)
Scan(x, n, w, g, a) ==
  IF x.disposed \/ n > Len(x.plan.work)
  THEN [stop |-> 0, w |-> w, g |-> g, a |-> a]
  ELSE LET k == x.plan.work[n] IN
       IF Working(k) # {}
       THEN Scan(x, n + 1, w \cup {Min(Working(k))}, g, a)
       ELSE IF EndedSince(x, k)
       THEN Scan(x, n + 1, w, g, TRUE)
       ELSE IF Attempts(k) >= Bound(k)
            THEN Scan(x, n + 1, w, g \cup {<<"stalled", k, Attempts(k)>>}, a)
            ELSE [stop |-> n, w |-> w, g |-> g, a |-> a]

\* The rest of a tick after item n - 1: stop at the next askAgent, or commit the state and let #drain take another tick.
Resume(x, n, w, g) ==
  LET r == Scan(x, n, w, g, FALSE) IN
  IF r.stop > 0
  THEN [x EXCEPT !.pc = "ask", !.idx = r.stop, !.askPhase = "create", !.askSess = 0, !.tg = r.g, !.watched = r.w,
                 !.again = x.again \/ r.a]
  ELSE LET done == [x EXCEPT !.watched = r.w, !.gates = r.g, !.last = x.plan.step, !.tg = {}, !.idx = 0,
                             !.askPhase = "none", !.askSess = 0, !.again = x.again \/ r.a]
       IN IF done.again /\ ~done.disposed
          THEN [done EXCEPT !.again = FALSE, !.pc = "next", !.snap = Ended]
          ELSE [done EXCEPT !.pc = "idle"]

\* Driver.kick: a disposed driver ignores it; an idle one starts #drain, which awaits #ready (the previous driver settled)
\* before it takes the flag and ticks; a busy one only leaves the flag for the loop in #drain.
KickRec(x) ==
  IF x.disposed THEN x
  ELSE IF x.pc = "idle"
       THEN IF HoldUntilReady THEN [x EXCEPT !.pc = "ready", !.again = TRUE]
            ELSE [x EXCEPT !.pc = "next", !.again = FALSE, !.snap = Ended]
  ELSE [x EXCEPT !.again = TRUE]

\* Driver.settled(): the in-flight set holds a tick and the start() that waits on its predecessor, not the describe await before start().
PreviousSettled(p) == IF p = 0 THEN TRUE ELSE ~inst[p].live \/ (inst[p].pc = "idle" /\ inst[p].starting # "wait")

Init ==
  /\ art = [b \in Bases |-> "none"]
  /\ ss = <<>>
  /\ retries = [k \in AllKeys |-> 0]
  /\ cur = 1
  /\ inst = [i \in Inst |-> IF i = 1 THEN [Idle EXCEPT !.live = TRUE, !.starting = "describe"] ELSE Idle]
  /\ enabled = TRUE
  /\ restarts = 0
  /\ toggles = 0
  /\ users = 0
  /\ redundant = FALSE

\* PaperRuns.start: describe, then Driver.start.
StartDescribed(i) ==
  /\ inst[i].live /\ inst[i].starting = "describe"
  /\ inst' = [inst EXCEPT ![i].starting = "wait"]
  /\ UNCHANGED <<art, ss, retries, cur, enabled, restarts, toggles, users, redundant>>

\* Driver.start after `await this.#previous?.settled()`: kick every run.
StartRuns(i) ==
  /\ inst[i].live /\ inst[i].starting = "wait" /\ PreviousSettled(inst[i].prev)
  /\ inst' = [inst EXCEPT ![i] = KickRec([inst[i] EXCEPT !.starting = "none"])]
  /\ UNCHANGED <<art, ss, retries, cur, enabled, restarts, toggles, users, redundant>>

UserCan == enabled /\ users < MaxUser

\* Any caller of Driver.kick on the enabled plugin's driver (PaperRuns.create, answer, stop). The driver is provided before start() finishes.
UserKicks ==
  /\ UserCan
  /\ users' = users + 1
  /\ inst' = [inst EXCEPT ![cur] = KickRec(@)]
  /\ UNCHANGED <<art, ss, retries, cur, enabled, restarts, toggles, redundant>>

AnswerStalled ==
  /\ UserCan
  /\ \E g \in inst[cur].gates :
       /\ g[1] = "stalled" /\ retries[g[2]] < MaxRetry
       /\ retries' = [retries EXCEPT ![g[2]] = @ + 1]
  /\ users' = users + 1
  /\ inst' = [inst EXCEPT ![cur] = KickRec(@)]
  /\ UNCHANGED <<art, ss, cur, enabled, restarts, toggles, redundant>>

\* #drain after `await this.#ready`: take the flag and start a tick, or stop.
DrainReady(i) ==
  LET x == inst[i]
  IN /\ x.live /\ x.pc = "ready" /\ PreviousSettled(x.prev)
     /\ inst' = [inst EXCEPT ![i] = IF x.again /\ ~x.disposed THEN [x EXCEPT !.pc = "next", !.again = FALSE, !.snap = Ended]
                                    ELSE [x EXCEPT !.pc = "idle", !.again = FALSE]]
     /\ UNCHANGED <<art, ss, retries, cur, enabled, restarts, toggles, users, redundant>>

\* #tick's `await this.#deps.upstream.next(...)`: the python process reads
\* the files at some point between the call and the answer.
NextReads(i) ==
  /\ inst[i].live /\ inst[i].pc = "next"
  /\ inst' = [inst EXCEPT ![i].pc = "have", ![i].plan = Plan]
  /\ UNCHANGED <<art, ss, retries, cur, enabled, restarts, toggles, users, redundant>>

NextReturns(i) ==
  LET x == inst[i]
  IN /\ x.live /\ x.pc = "have"
     /\ inst' = [inst EXCEPT ![i] = Resume(x, 1, x.watched, {})]
     /\ UNCHANGED <<art, ss, retries, cur, enabled, restarts, toggles, users, redundant>>

\* #ensure's `await comms.askAgent(...)`: #spawn awaits sessions.create, then sessions.prompt. The child carries its
\* delegation prompt, so keyOf finds it, from the moment create returns.
AskCreates(i) ==
  LET x == inst[i]
      k == x.plan.work[x.idx]
  IN /\ x.live /\ x.pc = "ask" /\ x.askPhase = "create" /\ Len(ss) < MaxSess
     /\ ss' = Append(ss, [key |-> k, phase |-> "created", wrote |-> FALSE, cut |-> FALSE])
     /\ redundant' = (redundant \/ art[k[1]] = "valid")
     /\ inst' = [inst EXCEPT ![i].askPhase = "prompt", ![i].askSess = Len(ss) + 1]
     /\ UNCHANGED <<art, retries, cur, enabled, restarts, toggles, users>>

\* askAgent returns ok: #ensure renames the session and #watch subscribes to it, unless the driver was disposed meanwhile.
AskPrompts(i) ==
  LET x == inst[i]
      s == x.askSess
  IN /\ x.live /\ x.pc = "ask" /\ x.askPhase = "prompt"
     /\ ss' = [ss EXCEPT ![s].phase = "running"]
     /\ inst' = [inst EXCEPT ![i] = Resume([x EXCEPT !.askPhase = "none"], x.idx + 1,
                                           IF x.disposed THEN x.watched ELSE x.watched \cup {s}, x.tg)]
     /\ UNCHANGED <<art, retries, cur, enabled, restarts, toggles, users, redundant>>

\* sessions.prompt refuses after the child was created: #spawn's catch ends the delegation of that child.
AskFails(i) ==
  LET x == inst[i]
      k == x.plan.work[x.idx]
      s == x.askSess
  IN /\ x.live /\ x.pc = "ask" /\ x.askPhase = "prompt"
     /\ ss' = [ss EXCEPT ![s].phase = "ended"]
     /\ inst' = [inst EXCEPT ![i] = Resume([x EXCEPT !.askPhase = "none"], x.idx + 1, x.watched, x.tg \cup {<<"problem", k, 0>>})]
     /\ UNCHANGED <<art, retries, cur, enabled, restarts, toggles, users, redundant>>

\* The agent writes its artifact last (the harness hook), possibly nothing or a broken one.
SessionWrites(s) ==
  /\ s \in Sess /\ ss[s].phase = "running" /\ ~ss[s].wrote /\ ~ss[s].cut
  /\ \E o \in {"skip", "valid", "bad1"} :
       art' = IF o = "skip" THEN art ELSE [art EXCEPT ![ss[s].key[1]] = o]
  /\ ss' = [ss EXCEPT ![s].wrote = TRUE]
  /\ UNCHANGED <<retries, inst, cur, enabled, restarts, toggles, users, redundant>>

\* The turn ends, the idle event is published, and #watch's subscriber unwatches the session and kicks the run.
SessionEnds(s) ==
  /\ s \in Sess /\ ss[s].phase = "running" /\ ss[s].wrote /\ ~ss[s].cut
  /\ ss' = [ss EXCEPT ![s].phase = "ended"]
  /\ inst' = [i \in Inst |->
       IF inst[i].live /\ ~inst[i].disposed /\ s \in inst[i].watched
       THEN KickRec([inst[i] EXCEPT !.watched = @ \ {s}])
       ELSE inst[i]]
  /\ UNCHANGED <<art, retries, cur, enabled, restarts, toggles, users, redundant>>

\* A SIGKILL. Agent comms settles every child with an unended delegation before the plugin starts, so a cut session is ended.
ServerRestarts ==
  /\ restarts < MaxRestarts
  /\ LET j == cur + 1 IN
     inst' = [i \in Inst |-> IF i = j THEN [Idle EXCEPT !.live = TRUE, !.starting = "describe"] ELSE Idle]
  /\ cur' = cur + 1
  /\ enabled' = TRUE
  /\ restarts' = restarts + 1
  /\ ss' = [n \in 1..Len(ss) |-> [ss[n] EXCEPT !.phase = "ended", !.cut = (ss[n].phase # "ended")]]
  /\ UNCHANGED <<art, retries, toggles, users, redundant>>

\* POST /api/plugins/paper-pipeline/disable: Driver.dispose sets the flag and drops the watchers, then awaits its work.
Disable ==
  /\ enabled /\ toggles < MaxToggles
  /\ enabled' = FALSE
  /\ toggles' = toggles + 1
  /\ inst' = [inst EXCEPT ![cur] = [@ EXCEPT !.disposed = TRUE, !.watched = {}]]
  /\ UNCHANGED <<art, ss, retries, cur, restarts, users, redundant>>

\* Enable may come while the disabled driver still awaits an askAgent: the host stops waiting for a teardown after 5 s.
Enable ==
  /\ ~enabled /\ cur < Len(inst)
  /\ inst' = [inst EXCEPT ![cur + 1] = [Idle EXCEPT !.live = TRUE, !.prev = cur, !.starting = "describe"]]
  /\ cur' = cur + 1
  /\ enabled' = TRUE
  /\ UNCHANGED <<art, ss, retries, restarts, toggles, users, redundant>>

Next ==
  \/ \E i \in Inst : StartDescribed(i) \/ StartRuns(i) \/ DrainReady(i) \/ NextReads(i) \/ NextReturns(i)
                     \/ AskCreates(i) \/ AskPrompts(i) \/ AskFails(i)
  \/ \E s \in Sess : SessionWrites(s) \/ SessionEnds(s)
  \/ UserKicks \/ AnswerStalled
  \/ ServerRestarts \/ Disable \/ Enable

Fairness ==
  /\ \A i \in Inst : WF_vars(StartDescribed(i)) /\ WF_vars(StartRuns(i)) /\ WF_vars(DrainReady(i)) /\ WF_vars(NextReads(i)) /\ WF_vars(NextReturns(i))
                     /\ WF_vars(AskCreates(i)) /\ WF_vars(AskPrompts(i))
  /\ \A s \in 1..MaxSess : WF_vars(SessionWrites(s)) /\ WF_vars(SessionEnds(s))
  /\ WF_vars(Enable)

Spec == Init /\ [][Next]_vars /\ Fairness

\* Promises

OneWorkingPerKey == \A k \in AllKeys : Cardinality(Working(k)) <= 1

AttemptsBounded == \A k \in AllKeys : Cardinality(Children(k)) <= 2 + retries[k]

\* The gate carries the number of sessions the key had when the driver opened it; it opens only at two ended attempts or more.
GateAtSecondAttempt == \A i \in Inst : \A g \in inst[i].gates : g[1] = "stalled" => g[3] >= 2

\* No session starts for a step whose artifact `next` would already accept.
NoSessionForADoneStep == ~redundant

\* A driver that is not between steps, and has nothing waiting, has for every step of its last `next` a working session
\* that it watches, or a gate.
NothingStranded ==
  \A i \in Inst :
    LET x == inst[i] IN
    (x.live /\ ~x.disposed /\ x.pc = "idle" /\ ~x.again /\ x.starting = "none" /\ x.last \in {"run", "invalid"})
      => \A k \in WorkKeys(x.plan) :
           \/ Working(k) # {}
           \/ \E g \in x.gates : g[2] = k /\ g[1] \in {"stalled", "problem"}

Settled ==
  LET x == inst[cur] IN
  /\ enabled /\ x.pc = "idle" /\ ~x.again /\ x.starting = "none"
  /\ (x.last = "done" \/ x.gates # {})

\* Every run reaches done or a gate, however many back edges and restarts it meets. The session bound MaxSess ends a
\* behavior that would need more sessions; a run held at the bound is not counted as unsettled.
RunSettles == <>[](Settled \/ Len(ss) >= MaxSess)

=============================================================================
