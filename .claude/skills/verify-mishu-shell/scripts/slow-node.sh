#!/usr/bin/env bash
[ "${1:-}" = --version ] || sleep "${MISHU_VERIFY_NODE_DELAY:-0}"
exec "$MISHU_VERIFY_REAL_NODE" "$@"
