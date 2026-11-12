#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
need_run_dir

finish() {
  local out="$1"
  check_exit_code "$out" 0
  [[ ! -f "$out/failed" ]]
}

manifest_validation() {
  local out="$RUN_DIR/manifest-validation/default-caps"
  run_cli "$out" \
    "$FIXTURES/ok" "$FIXTURES/bad-export" "$FIXTURES/malformed-json" "$FIXTURES/no-key" "$FIXTURES/no-package-json" \
    "$PLUGINS/grants-too-wide" "$PLUGINS/no-entry-export" "$PLUGINS/client-only" "$PLUGINS/greeter" "$PLUGINS/greeter-copy"
  check "ok exceeds the empty caps at mishu.grants.writes.0" \
    'p("ok") | .state == "rejected" and .error.code == "invalid-manifest" and .error.path == "mishu.grants.writes.0"'
  check "bad-export names exports[\".\"]" \
    'p("bad-export") | .error.code == "invalid-manifest" and .error.path == "exports[\".\"]"'
  check "malformed-json is invalid-manifest with an empty path" \
    'p("malformed-json") | .error.code == "invalid-manifest" and .error.path == ""'
  check "no-key is not-bundle" 'p("no-key") | .error.code == "not-bundle"'
  check "no-package-json is not-bundle" 'p("no-package-json") | .error.code == "not-bundle"'
  check "a default export without apply is entry-invalid" 'p("no-entry-export") | .error.code == "entry-invalid"'
  check "a client-only bundle has no host entry" 'p("client-only") | .state == "no-host-entry"'
  check "the second folder named greeter is duplicate-name" \
    'p("greeter-copy") | .error.code == "duplicate-name" and (.error.message | contains("already used by"))'
  check "the first greeter boots" 'p("greeter") | .state == "active"'
  finish "$out" || return 1

  local covered="$RUN_DIR/manifest-validation/with-caps" caps
  caps="$(cat "$RUN_DIR/scratch-path")/caps.json"
  echo '{"writes":[{"system":"skills","name":"library","gate":"card"}],"human":true}' >"$caps"
  run_cli "$covered" --caps "$caps" "$PLUGINS/grants-too-wide" "$FIXTURES/ok"
  check "caps that cover the grants let grants-too-wide boot" 'p("grants-too-wide") | .state == "active"'
  check "ok now passes the manifest and fails to import dist/host.js" \
    'p("ok") | .error.code == "entry-unloadable"'
  finish "$covered"
}

load_order_services() {
  local out="$RUN_DIR/load-order-services/run"
  run_cli "$out" "$PLUGINS/consumer" "$PLUGINS/orphan" "$PLUGINS/greeter"
  check "greeter starts before consumer although consumer is listed first" '.startOrder == ["greeter", "consumer"]'
  check "consumer reads the greeter service value" \
    '.slots["panel.tab"] | map(select(.plugin == "consumer"))[0].payload.label == "hello Mishu"'
  check "orphan fails with missing-service" \
    'p("orphan") | .state == "failed" and .error.code == "missing-service" and .error.message == "needs service \"ghost\", which no plugin provides"'
  check "orphan never reached apply" '.startOrder | index("orphan") == null'
  finish "$out"
}

slot_contributions() {
  local out="$RUN_DIR/slot-contributions/run"
  run_cli "$out" "$PLUGINS/greeter" "$PLUGINS/rail-search"
  check "panel.tab lists entries by order across plugins" '.slots["panel.tab"] | map("\(.plugin)/\(.id)") == ["rail-search/files", "greeter/greeter"]'
  check "panel.tab keeps the optional widthRem" '.slots["panel.tab"][0].payload == {"label": "Files", "widthRem": 28}'
  check "rail.entry carries its badge" \
    '.slots["rail.entry"] == [{"plugin": "rail-search", "id": "search", "order": 0, "payload": {"label": "Search", "icon": "search", "badge": {"kind": "count", "value": 3}}}]'
  check "slots nobody contributed to are absent" '.slots | keys == ["panel.tab", "rail.entry"]'
  finish "$out"
}

trial_rollback() {
  local out="$RUN_DIR/trial-rollback/run"
  run_cli "$out" --apply-timeout-ms 300 "$PLUGINS/half-done" "$PLUGINS/hangs" "$PLUGINS/bad-payload" "$PLUGINS/rail-search"
  check "a plugin that throws after contributing is apply-failed with its message" \
    'p("half-done") | .state == "failed" and .error.code == "apply-failed" and .error.message == "boom after contributing"'
  check "a plugin that never finishes is apply-timeout" 'p("hangs") | .error.code == "apply-timeout"'
  check "a schema-invalid contribution fails the plugin" \
    'p("bad-payload") | .error.code == "apply-failed" and (.error.message | contains("invalid panel.tab payload for \"nameless\""))'
  check "all three tried to start" '.startOrder == ["half-done", "hangs", "bad-payload", "rail-search"]'
  check "none of their slot entries survive" '[.slots[][] | .plugin] | unique == ["rail-search"]'
  check "the healthy plugin keeps running" 'p("rail-search") | .state == "active"'
  finish "$out" || return 1

  local consumer="$RUN_DIR/trial-rollback/hung-consumer"
  run_cli "$consumer" --apply-timeout-ms 300 "$PLUGINS/greeter" "$PLUGINS/hung-consumer"
  check "a consumer of greeter whose apply never finishes is apply-timeout" 'p("hung-consumer") | .error.code == "apply-timeout"'
  check "greeter stays active" 'p("greeter") | .state == "active"'
  check "the hung consumer's slot entry is gone" '[.slots[][] | .plugin] | unique == ["greeter"]'
  finish "$consumer"
}

safe_mode() {
  local out="$RUN_DIR/safe-mode/safe"
  run_cli "$out" --safe-mode "$PLUGINS/core-shell" "$PLUGINS/rail-search" "$PLUGINS/greeter"
  check "the report says safe mode" '.safeMode == true'
  check "the essential plugin is active" 'p("core-shell") | .state == "active"'
  check "non-essential plugins are disabled with reason safe-mode" \
    '[p("rail-search"), p("greeter")] | all(.state == "disabled" and .reason == "safe-mode")'
  check "only the essential plugin ran apply" '.startOrder == ["core-shell"]'
  check "only its slot entry exists" '.slots | keys == ["shell.overlay"]'
  finish "$out" || return 1

  local normal="$RUN_DIR/safe-mode/normal"
  run_cli "$normal" "$PLUGINS/core-shell" "$PLUGINS/rail-search" "$PLUGINS/greeter"
  check "without the flag every plugin is active" '[.plugins[].state] | all(. == "active")'
  check "without the flag safeMode is false" '.safeMode == false'
  finish "$normal"
}

host_api_gate() {
  local out="$RUN_DIR/host-api-gate/run"
  run_cli "$out" "$PLUGINS/future-api" "$PLUGINS/legacy-api" "$PLUGINS/current-api"
  check "the report names host API 1.0" '.hostApi == "1.0"'
  check "minHostApi 9.0 is host-too-old" \
    'p("future-api") | .state == "failed" and .error.code == "host-too-old" and .error.message == "needs host API 9.0; this host provides 1.0"'
  check "minHostApi 0.5 is host-api-unsupported" \
    'p("legacy-api") | .error.code == "host-api-unsupported" and .error.message == "built for host API 0.5; this host provides 1.0"'
  check "minHostApi 1.0 boots" 'p("current-api") | .state == "active"'
  check "refused plugins never ran apply" '.startOrder == ["current-api"]'
  finish "$out"
}

manager() { node "$SKILL_DIR/scripts/manager.ts" "$RUN_DIR" "$1"; }
manager_toggle() { manager manager-toggle; }
manager_dependents() { manager manager-dependents; }
manager_local() { manager manager-local; }
manager_failing() { manager manager-failing; }
manager_restart() { manager manager-restart; }
manager_guard() { manager manager-guard; }
manager_safe_mode() { manager manager-safe-mode; }
manager_crash_loop() { manager manager-crash-loop; }
manager_hung() { manager manager-hung; }
manager_events() { manager manager-events; }
manager_restart_info() { manager manager-restart-info; }
manager_start_crash() { manager manager-start-crash; }
manager_skill_frames() { manager manager-skill-frames; }

FEATURES=(manifest_validation load_order_services slot_contributions trial_rollback safe_mode host_api_gate manager_toggle manager_dependents manager_local manager_failing manager_restart manager_guard manager_safe_mode manager_crash_loop manager_hung manager_events manager_restart_info manager_start_crash manager_skill_frames)
want="${1:-}"
[[ -n "$want" ]] || die "usage: drive.sh <manifest-validation|load-order-services|slot-contributions|trial-rollback|safe-mode|host-api-gate|manager-toggle|manager-dependents|manager-local|manager-failing|manager-restart|manager-guard|manager-safe-mode|manager-crash-loop|manager-hung|manager-events|manager-restart-info|manager-start-crash|manager-skill-frames|all>"
status=0
for feature in "${FEATURES[@]}"; do
  if [[ "$want" == "all" || "$want" == "${feature//_/-}" ]]; then
    echo "== ${feature//_/-}"
    "$feature" || status=1
    matched=1
  fi
done
[[ "${matched:-0}" == 1 ]] || die "unknown feature: $want"
exit "$status"
