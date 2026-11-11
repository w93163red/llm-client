--------------------------- MODULE ShellSupervisor ---------------------------
(***************************************************************************)
(* Mishu shells sharing one data dir, each supervising Node server children. *)
(* Code: apps/shell/main.go (run, startFront, shutdown),                    *)
(*       apps/shell/internal/lock/lock.go (Acquire, Release),               *)
(*       apps/shell/internal/supervisor/supervisor.go (Start, Stop, loop,   *)
(*         runOnce, waitReady, terminate, set),                             *)
(*       apps/server/src/main.ts (startup, SIGTERM handler, lifeline).      *)
(* One action is one step of the code between channel operations, mutex    *)
(* sections and syscalls. The coverage table in ../SKILL.md maps each one.  *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Shells, MaxFailures, None

Gens == 1..(MaxFailures + 1)
Nodes == Shells \X Gens
Alive == {"starting", "ready", "closing"}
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
    failures

vars == <<shell, sup, cancelled, lockHolder, gen, current, node, lifeline,
          exited, ready, failures>>

Cur(s) == <<s, gen[s]>>

TypeOK ==
    /\ shell \in [Shells -> {"init", "running", "stopping", "exited", "refused", "killed"}]
    /\ sup \in [Shells -> {"off", "top", "start", "select1", "set", "select2",
                           "term", "kill", "ret", "unset", "check", "delay",
                           "done", "gone"}]
    /\ cancelled \in [Shells -> BOOLEAN]
    /\ lockHolder \in Shells \cup {None}
    /\ gen \in [Shells -> 0..(MaxFailures + 1)]
    /\ current \in [Shells -> Nodes \cup {None}]
    /\ node \in [Nodes -> {"none"} \cup Alive \cup {"dead"}]
    /\ lifeline \in [Nodes -> BOOLEAN]
    /\ exited \in [Nodes -> BOOLEAN]
    /\ ready \in [Nodes -> {"pending", "ok", "err"}]
    /\ failures \in 0..MaxFailures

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

Goto(s, pc) == sup' = [sup EXCEPT ![s] = pc]

\* SIGTERM to a Node: before createMishuServer resolves main.ts has no
\* handler yet, so the default action kills it; after, it starts closing.
AfterSigterm(st) == CASE st = "starting" -> "dead"
                      [] st = "ready"    -> "closing"
                      [] OTHER           -> st

(* main.go startFront: lock.Acquire wins the flock, then sup.Start. *)
ShellAcquiresLock(s) ==
    /\ shell[s] = "init"
    /\ lockHolder = None
    /\ lockHolder' = s
    /\ shell' = [shell EXCEPT ![s] = "running"]
    /\ Goto(s, "top")
    /\ UNCHANGED <<cancelled, gen, current, node, lifeline, exited, ready, failures>>

(* main.go run: lock.Acquire returns ErrHeld, the shell exits 3. *)
ShellRefused(s) ==
    /\ shell[s] = "init"
    /\ lockHolder # None
    /\ shell' = [shell EXCEPT ![s] = "refused"]
    /\ UNCHANGED <<sup, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures>>

(* main.go shutdown on SIGTERM or app quit: sup.Stop cancels the ctx. *)
ShellQuits(s) ==
    /\ shell[s] = "running"
    /\ shell' = [shell EXCEPT ![s] = "stopping"]
    /\ cancelled' = [cancelled EXCEPT ![s] = TRUE]
    /\ UNCHANGED <<sup, lockHolder, gen, current, node, lifeline, exited, ready, failures>>

(* main.go shutdown: <-s.done returned, then lock.Release, then the process exits. *)
ShellReleasesLock(s) ==
    /\ shell[s] = "stopping"
    /\ sup[s] = "done"
    /\ shell' = [shell EXCEPT ![s] = "exited"]
    /\ lockHolder' = None
    /\ lifeline' = [n \in Nodes |-> IF n[1] = s THEN FALSE ELSE lifeline[n]]
    /\ UNCHANGED <<sup, cancelled, gen, current, node, exited, ready, failures>>

(* kill -9 of the shell: the kernel drops the flock and closes every pipe end. *)
ShellKilled(s) ==
    /\ shell[s] \in ShellUp
    /\ shell' = [shell EXCEPT ![s] = "killed"]
    /\ Goto(s, "gone")
    /\ lockHolder' = IF lockHolder = s THEN None ELSE lockHolder
    /\ lifeline' = [n \in Nodes |-> IF n[1] = s THEN FALSE ELSE lifeline[n]]
    /\ UNCHANGED <<cancelled, gen, current, node, exited, ready, failures>>

(* supervisor.go loop: `for ctx.Err() == nil`. *)
LoopChecksCtx(s) ==
    /\ sup[s] = "top"
    /\ Goto(s, IF cancelled[s] THEN "done" ELSE "start")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures>>

(* runOnce: freePort, os.Pipe, cmd.Start; the Wait and waitReady goroutines start. *)
StartNode(s) ==
    LET n == <<s, gen[s] + 1>> IN
    /\ sup[s] = "start"
    /\ gen' = [gen EXCEPT ![s] = gen[s] + 1]
    /\ node' = [node EXCEPT ![n] = "starting"]
    /\ lifeline' = [lifeline EXCEPT ![n] = TRUE]
    /\ Goto(s, "select1")
    /\ UNCHANGED <<shell, cancelled, lockHolder, current, exited, ready, failures>>

(* runOnce first select, case <-exited: killGroup SIGKILL, return. *)
ExitedBeforeReady(s) ==
    /\ sup[s] = "select1"
    /\ exited[Cur(s)]
    /\ Goto(s, "ret")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures>>

(* runOnce first select, case err := <-ready with err == nil. *)
SawReady(s) ==
    /\ sup[s] = "select1"
    /\ ready[Cur(s)] = "ok"
    /\ Goto(s, "set")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures>>

(* runOnce first select, case err := <-ready with err != nil: terminate sends SIGTERM. *)
NotReadyTerminates(s) ==
    /\ sup[s] = "select1"
    /\ ready[Cur(s)] = "err"
    /\ node' = [node EXCEPT ![Cur(s)] = AfterSigterm(@)]
    /\ Goto(s, "term")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures>>

(* runOnce: s.set(&Instance{...}) under s.mu; the proxy Target reads it. *)
SetCurrent(s) ==
    /\ sup[s] = "set"
    /\ current' = [current EXCEPT ![s] = Cur(s)]
    /\ Goto(s, "select2")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, node, lifeline, exited, ready, failures>>

(* runOnce second select, case <-exited: killGroup SIGKILL, return. *)
ExitedWhileServing(s) ==
    /\ sup[s] = "select2"
    /\ exited[Cur(s)]
    /\ Goto(s, "ret")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures>>

(* runOnce second select, case <-ctx.Done(): terminate sends SIGTERM. *)
CancelTerminates(s) ==
    /\ sup[s] = "select2"
    /\ cancelled[s]
    /\ node' = [node EXCEPT ![Cur(s)] = AfterSigterm(@)]
    /\ Goto(s, "term")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures>>

(* terminate: first select, <-exited or TermGrace elapsed; either way SIGKILL is next. *)
TermGraceOver(s) ==
    /\ sup[s] = "term"
    /\ Goto(s, "kill")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures>>

(* terminate: killGroup SIGKILL, then the second select. Assumption A1: the  *)
(* group is dead once kill(2) returns, so the second select cannot matter.  *)
SigkillGroup(s) ==
    /\ sup[s] = "kill"
    /\ node' = [node EXCEPT ![Cur(s)] = IF @ \in Alive THEN "dead" ELSE @]
    /\ Goto(s, "ret")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures>>

(* runOnce returns: the deferred parentLifeWrite.Close closes the lifeline. *)
RunOnceReturns(s) ==
    /\ sup[s] = "ret"
    /\ lifeline' = [lifeline EXCEPT ![Cur(s)] = FALSE]
    /\ Goto(s, "unset")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, exited, ready, failures>>

(* loop: s.set(nil). *)
UnsetCurrent(s) ==
    /\ sup[s] = "unset"
    /\ current' = [current EXCEPT ![s] = None]
    /\ Goto(s, "check")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, node, lifeline, exited, ready, failures>>

(* loop: `if ctx.Err() != nil { return }`, else restarts++. *)
AfterRunChecksCtx(s) ==
    /\ sup[s] = "check"
    /\ Goto(s, IF cancelled[s] THEN "done" ELSE "delay")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures>>

(* loop: select on <-ctx.Done() or time.After(RestartDelay); Go picks either when both are ready. *)
RestartDelayOver(s) ==
    /\ sup[s] = "delay"
    /\ Goto(s, "top")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures>>

DelayCancelled(s) ==
    /\ sup[s] = "delay"
    /\ cancelled[s]
    /\ Goto(s, "done")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures>>

(* The cmd.Wait goroutine in runOnce: Wait returns, close(exited). *)
WaitReaps(n) ==
    /\ shell[n[1]] \in ShellUp
    /\ node[n] = "dead"
    /\ ~exited[n]
    /\ exited' = [exited EXCEPT ![n] = TRUE]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, node, lifeline, ready, failures>>

(* waitReady: GET ReadyPath answered 200. *)
ProbeAnswered(n) ==
    /\ sup[n[1]] = "select1"
    /\ n = Cur(n[1])
    /\ ready[n] = "pending"
    /\ node[n] = "ready"
    /\ ready' = [ready EXCEPT ![n] = "ok"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, node, lifeline, exited, failures>>

(* waitReady: <-ctx.Done() returns ctx.Err(). *)
ProbeCancelled(n) ==
    /\ sup[n[1]] = "select1"
    /\ n = Cur(n[1])
    /\ ready[n] = "pending"
    /\ cancelled[n[1]]
    /\ ready' = [ready EXCEPT ![n] = "err"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, node, lifeline, exited, failures>>

(* waitReady: ReadyTimeout passes without a 200. Spends the failure budget. *)
ProbeTimesOut(n) ==
    /\ sup[n[1]] = "select1"
    /\ n = Cur(n[1])
    /\ ready[n] = "pending"
    /\ failures < MaxFailures
    /\ failures' = failures + 1
    /\ ready' = [ready EXCEPT ![n] = "err"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, node, lifeline, exited>>

(* main.ts: `await createMishuServer(config)` resolved; the SIGTERM handler *)
(* and the lifeline listener are installed in the same synchronous run.      *)
NodeListens(n) ==
    /\ node[n] = "starting"
    /\ node' = [node EXCEPT ![n] = "ready"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures>>

(* Node dies on its own: kill -9 by a user, a crash, EADDRINUSE at startup. *)
NodeCrashes(n) ==
    /\ node[n] \in Alive
    /\ failures < MaxFailures
    /\ failures' = failures + 1
    /\ node' = [node EXCEPT ![n] = "dead"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, lifeline, exited, ready>>

(* main.ts onShellGone: the lifeline socket closes, Node SIGTERMs itself. *)
NodeSeesLifelineEOF(n) ==
    /\ node[n] = "ready"
    /\ ~lifeline[n]
    /\ node' = [node EXCEPT ![n] = "closing"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures>>

(* main.ts SIGTERM handler: server.close() resolved, process.exit(0). *)
NodeFinishesClose(n) ==
    /\ node[n] = "closing"
    /\ node' = [node EXCEPT ![n] = "dead"]
    /\ UNCHANGED <<shell, sup, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures>>

ShellStep(s) ==
    \/ ShellAcquiresLock(s) \/ ShellRefused(s) \/ ShellQuits(s)
    \/ ShellReleasesLock(s) \/ ShellKilled(s)

SupervisorStep(s) ==
    \/ LoopChecksCtx(s) \/ StartNode(s) \/ ExitedBeforeReady(s) \/ SawReady(s)
    \/ NotReadyTerminates(s) \/ SetCurrent(s) \/ ExitedWhileServing(s)
    \/ CancelTerminates(s) \/ TermGraceOver(s) \/ SigkillGroup(s)
    \/ RunOnceReturns(s) \/ UnsetCurrent(s) \/ AfterRunChecksCtx(s)
    \/ RestartDelayOver(s) \/ DelayCancelled(s)

NodeStep(n) ==
    \/ WaitReaps(n) \/ ProbeAnswered(n) \/ ProbeCancelled(n) \/ ProbeTimesOut(n)
    \/ NodeListens(n) \/ NodeCrashes(n) \/ NodeSeesLifelineEOF(n)
    \/ NodeFinishesClose(n)

Next == (\E s \in Shells : ShellStep(s) \/ SupervisorStep(s))
        \/ (\E n \in Nodes : NodeStep(n))

Fairness ==
    /\ \A s \in Shells :
        /\ WF_vars(ShellReleasesLock(s))
        /\ WF_vars(LoopChecksCtx(s)) /\ WF_vars(StartNode(s))
        /\ WF_vars(ExitedBeforeReady(s)) /\ WF_vars(SawReady(s))
        /\ WF_vars(NotReadyTerminates(s)) /\ WF_vars(SetCurrent(s))
        /\ WF_vars(ExitedWhileServing(s)) /\ WF_vars(CancelTerminates(s))
        /\ WF_vars(TermGraceOver(s)) /\ WF_vars(SigkillGroup(s))
        /\ WF_vars(RunOnceReturns(s)) /\ WF_vars(UnsetCurrent(s))
        /\ WF_vars(AfterRunChecksCtx(s)) /\ WF_vars(RestartDelayOver(s))
    /\ \A n \in Nodes :
        /\ WF_vars(WaitReaps(n)) /\ WF_vars(ProbeAnswered(n))
        /\ WF_vars(ProbeCancelled(n)) /\ WF_vars(NodeListens(n))
        /\ WF_vars(NodeSeesLifelineEOF(n)) /\ WF_vars(NodeFinishesClose(n))

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------
LiveNodes(S) == {n \in Nodes : n[1] \in S /\ node[n] \in Alive}

\* runOnce never starts a Node while the previous one of the same shell lives.
OneNodePerShell == \A s \in Shells : Cardinality(LiveNodes({s})) <= 1

\* The flock: two shells never run a supervisor loop at the same time.
OneSupervisor ==
    Cardinality({s \in Shells : sup[s] \notin {"off", "done", "gone"}}) <= 1

\* The proxy forwards only to this shell's newest Node, after waitReady saw it answer.
ProxyTargetsReadyNode ==
    \A s \in Shells : current[s] # None =>
        /\ current[s] = Cur(s)
        /\ ready[current[s]] = "ok"

\* A quit (SIGTERM, app quit) leaves no Node behind once the shell has exited.
QuitLeavesNoNode == \A s \in Shells : shell[s] = "exited" => LiveNodes({s}) = {}

\* Finding F1: one Mishu server per data dir. Checked by ShellSupervisorDataDir.cfg.
OneNodePerDataDir == Cardinality(LiveNodes(Shells)) <= 1

\* A Node that dies while its shell keeps running is replaced.
RestartAfterDeath ==
    \A s \in Shells : \A g \in Gens :
        (gen[s] = g /\ node[<<s, g>>] = "dead")
            ~> (gen[s] > g \/ cancelled[s] \/ shell[s] = "killed")

\* The lifeline: no Node outlives its shell, however the shell ends.
NoNodeOutlivesShell ==
    \A s \in Shells : (shell[s] \in {"exited", "killed"}) ~> (LiveNodes({s}) = {})

\* A quit always finishes.
QuitFinishes ==
    \A s \in Shells : (shell[s] = "stopping") ~> (shell[s] \in {"exited", "killed"})
=============================================================================
