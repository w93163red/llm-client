--------------------------- MODULE ShellSupervisor ---------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS Shells, MaxFailures, MaxWaits, MaxRefusals, None

Gens == 1..(MaxFailures + MaxRefusals + 1)
Nodes == Shells \X Gens
Alive == {"starting", "locked", "ready", "closing"}
Holding == {"locked", "ready", "closing"}
ShellUp == {"running", "stopping"}

VARIABLES
    shell,
    sup,
    cancelled,
    lockHolder,
    gen,
    current,
    node,
    lifeline,
    exited,
    ready,
    failures,
    waits,
    restarts,
    failed,
    refusals

vars == <<shell, sup, cancelled, lockHolder, gen, current, node, lifeline,
          exited, ready, failures, waits, restarts, failed, refusals>>

Cur(s) == <<s, gen[s]>>

TypeOK ==
    /\ shell \in [Shells -> {"init", "running", "stopping", "exited", "refused", "killed"}]
    /\ sup \in [Shells -> {"off", "top", "start", "select1", "set", "select2",
                           "term", "kill", "ret", "unset", "check", "delay",
                           "backoff", "done", "gone"}]
    /\ cancelled \in [Shells -> BOOLEAN]
    /\ lockHolder \in Shells \cup {None}
    /\ gen \in [Shells -> 0..(MaxFailures + MaxRefusals + 1)]
    /\ current \in [Shells -> Nodes \cup {None}]
    /\ node \in [Nodes -> {"none"} \cup Alive \cup {"dead", "refused"}]
    /\ lifeline \in [Nodes -> BOOLEAN]
    /\ exited \in [Nodes -> BOOLEAN]
    /\ ready \in [Nodes -> {"pending", "ok", "err"}]
    /\ failures \in 0..MaxFailures
    /\ waits \in [Shells -> 0..(MaxWaits + 1)]
    /\ restarts \in [Shells -> 0..(MaxFailures + MaxRefusals + 1)]
    /\ failed \in [Shells -> BOOLEAN]
    /\ refusals \in 0..MaxRefusals

Init ==
    /\ shell = [s \in Shells |-> "init"]
    /\ sup = [s \in Shells |-> "off"]
    /\ cancelled = [s \in Shells |-> FALSE]
    /\ lockHolder = None
    /\ gen = [s \in Shells |-> 0]
    /\ current = [s \in Shells |-> None]
    /\ node = [n \in Nodes |-> "none"]
    /\ lifeline = [n \in Nodes |-> FALSE]
    /\ exited = [n \in Nodes |-> FALSE]
    /\ ready = [n \in Nodes |-> "pending"]
    /\ failures = 0
    /\ waits = [s \in Shells |-> 0]
    /\ restarts = [s \in Shells |-> 0]
    /\ failed = [s \in Shells |-> FALSE]
    /\ refusals = 0

Goto(s, pc) == sup' = [sup EXCEPT ![s] = pc]

AfterSigterm(st) == CASE st \in {"starting", "locked"} -> "dead"
                      [] st = "ready"                   -> "closing"
                      [] OTHER                          -> st

ShellAcquiresLock(s) ==
    /\ shell[s] = "init"
    /\ lockHolder = None
    /\ lockHolder' = s
    /\ shell' = [shell EXCEPT ![s] = "running"]
    /\ Goto(s, "top")
    /\ UNCHANGED <<cancelled, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

ShellRefused(s) ==
    /\ shell[s] = "init"
    /\ lockHolder # None
    /\ shell' = [shell EXCEPT ![s] = "refused"]
    /\ UNCHANGED <<sup, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

ShellQuits(s) ==
    /\ shell[s] = "running"
    /\ shell' = [shell EXCEPT ![s] = "stopping"]
    /\ cancelled' = [cancelled EXCEPT ![s] = TRUE]
    /\ UNCHANGED <<sup, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

ShellSeesFailure(s) ==
    /\ shell[s] = "running"
    /\ failed[s]
    /\ shell' = [shell EXCEPT ![s] = "stopping"]
    /\ cancelled' = [cancelled EXCEPT ![s] = TRUE]
    /\ UNCHANGED <<sup, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

ShellReleasesLock(s) ==
    /\ shell[s] = "stopping"
    /\ sup[s] = "done"
    /\ shell' = [shell EXCEPT ![s] = "exited"]
    /\ lockHolder' = None
    /\ lifeline' = [n \in Nodes |-> IF n[1] = s THEN FALSE ELSE lifeline[n]]
    /\ UNCHANGED <<sup, cancelled, gen, current, node, exited, ready, failures, waits, restarts, failed, refusals>>

ShellKilled(s) ==
    /\ shell[s] \in ShellUp
    /\ shell' = [shell EXCEPT ![s] = "killed"]
    /\ Goto(s, "gone")
    /\ lockHolder' = IF lockHolder = s THEN None ELSE lockHolder
    /\ lifeline' = [n \in Nodes |-> IF n[1] = s THEN FALSE ELSE lifeline[n]]
    /\ UNCHANGED <<cancelled, gen, current, node, exited, ready, failures, waits, restarts, failed, refusals>>

LoopChecksCtx(s) ==
    /\ sup[s] = "top"
    /\ Goto(s, IF cancelled[s] THEN "done" ELSE "start")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

StartNode(s) ==
    LET n == <<s, gen[s] + 1>> IN
    /\ sup[s] = "start"
    /\ gen' = [gen EXCEPT ![s] = gen[s] + 1]
    /\ node' = [node EXCEPT ![n] = "starting"]
    /\ lifeline' = [lifeline EXCEPT ![n] = TRUE]
    /\ Goto(s, "select1")
    /\ UNCHANGED <<shell, cancelled, lockHolder, current, exited, ready, failures, waits, restarts, failed, refusals>>

ExitedBeforeReady(s) ==
    /\ sup[s] = "select1"
    /\ exited[Cur(s)]
    /\ Goto(s, "ret")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

SawReady(s) ==
    /\ sup[s] = "select1"
    /\ ready[Cur(s)] = "ok"
    /\ Goto(s, "set")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

NotReadyTerminates(s) ==
    /\ sup[s] = "select1"
    /\ ready[Cur(s)] = "err"
    /\ node' = [node EXCEPT ![Cur(s)] = AfterSigterm(@)]
    /\ Goto(s, "term")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

SetCurrent(s) ==
    /\ sup[s] = "set"
    /\ current' = [current EXCEPT ![s] = Cur(s)]
    /\ Goto(s, "select2")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

ExitedWhileServing(s) ==
    /\ sup[s] = "select2"
    /\ exited[Cur(s)]
    /\ Goto(s, "ret")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

CancelTerminates(s) ==
    /\ sup[s] = "select2"
    /\ cancelled[s]
    /\ node' = [node EXCEPT ![Cur(s)] = AfterSigterm(@)]
    /\ Goto(s, "term")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

TermGraceOver(s) ==
    /\ sup[s] = "term"
    /\ Goto(s, "kill")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

SigkillGroup(s) ==
    /\ sup[s] = "kill"
    /\ node' = [node EXCEPT ![Cur(s)] = IF @ \in Alive THEN "dead" ELSE @]
    /\ Goto(s, "ret")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

RunOnceReturns(s) ==
    /\ sup[s] = "ret"
    /\ lifeline' = [lifeline EXCEPT ![Cur(s)] = FALSE]
    /\ Goto(s, "unset")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, exited, ready, failures, waits, restarts, failed, refusals>>

UnsetCurrent(s) ==
    /\ sup[s] = "unset"
    /\ current' = [current EXCEPT ![s] = None]
    /\ Goto(s, "check")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

AfterRunChecksCtx(s) ==
    /\ sup[s] = "check"
    /\ cancelled[s]
    /\ Goto(s, "done")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

CrashCounted(s) ==
    /\ sup[s] = "check"
    /\ ~cancelled[s]
    /\ node[Cur(s)] # "refused"
    /\ restarts' = [restarts EXCEPT ![s] = @ + 1]
    /\ waits' = [waits EXCEPT ![s] = 0]
    /\ Goto(s, "delay")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, failed, refusals>>

RefusalWaits(s) ==
    /\ sup[s] = "check"
    /\ ~cancelled[s]
    /\ node[Cur(s)] = "refused"
    /\ waits' = [waits EXCEPT ![s] = @ + 1]
    /\ IF waits[s] + 1 > MaxWaits
         THEN failed' = [failed EXCEPT ![s] = TRUE] /\ Goto(s, "done")
         ELSE failed' = failed /\ Goto(s, "backoff")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, restarts, refusals>>

RestartDelayOver(s) ==
    /\ sup[s] = "delay"
    /\ Goto(s, "top")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

BackoffOver(s) ==
    /\ sup[s] = "backoff"
    /\ Goto(s, "top")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

BackoffCancelled(s) ==
    /\ sup[s] = "backoff"
    /\ cancelled[s]
    /\ Goto(s, "done")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

DelayCancelled(s) ==
    /\ sup[s] = "delay"
    /\ cancelled[s]
    /\ Goto(s, "done")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

WaitReaps(n) ==
    /\ shell[n[1]] \in ShellUp
    /\ node[n] \in {"dead", "refused"}
    /\ ~exited[n]
    /\ exited' = [exited EXCEPT ![n] = TRUE]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, node, lifeline, ready, failures, waits, restarts, failed, refusals>>

ProbeAnswered(n) ==
    /\ sup[n[1]] = "select1"
    /\ n = Cur(n[1])
    /\ ready[n] = "pending"
    /\ node[n] = "ready"
    /\ ready' = [ready EXCEPT ![n] = "ok"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, node, lifeline, exited, failures, waits, restarts, failed, refusals>>

ProbeCancelled(n) ==
    /\ sup[n[1]] = "select1"
    /\ n = Cur(n[1])
    /\ ready[n] = "pending"
    /\ cancelled[n[1]]
    /\ ready' = [ready EXCEPT ![n] = "err"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, node, lifeline, exited, failures, waits, restarts, failed, refusals>>

ProbeTimesOut(n) ==
    /\ sup[n[1]] = "select1"
    /\ n = Cur(n[1])
    /\ ready[n] = "pending"
    /\ failures < MaxFailures
    /\ failures' = failures + 1
    /\ ready' = [ready EXCEPT ![n] = "err"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, node, lifeline, exited, waits, restarts, failed, refusals>>

NodeTakesLock(n) ==
    /\ node[n] = "starting"
    /\ \A m \in Nodes : node[m] \notin Holding
    /\ node' = [node EXCEPT ![n] = "locked"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

NodeRefused(n) ==
    /\ node[n] = "starting"
    /\ \E m \in Nodes : node[m] \in Holding
    /\ IF shell[n[1]] \in ShellUp
         THEN refusals < MaxRefusals /\ refusals' = refusals + 1
         ELSE refusals' = refusals
    /\ node' = [node EXCEPT ![n] = "refused"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures, waits, restarts, failed>>

NodeListens(n) ==
    /\ node[n] = "locked"
    /\ node' = [node EXCEPT ![n] = "ready"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

NodeCrashes(n) ==
    /\ node[n] \in Alive
    /\ failures < MaxFailures
    /\ failures' = failures + 1
    /\ node' = [node EXCEPT ![n] = "dead"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, lifeline, exited, ready, waits, restarts, failed, refusals>>

NodeSeesLifelineEOF(n) ==
    /\ node[n] = "ready"
    /\ ~lifeline[n]
    /\ node' = [node EXCEPT ![n] = "closing"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

NodeFinishesClose(n) ==
    /\ node[n] = "closing"
    /\ node' = [node EXCEPT ![n] = "dead"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures, waits, restarts, failed, refusals>>

ShellStep(s) ==
    \/ ShellAcquiresLock(s) \/ ShellRefused(s) \/ ShellQuits(s)
    \/ ShellSeesFailure(s) \/ ShellReleasesLock(s) \/ ShellKilled(s)

SupervisorStep(s) ==
    \/ LoopChecksCtx(s) \/ StartNode(s) \/ ExitedBeforeReady(s) \/ SawReady(s)
    \/ NotReadyTerminates(s) \/ SetCurrent(s) \/ ExitedWhileServing(s)
    \/ CancelTerminates(s) \/ TermGraceOver(s) \/ SigkillGroup(s)
    \/ RunOnceReturns(s) \/ UnsetCurrent(s) \/ AfterRunChecksCtx(s)
    \/ CrashCounted(s) \/ RefusalWaits(s)
    \/ RestartDelayOver(s) \/ DelayCancelled(s)
    \/ BackoffOver(s) \/ BackoffCancelled(s)

NodeStep(n) ==
    \/ WaitReaps(n) \/ ProbeAnswered(n) \/ ProbeCancelled(n) \/ ProbeTimesOut(n)
    \/ NodeTakesLock(n) \/ NodeRefused(n) \/ NodeListens(n) \/ NodeCrashes(n)
    \/ NodeSeesLifelineEOF(n)
    \/ NodeFinishesClose(n)

Next == (\E s \in Shells : ShellStep(s) \/ SupervisorStep(s))
        \/ (\E n \in Nodes : NodeStep(n))

Fairness ==
    /\ \A s \in Shells :
        /\ WF_vars(ShellReleasesLock(s)) /\ WF_vars(ShellSeesFailure(s))
        /\ WF_vars(LoopChecksCtx(s)) /\ WF_vars(StartNode(s))
        /\ WF_vars(ExitedBeforeReady(s)) /\ WF_vars(SawReady(s))
        /\ WF_vars(NotReadyTerminates(s)) /\ WF_vars(SetCurrent(s))
        /\ WF_vars(ExitedWhileServing(s)) /\ WF_vars(CancelTerminates(s))
        /\ WF_vars(TermGraceOver(s)) /\ WF_vars(SigkillGroup(s))
        /\ WF_vars(RunOnceReturns(s)) /\ WF_vars(UnsetCurrent(s))
        /\ WF_vars(AfterRunChecksCtx(s)) /\ WF_vars(CrashCounted(s))
        /\ WF_vars(RefusalWaits(s)) /\ WF_vars(RestartDelayOver(s))
        /\ WF_vars(BackoffOver(s))
    /\ \A n \in Nodes :
        /\ WF_vars(WaitReaps(n)) /\ WF_vars(ProbeAnswered(n))
        /\ WF_vars(ProbeCancelled(n)) /\ WF_vars(NodeTakesLock(n))
        /\ WF_vars(NodeRefused(n)) /\ WF_vars(NodeListens(n))
        /\ WF_vars(NodeSeesLifelineEOF(n)) /\ WF_vars(NodeFinishesClose(n))

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------
LiveNodes(S) == {n \in Nodes : n[1] \in S /\ node[n] \in Alive}

OneNodePerShell == \A s \in Shells : Cardinality(LiveNodes({s})) <= 1

OneSupervisor ==
    Cardinality({s \in Shells : sup[s] \notin {"off", "done", "gone"}}) <= 1

ProxyTargetsReadyNode ==
    \A s \in Shells : current[s] # None =>
        /\ current[s] = Cur(s)
        /\ ready[current[s]] = "ok"

QuitLeavesNoNode == \A s \in Shells : shell[s] = "exited" => LiveNodes({s}) = {}

RefusalsAreNotCrashes ==
    \A s \in Shells :
        restarts[s] <= Cardinality({g \in Gens : node[<<s, g>>] = "dead"})

WaitIsBounded == \A s \in Shells : ~failed[s] => waits[s] <= MaxWaits

OneServerPerDataDir == Cardinality({n \in Nodes : node[n] \in Holding}) <= 1

RestartAfterDeath ==
    \A s \in Shells : \A g \in Gens :
        (gen[s] = g /\ node[<<s, g>>] = "dead")
            ~> (gen[s] > g \/ cancelled[s] \/ shell[s] = "killed")

RetryAfterRefusal ==
    \A s \in Shells : \A g \in Gens :
        (gen[s] = g /\ node[<<s, g>>] = "refused")
            ~> (gen[s] > g \/ failed[s] \/ cancelled[s] \/ shell[s] = "killed")

GiveUpIsSurfaced ==
    \A s \in Shells : failed[s] ~> (shell[s] \in {"stopping", "exited", "killed"})

NoNodeOutlivesShell ==
    \A s \in Shells : (shell[s] \in {"exited", "killed"}) ~> (LiveNodes({s}) = {})

QuitFinishes ==
    \A s \in Shells : (shell[s] = "stopping") ~> (shell[s] \in {"exited", "killed"})
=============================================================================
