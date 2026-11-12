#!/usr/bin/env bash
if [ "${1:-}" = --version ]; then exec "$MISHU_VERIFY_REAL_NODE" "$@"; fi
echo "safe=${MISHU_SAFE_MODE-unset} crashes=${MISHU_START_CRASHES-unset}" >>"$MISHU_VERIFY_STARTS"
count=$(wc -l <"$MISHU_VERIFY_STARTS" | tr -d ' ')
[ "$count" -gt "${MISHU_VERIFY_CRASHES:-3}" ] || exit 1
exec "$MISHU_VERIFY_REAL_NODE" "$@"
