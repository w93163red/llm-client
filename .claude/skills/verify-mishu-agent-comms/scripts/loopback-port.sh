#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need lsof
load_state
tree=$( { descendants "$MISHU_VERIFY_PID"; echo "$MISHU_VERIFY_PID"; } | tr '\n' ',' | sed 's/,$//')
lsof -nP -a -p "$tree" -iTCP -sTCP:LISTEN -Fn 2>/dev/null | sed -n 's/^n.*:\([0-9]*\)$/\1/p' | grep -vx "$MISHU_VERIFY_PORT" | head -1
