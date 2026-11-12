---------------------------- MODULE ServerEvents ----------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxAppends, MaxEpoch, MaxCorruptions

VARIABLES
    epoch,
    log,
    unwrittenIds,
    disk,
    corruptions,
    nextRecordId,
    logAtEpochEnd,
    browserEvents,
    lastId,
    streamState,
    unreceivedFrames

vars == <<epoch, log, unwrittenIds, disk, corruptions, nextRecordId, logAtEpochEnd, browserEvents, lastId, streamState, unreceivedFrames>>

Epochs == 1..MaxEpoch
Ids == 1..MaxAppends
Marker == 0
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
    /\ corruptions = 0
    /\ nextRecordId = 1
    /\ logAtEpochEnd = [e \in Epochs |-> <<>>]
    /\ browserEvents = <<>>
    /\ lastId = NoId
    /\ streamState = "down"
    /\ unreceivedFrames = <<>>

StoreAppend ==
    /\ nextRecordId <= MaxAppends
    /\ log' = Append(log, nextRecordId)
    /\ unwrittenIds' = Append(unwrittenIds, nextRecordId)
    /\ unreceivedFrames' = IF streamState = "up"
                 THEN Append(unreceivedFrames, Frame("event", epoch, Len(log) + 1, nextRecordId))
                 ELSE unreceivedFrames
    /\ nextRecordId' = nextRecordId + 1
    /\ UNCHANGED <<epoch, disk, corruptions, logAtEpochEnd, browserEvents, lastId, streamState>>

Write ==
    /\ unwrittenIds # <<>>
    /\ disk' = Append(disk, [id |-> Head(unwrittenIds), whole |-> TRUE, bad |-> FALSE])
    /\ unwrittenIds' = Tail(unwrittenIds)
    /\ UNCHANGED <<epoch, log, corruptions, nextRecordId, logAtEpochEnd, browserEvents, lastId, streamState, unreceivedFrames>>

Start(cursor) ==
    IF cursor = NoId THEN [after |-> 0, reset |-> FALSE]
    ELSE IF cursor.e # epoch THEN [after |-> 0, reset |-> TRUE]
    ELSE IF cursor.s > Len(log) THEN [after |-> 0, reset |-> TRUE]
    ELSE [after |-> cursor.s, reset |-> FALSE]

Replay(after) == [i \in 1..(Len(log) - after) |-> EventFrame(after + i)]

Connect ==
    /\ streamState = "down"
    /\ LET st == Start(lastId)
       IN unreceivedFrames' = (IF st.reset THEN <<ResetFrame>> ELSE <<>>)
                    \o Replay(st.after) \o <<SyncedFrame>>
    /\ streamState' = "up"
    /\ UNCHANGED <<epoch, log, unwrittenIds, disk, corruptions, nextRecordId, logAtEpochEnd, browserEvents, lastId>>

Receive ==
    /\ streamState = "up"
    /\ unreceivedFrames # <<>>
    /\ LET f == Head(unreceivedFrames)
       IN /\ browserEvents' = CASE f.k = "event" -> Append(browserEvents, [e |-> f.e, s |-> f.s, id |-> f.id])
                       [] f.k = "reset" -> <<>>
                       [] OTHER -> browserEvents
          /\ lastId' = IF f.k = "event" THEN [e |-> f.e, s |-> f.s] ELSE lastId
    /\ unreceivedFrames' = Tail(unreceivedFrames)
    /\ UNCHANGED <<epoch, log, unwrittenIds, disk, corruptions, nextRecordId, logAtEpochEnd, streamState>>

Cut ==
    /\ streamState = "up"
    /\ streamState' = "down"
    /\ unreceivedFrames' = <<>>
    /\ UNCHANGED <<epoch, log, unwrittenIds, disk, corruptions, nextRecordId, logAtEpochEnd, browserEvents, lastId>>

Reload ==
    /\ browserEvents' = <<>>
    /\ lastId' = NoId
    /\ streamState' = "down"
    /\ unreceivedFrames' = <<>>
    /\ UNCHANGED <<epoch, log, unwrittenIds, disk, corruptions, nextRecordId, logAtEpochEnd>>

Repair(line, i, n) ==
    IF line.bad \/ (~line.whole /\ i < n)
    THEN [id |-> Marker, whole |-> TRUE, bad |-> FALSE]
    ELSE line

Restart ==
    /\ epoch < MaxEpoch
    /\ \E torn \in (IF unwrittenIds = <<>> THEN {FALSE} ELSE BOOLEAN) :
        LET crashed == IF torn THEN Append(disk, [id |-> Head(unwrittenIds), whole |-> FALSE, bad |-> FALSE]) ELSE disk
            cut == SelectSeq(crashed, LAMBDA line : line.whole)
        IN \E hit \in 0..Len(cut) :
            /\ hit > 0 => (corruptions < MaxCorruptions /\ cut[hit].whole)
            /\ LET marked == [i \in 1..Len(cut) |-> IF i = hit THEN [cut[i] EXCEPT !.bad = TRUE] ELSE cut[i]]
                   repaired == [i \in 1..Len(marked) |-> Repair(marked[i], i, Len(marked))]
                   n == Len(repaired)
               IN /\ disk' = repaired
                  /\ log' = [i \in 1..(IF n > 0 /\ ~repaired[n].whole THEN n - 1 ELSE n) |-> repaired[i].id]
            /\ corruptions' = IF hit > 0 THEN corruptions + 1 ELSE corruptions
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
    /\ corruptions \in 0..MaxCorruptions
    /\ nextRecordId \in 1..(MaxAppends + 1)
    /\ streamState \in {"up", "down"}
    /\ \A i \in 1..Len(browserEvents) : browserEvents[i].e \in Epochs /\ browserEvents[i].id \in Ids \cup {Marker}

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

MarkerCount == Cardinality({i \in 1..Len(log) : log[i] = Marker})

OneMarkerPerCorruption == MarkerCount <= corruptions

RestartKeepsPrefix ==
    [][epoch' # epoch => \A i \in 1..Len(log') : i <= Len(log) /\ (log'[i] = log[i] \/ log'[i] = Marker)]_vars

=============================================================================
