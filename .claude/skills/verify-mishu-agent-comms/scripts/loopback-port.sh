#!/usr/bin/env bash
# Prints the port of the loopback MCP server: the listener of our process tree that is not the API port.
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need lsof
load_state
tree=$( { descendants "$MISHU_VERIFY_PID"; echo "$MISHU_VERIFY_PID"; } | tr '\n' ',' | sed 's/,$//')
lsof -nP -a -p "$tree" -iTCP -sTCP:LISTEN -Fn 2>/dev/null | sed -n 's/^n.*:\([0-9]*\)$/\1/p' | grep -vx "$MISHU_VERIFY_PORT" | head -1
