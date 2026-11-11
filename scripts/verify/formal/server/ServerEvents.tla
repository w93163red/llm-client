---------------------------- MODULE ServerEvents ----------------------------
(***************************************************************************)
(* Code map:                                                               *)
(*   StoreAppend  plugins/acp-runtime/src/store.ts  SessionStore.append   *)
(*   Write    plugins/acp-runtime/src/store.ts  SessionStore.#enqueue     *)
(*            (one queued appendFile finishing)                           *)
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
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxAppends, MaxEpoch

VARIABLES
    epoch,     \* createMishuServer's newEpoch(); a fresh value per process
    log,       \* SessionStore entry.events: record ids, seq = index
    unwrittenIds,
    disk,      \* <id>.events.jsonl lines: [id, whole]
    present,   \* the session is in SessionStore #entries
    nextRecordId,
    logAtEpochEnd,
    browserEvents,
    lastId,    \* EventSource last event ID: [e, s], e = 0 when none
    streamState,
    unreceivedFrames

vars == <<epoch, log, unwrittenIds, disk, present, nextRecordId, logAtEpochEnd, browserEvents, lastId, streamState, unreceivedFrames>>

Epochs == 1..MaxEpoch
Ids == 1..MaxAppends
NoId == [e |-> 0, s |-> 0]
Frame(k, e, s, id) == [k |-> k, e |-> e, s |-> s, id |-> id]
ResetFrame == Frame("reset", 0, 0, 0)
SyncedFrame == Frame("synced", 0, 0, 0)
EventFrame(s) == Frame("event", epoch, s, log[s])

History(e) == IF e = epoch THEN log ELSE logAtEpochEnd[e]

Init ==
    /\ epoch = 1
    /\ log = <<>>
    /\ unwrittenIds = <<>>
    /\ disk = <<>>
    /\ present = TRUE
    /\ nextRecordId = 1
    /\ logAtEpochEnd = [e \in Epochs |-> <<>>]
    /\ browserEvents = <<>>
    /\ lastId = NoId
    /\ streamState = "down"
    /\ unreceivedFrames = <<>>

StoreAppend ==
    /\ present
    /\ nextRecordId <= MaxAppends
    /\ log' = Append(log, nextRecordId)
    /\ unwrittenIds' = Append(unwrittenIds, nextRecordId)
    /\ unreceivedFrames' = IF streamState = "up"
                 THEN Append(unreceivedFrames, Frame("event", epoch, Len(log) + 1, nextRecordId))
                 ELSE unreceivedFrames
    /\ nextRecordId' = nextRecordId + 1
    /\ UNCHANGED <<epoch, disk, present, logAtEpochEnd, browserEvents, lastId, streamState>>

Write ==
    /\ unwrittenIds # <<>>
    /\ disk' = Append(disk, [id |-> Head(unwrittenIds), whole |-> TRUE])
    /\ unwrittenIds' = Tail(unwrittenIds)
    /\ UNCHANGED <<epoch, log, present, nextRecordId, logAtEpochEnd, browserEvents, lastId, streamState, unreceivedFrames>>

Start(cursor) ==
    IF cursor = NoId THEN [after |-> 0, reset |-> FALSE]
    ELSE IF cursor.e # epoch THEN [after |-> 0, reset |-> TRUE]
    ELSE IF cursor.s > Len(log) THEN [after |-> 0, reset |-> TRUE]
    ELSE [after |-> cursor.s, reset |-> FALSE]

Replay(after) == [i \in 1..(Len(log) - after) |-> EventFrame(after + i)]

Connect ==
    /\ streamState = "down"
    /\ present
    /\ LET st == Start(lastId)
       IN unreceivedFrames' = (IF st.reset THEN <<ResetFrame>> ELSE <<>>)
                    \o Replay(st.after) \o <<SyncedFrame>>
    /\ streamState' = "up"
    /\ UNCHANGED <<epoch, log, unwrittenIds, disk, present, nextRecordId, logAtEpochEnd, browserEvents, lastId>>

Receive ==
    /\ streamState = "up"
    /\ unreceivedFrames # <<>>
    /\ LET f == Head(unreceivedFrames)
       IN /\ browserEvents' = CASE f.k = "event" -> Append(browserEvents, [e |-> f.e, s |-> f.s, id |-> f.id])
                       [] f.k = "reset" -> <<>>
                       [] OTHER -> browserEvents
          /\ lastId' = IF f.k = "event" THEN [e |-> f.e, s |-> f.s] ELSE lastId
    /\ unreceivedFrames' = Tail(unreceivedFrames)
    /\ UNCHANGED <<epoch, log, unwrittenIds, disk, present, nextRecordId, logAtEpochEnd, streamState>>

Cut ==
    /\ streamState = "up"
    /\ streamState' = "down"
    /\ unreceivedFrames' = <<>>
    /\ UNCHANGED <<epoch, log, unwrittenIds, disk, present, nextRecordId, logAtEpochEnd, browserEvents, lastId>>

Reload ==
    /\ browserEvents' = <<>>
    /\ lastId' = NoId
    /\ streamState' = "down"
    /\ unreceivedFrames' = <<>>
    /\ UNCHANGED <<epoch, log, unwrittenIds, disk, present, nextRecordId, logAtEpochEnd>>

Reopen(lines) ==
    IF \E i \in 1..Len(lines) : ~lines[i].whole /\ i < Len(lines)
    THEN [ok |-> FALSE, events |-> <<>>]
    ELSE [ok |-> TRUE,
          events |-> [i \in 1..(IF Len(lines) > 0 /\ ~lines[Len(lines)].whole
                                THEN Len(lines) - 1 ELSE Len(lines)) |-> lines[i].id]]

Restart ==
    /\ epoch < MaxEpoch
    /\ \E torn \in (IF unwrittenIds = <<>> THEN {FALSE} ELSE BOOLEAN) :
        LET crashed == IF torn THEN Append(disk, [id |-> Head(unwrittenIds), whole |-> FALSE]) ELSE disk
            opened == Reopen(crashed)
        IN /\ disk' = crashed
           /\ present' = opened.ok
           /\ log' = opened.events
    /\ logAtEpochEnd' = [logAtEpochEnd EXCEPT ![epoch] = log]
    /\ epoch' = epoch + 1
    /\ unwrittenIds' = <<>>
    /\ streamState' = "down"
    /\ unreceivedFrames' = <<>>
    /\ UNCHANGED <<nextRecordId, browserEvents, lastId>>

Next == StoreAppend \/ Write \/ Connect \/ Receive \/ Cut \/ Reload \/ Restart

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------

TypeOK ==
    /\ epoch \in Epochs
    /\ present \in BOOLEAN
    /\ nextRecordId \in 1..(MaxAppends + 1)
    /\ streamState \in {"up", "down"}
    /\ \A i \in 1..Len(browserEvents) : browserEvents[i].e \in Epochs /\ browserEvents[i].id \in Ids

GapFree == \A i \in 1..Len(browserEvents) : browserEvents[i].s = i

OneEpoch == \A i, j \in 1..Len(browserEvents) : browserEvents[i].e = browserEvents[j].e

Agrees ==
    \A i \in 1..Len(browserEvents) :
        /\ i <= Len(History(browserEvents[i].e))
        /\ browserEvents[i].id = History(browserEvents[i].e)[i]

CaughtUp ==
    (streamState = "up" /\ unreceivedFrames = <<>>) =>
        /\ Len(browserEvents) = Len(log)
        /\ \A i \in 1..Len(browserEvents) : browserEvents[i].e = epoch /\ browserEvents[i].id = log[i]

SessionSurvives == present

RestartKeepsPrefix ==
    [][epoch' # epoch => \A i \in 1..Len(log') : i <= Len(log) /\ log'[i] = log[i]]_vars

=============================================================================
