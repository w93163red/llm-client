---------------------------- MODULE ServerEvents ----------------------------
(***************************************************************************)
(* One Mishu session's event log and one browser EventSource reading it   *)
(* across stream cuts, page reloads, crashes and restarts.                *)
(*                                                                         *)
(* Code map (each action is one synchronous stretch of JavaScript):       *)
(*   Append   plugins/acp-runtime/src/store.ts  SessionStore.append       *)
(*   Write    plugins/acp-runtime/src/store.ts  SessionStore.#enqueue     *)
(*            (one appendFile of the queue finishing)                     *)
(*   Connect  apps/server/src/server.ts  GET /api/sessions/:id/events,    *)
(*            apps/server/src/sse.ts  serveEvents + startOf,              *)
(*            packages/protocol/src/cursor.ts  resolveCursor              *)
(*   Receive  the browser's EventSource dispatching one frame, and        *)
(*            apps/web/src/conversation/reducer.ts  'reset'               *)
(*   Cut      the response closing: sse.ts  stop (detach)                 *)
(*   Reload   apps/web/src/state/useConversation.ts  a new EventSource    *)
(*   Restart  the Node process dying, then apps/server/src/server.ts      *)
(*            createMishuServer (newEpoch) and SessionStore.open with     *)
(*            parseEvents                                                 *)
(*                                                                         *)
(* Record ids are ghosts, borrowed from hachikuji/kafka-specification:    *)
(* every append gets a fresh id, so a seq reused after a crash is told    *)
(* apart from the record it replaced.                                     *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxAppends, MaxEpoch

VARIABLES
    epoch,     \* createMishuServer's newEpoch(); a fresh value per process
    log,       \* SessionStore entry.events: record ids, seq = index
    queue,     \* record ids appended in memory, appendFile not finished
    disk,      \* <id>.events.jsonl lines: [id, whole]
    present,   \* the session is in SessionStore #entries
    nextId,    \* ghost: the next record id
    hist,      \* ghost: hist[e] = the log as it stood when epoch e ended
    view,      \* what the browser holds: [e, s, id] per event
    lastId,    \* EventSource last event ID: [e, s], e = 0 when none
    conn,      \* "up" while an EventSource response is open
    outbox     \* frames written to the response, not yet dispatched

vars == <<epoch, log, queue, disk, present, nextId, hist, view, lastId, conn, outbox>>

Epochs == 1..MaxEpoch
Ids == 1..MaxAppends
NoId == [e |-> 0, s |-> 0]
Frame(k, e, s, id) == [k |-> k, e |-> e, s |-> s, id |-> id]
ResetFrame == Frame("reset", 0, 0, 0)
SyncedFrame == Frame("synced", 0, 0, 0)
EventFrame(s) == Frame("event", epoch, s, log[s])

History(e) == IF e = epoch THEN log ELSE hist[e]

Init ==
    /\ epoch = 1
    /\ log = <<>>
    /\ queue = <<>>
    /\ disk = <<>>
    /\ present = TRUE
    /\ nextId = 1
    /\ hist = [e \in Epochs |-> <<>>]
    /\ view = <<>>
    /\ lastId = NoId
    /\ conn = "down"
    /\ outbox = <<>>

\* SessionStore.append: push to entry.events, enqueue the file write and call
\* every subscribed listener (an open SSE response writes the frame) in one
\* synchronous step.
StoreAppend ==
    /\ present
    /\ nextId <= MaxAppends
    /\ log' = Append(log, nextId)
    /\ queue' = Append(queue, nextId)
    /\ outbox' = IF conn = "up"
                 THEN Append(outbox, Frame("event", epoch, Len(log) + 1, nextId))
                 ELSE outbox
    /\ nextId' = nextId + 1
    /\ UNCHANGED <<epoch, disk, present, hist, view, lastId, conn>>

\* One queued appendFile finishing: the line reaches the file whole.
Write ==
    /\ queue # <<>>
    /\ disk' = Append(disk, [id |-> Head(queue), whole |-> TRUE])
    /\ queue' = Tail(queue)
    /\ UNCHANGED <<epoch, log, present, nextId, hist, view, lastId, conn, outbox>>

\* sse.ts startOf, with resolveCursor inlined: where the replay starts and
\* whether a reset frame goes first.
Start(cursor) ==
    IF cursor = NoId THEN [after |-> 0, reset |-> FALSE]
    ELSE IF cursor.e # epoch THEN [after |-> 0, reset |-> TRUE]
    ELSE IF cursor.s > Len(log) THEN [after |-> 0, reset |-> TRUE]
    ELSE [after |-> cursor.s, reset |-> FALSE]

Replay(after) == [i \in 1..(Len(log) - after) |-> EventFrame(after + i)]

\* server.ts takes the snapshot and subscribes in one synchronous call, and
\* serveEvents writes reset, the snapshot after the cursor and synced before
\* it yields. A missing session answers 404, and EventSource stops.
Connect ==
    /\ conn = "down"
    /\ present
    /\ LET st == Start(lastId)
       IN outbox' = (IF st.reset THEN <<ResetFrame>> ELSE <<>>)
                    \o Replay(st.after) \o <<SyncedFrame>>
    /\ conn' = "up"
    /\ UNCHANGED <<epoch, log, queue, disk, present, nextId, hist, view, lastId>>

\* EventSource dispatches the head frame. An id field moves the last event
\* ID; reset and synced carry none (decision D29).
Receive ==
    /\ conn = "up"
    /\ outbox # <<>>
    /\ LET f == Head(outbox)
       IN /\ view' = CASE f.k = "event" -> Append(view, [e |-> f.e, s |-> f.s, id |-> f.id])
                       [] f.k = "reset" -> <<>>
                       [] OTHER -> view
          /\ lastId' = IF f.k = "event" THEN [e |-> f.e, s |-> f.s] ELSE lastId
    /\ outbox' = Tail(outbox)
    /\ UNCHANGED <<epoch, log, queue, disk, present, nextId, hist, conn>>

\* The stream is cut: network loss, the 16 MiB backlog cut, or the client
\* closing it. Frames still in flight are lost.
Cut ==
    /\ conn = "up"
    /\ conn' = "down"
    /\ outbox' = <<>>
    /\ UNCHANGED <<epoch, log, queue, disk, present, nextId, hist, view, lastId>>

\* A page reload or a bfcache restore opens a new EventSource with no cursor.
Reload ==
    /\ view' = <<>>
    /\ lastId' = NoId
    /\ conn' = "down"
    /\ outbox' = <<>>
    /\ UNCHANGED <<epoch, log, queue, disk, present, nextId, hist>>

\* SessionStore.open/parseEvents: a line that does not parse is dropped when
\* it is the last line and fails the whole session otherwise. The file is
\* left as it is.
Reopen(lines) ==
    IF \E i \in 1..Len(lines) : ~lines[i].whole /\ i < Len(lines)
    THEN [ok |-> FALSE, events |-> <<>>]
    ELSE [ok |-> TRUE,
          events |-> [i \in 1..(IF Len(lines) > 0 /\ ~lines[Len(lines)].whole
                                THEN Len(lines) - 1 ELSE Len(lines)) |-> lines[i].id]]

\* The process dies, possibly halfway through the appendFile at the head of
\* the queue, and comes back with a new epoch.
Restart ==
    /\ epoch < MaxEpoch
    /\ \E torn \in (IF queue = <<>> THEN {FALSE} ELSE BOOLEAN) :
        LET crashed == IF torn THEN Append(disk, [id |-> Head(queue), whole |-> FALSE]) ELSE disk
            opened == Reopen(crashed)
        IN /\ disk' = crashed
           /\ present' = opened.ok
           /\ log' = opened.events
    /\ hist' = [hist EXCEPT ![epoch] = log]
    /\ epoch' = epoch + 1
    /\ queue' = <<>>
    /\ conn' = "down"
    /\ outbox' = <<>>
    /\ UNCHANGED <<nextId, view, lastId>>

Next == StoreAppend \/ Write \/ Connect \/ Receive \/ Cut \/ Reload \/ Restart

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------

TypeOK ==
    /\ epoch \in Epochs
    /\ present \in BOOLEAN
    /\ nextId \in 1..(MaxAppends + 1)
    /\ conn \in {"up", "down"}
    /\ \A i \in 1..Len(view) : view[i].e \in Epochs /\ view[i].id \in Ids

\* The browser holds events 1..n with no gap, no duplicate and in order.
GapFree == \A i \in 1..Len(view) : view[i].s = i

\* The browser never mixes events from two server lifetimes.
OneEpoch == \A i, j \in 1..Len(view) : view[i].e = view[j].e

\* Every event the browser holds is the record the server had at that seq
\* in that lifetime.
Agrees ==
    \A i \in 1..Len(view) :
        /\ i <= Len(History(view[i].e))
        /\ view[i].id = History(view[i].e)[i]

\* An open stream with nothing in flight has delivered the whole log.
CaughtUp ==
    (conn = "up" /\ outbox = <<>>) =>
        /\ Len(view) = Len(log)
        /\ \A i \in 1..Len(view) : view[i].e = epoch /\ view[i].id = log[i]

\* A restart never loses the session itself.
SessionSurvives == present

\* A restart keeps a prefix of what the last lifetime had, never more or
\* reordered.
RestartKeepsPrefix ==
    [][epoch' # epoch => \A i \in 1..Len(log') : i <= Len(log) /\ log'[i] = log[i]]_vars

=============================================================================
