# Slot contributions

Plugins contribute entries to named UI slots. The host lists them in display order and returns only slots that have entries.

## Sub-features

- `slots-order` orders entries by `order`, then plugin name, then id, across plugins.
- `slots-payload` keeps each entry's validated payload, including optional fields and a badge.
- `slots-absent` leaves slots with no entries out of the report.

## How to get to it (user POV)

- Run the inspect command on folders that call `ctx.contribute(slot, {id, order, payload})`. The app shell reads the same table.

## Driving it with the inspect command

Preconditions:

- `bin/doctor.sh` exits 0 and `RUN_DIR` is set.

- **Order across plugins.** Run `bin/drive.sh slot-contributions`. The command lists `greeter` then `rail-search`. `slots["panel.tab"]` is `rail-search/files` (order 5) then `greeter/greeter` (order 20).
- **Payloads.** The `files` payload is `{"label":"Files","widthRem":28}`. The `rail.entry` payload carries `{"kind":"count","value":3}` as its badge.
- **Absent slots.** `slots` has only the keys `panel.tab` and `rail.entry`.
- **Proof.** Read `$RUN_DIR/slot-contributions/run/report.json` and `assertions.txt`.

## Gotchas

- A payload that breaks the slot schema fails the plugin. See the trial rollback feature.
- Two entries with the same plugin, slot and id fail the second contribution.
- `order` defaults to 0.
