#!/usr/bin/env bash
# A MISHU_NODE that crashes at once for its first MISHU_VERIFY_CRASHES starts, then runs the real Node.
# Every start logs the safe-mode variables the shell gave it to MISHU_VERIFY_STARTS.
if [ "${1:-}" = --version ]; then exec "$MISHU_VERIFY_REAL_NODE" "$@"; fi
echo "safe=${MISHU_SAFE_MODE-unset} crashes=${MISHU_START_CRASHES-unset}" >>"$MISHU_VERIFY_STARTS"
count=$(wc -l <"$MISHU_VERIFY_STARTS" | tr -d ' ')
[ "$count" -gt "${MISHU_VERIFY_CRASHES:-3}" ] || exit 1
exec "$MISHU_VERIFY_REAL_NODE" "$@"
